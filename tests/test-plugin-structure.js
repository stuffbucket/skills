#!/usr/bin/env node

// Structural tests for plugin layout and manifest correctness.
// Catches the class of problems we've hit during marketplace integration:
//
//   - Claude plugin.json in wrong location (must be inside .claude-plugin/)
//   - Agent Plugins 1.0 plugin.json / mcp.json missing or malformed at plugin root
//   - plugin.json containing fields Claude Code doesn't support (skills, mcpServers as strings)
//   - marketplace source missing ./ prefix
//   - marketplace missing $schema URL
//   - skills/ or .mcp.json placed inside .claude-plugin/ instead of plugin root
//   - SKILL.md files missing from skill directories
//   - marketplace plugin source pointing to non-existent directory
//
// Usage: node tests/test-plugin-structure.js
// Exit code: 0 = all pass, 1 = failures

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let passed = 0;
let failed = 0;

function test(name, condition, detail) {
  if (condition) {
    console.log(`  ✓ ${name}`);
    passed++;
  } else {
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
    failed++;
  }
}

function readJSON(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, "utf8"));
}

function exists(relPath) {
  return fs.existsSync(path.join(ROOT, relPath));
}

function isDir(relPath) {
  const full = path.join(ROOT, relPath);
  return fs.existsSync(full) && fs.statSync(full).isDirectory();
}

// ──────────────────────────────────────────────
// Discover plugins from the Claude Code marketplace manifest
// ──────────────────────────────────────────────

const claudeMarketplace = readJSON(".claude-plugin/marketplace.json");
if (!claudeMarketplace) {
  console.error("FATAL: .claude-plugin/marketplace.json not found");
  process.exit(1);
}

const pluginEntries = claudeMarketplace.plugins || [];
const pluginDirs = pluginEntries
  .map((p) => (typeof p.source === "string" ? p.source : null))
  .filter(Boolean)
  .map((s) => s.replace(/^\.\//, ""));

console.log("Plugin Structure Tests");
console.log("======================\n");

// ──────────────────────────────────────────────
// 1. Marketplace manifest structure
// ──────────────────────────────────────────────
console.log("1. Claude Code marketplace manifest");

test(
  "$schema URL is set",
  claudeMarketplace.$schema ===
    "https://anthropic.com/claude-code/marketplace.schema.json",
  `got: ${claudeMarketplace.$schema}`,
);

test(
  "top-level description is present",
  typeof claudeMarketplace.description === "string" &&
    claudeMarketplace.description.length > 0,
  "required by Anthropic schema",
);

test(
  "owner.name is present",
  claudeMarketplace.owner && typeof claudeMarketplace.owner.name === "string",
);

test("has at least one plugin", pluginEntries.length > 0);

for (const plugin of pluginEntries) {
  const prefix = `plugin "${plugin.name}"`;

  test(
    `${prefix}: source starts with ./`,
    typeof plugin.source === "string" && plugin.source.startsWith("./"),
    `got: ${JSON.stringify(plugin.source)}`,
  );

  test(
    `${prefix}: has description`,
    typeof plugin.description === "string" && plugin.description.length > 0,
  );

  test(
    `${prefix}: has category`,
    typeof plugin.category === "string" && plugin.category.length > 0,
    "recommended by official marketplace",
  );

  test(
    `${prefix}: has author.name`,
    plugin.author && typeof plugin.author.name === "string",
  );
}

// ──────────────────────────────────────────────
// 2. Plugin directory structure (per plugin)
// ──────────────────────────────────────────────
for (const dir of pluginDirs) {
  console.log(`\n2. Plugin directory: ${dir}`);

  // plugin.json must be inside .claude-plugin/, not at plugin root
  test(
    "plugin.json is inside .claude-plugin/",
    exists(`${dir}/.claude-plugin/plugin.json`),
    "Claude Code requires .claude-plugin/plugin.json",
  );

  // The Agent Plugins 1.0 (Copilot) manifest legitimately lives at the plugin
  // root; the Claude manifest must still live only in .claude-plugin/.
  const rootManifest = readJSON(`${dir}/plugin.json`);
  test(
    "root plugin.json is the Agent Plugins 1.0 manifest",
    rootManifest !== null &&
      rootManifest.$schema ===
        "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json" &&
      typeof rootManifest.name === "string",
    "plugin.json at root must declare the Agent Plugins 1.0 schema",
  );
  test(
    "mcp.json at plugin root is the Agent Plugins 1.0 MCP manifest",
    (readJSON(`${dir}/mcp.json`) || {}).$schema ===
      "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  );
  test(
    "plugin names agree between Claude and Agent Plugins manifests",
    rootManifest !== null &&
      (readJSON(`${dir}/.claude-plugin/plugin.json`) || {}).name ===
        rootManifest.name,
  );
  test(
    "committed runtime launchers, binaries, and license notices are present",
    ["stuffbucket-mcp", "stuffbucket-mcp.ps1", "stuffbucket-mcp.exe", "THIRD_PARTY_NOTICES.txt", "LICENSE.fusejs.txt"].every(
      (name) => exists(`${dir}/runtime/${name}`),
    ),
    "run: pnpm run build:mcp",
  );

  // skills/ and .mcp.json must be at plugin root, NOT inside .claude-plugin/
  if (isDir(`${dir}/skills`)) {
    test(
      "skills/ is at plugin root (not inside .claude-plugin/)",
      !isDir(`${dir}/.claude-plugin/skills`),
      "skills/ inside .claude-plugin/ will be ignored",
    );
  }

  if (exists(`${dir}/.mcp.json`)) {
    test(
      ".mcp.json is at plugin root (not inside .claude-plugin/)",
      !exists(`${dir}/.claude-plugin/.mcp.json`),
      ".mcp.json inside .claude-plugin/ will be ignored",
    );
  }

  // ──────────────────────────────────────────────
  // 3. plugin.json content validation
  // ──────────────────────────────────────────────
  const pluginJson = readJSON(`${dir}/.claude-plugin/plugin.json`);
  if (pluginJson) {
    console.log(`\n3. Plugin manifest: ${dir}/.claude-plugin/plugin.json`);

    test("has name", typeof pluginJson.name === "string");
    test(
      "has description",
      typeof pluginJson.description === "string" &&
        pluginJson.description.length > 0,
    );
    test(
      "has version",
      typeof pluginJson.version === "string" && /^\d+\.\d+\.\d+/.test(pluginJson.version),
      `got: ${pluginJson.version}`,
    );

    // Fields that Claude Code rejects as invalid
    test(
      'no "skills" string field (auto-discovered)',
      typeof pluginJson.skills !== "string",
      'Claude Code rejects "skills": "skills/" — remove it',
    );

    test(
      'no "mcpServers" string field (auto-discovered)',
      typeof pluginJson.mcpServers !== "string",
      'Claude Code rejects "mcpServers": ".mcp.json" — remove it',
    );

    // author should be an object, not a string
    if (pluginJson.author !== undefined) {
      test(
        "author is an object (not a string)",
        typeof pluginJson.author === "object" && pluginJson.author !== null,
        `got type: ${typeof pluginJson.author}`,
      );
    }

    const namespaceConfig = pluginJson.userConfig?.namespaces;
    test(
      "Claude manifest exposes persistent namespace configuration",
      namespaceConfig?.type === "string" && namespaceConfig.default === "*",
      "userConfig.namespaces must be a string defaulting to *",
    );
    const claudeMcp = readJSON(`${dir}/.mcp.json`);
    test(
      "Claude MCP maps namespace configuration into the runtime environment",
      claudeMcp?.mcpServers?.skills?.env?.STUFFBUCKET_NAMESPACES ===
        "${user_config.namespaces}",
      "STUFFBUCKET_NAMESPACES must reference user_config.namespaces",
    );
  }

  // ──────────────────────────────────────────────
  // 4. Non-native router and configurable catalog structure
  // ──────────────────────────────────────────────
  const skillsDir = path.join(ROOT, dir, "skills");
  const routerDir = path.join(ROOT, dir, "router");
  const catalogDir = path.join(ROOT, dir, "catalog");
  console.log(`\n4. MCP router and catalog: ${dir}/`);

  test(
    "plugin exposes no native skills/ directory",
    !fs.existsSync(skillsDir),
    "catalog skills must remain MCP-only",
  );
  test(
    "router/ is a real non-native implementation directory",
    fs.existsSync(routerDir) &&
      fs.lstatSync(routerDir).isDirectory() &&
      !fs.lstatSync(routerDir).isSymbolicLink() &&
      !exists(`${dir}/router/SKILL.md`),
    "router/ must not contain a native SKILL.md",
  );

  test("catalog/ exists", fs.existsSync(catalogDir));
  const catalogEntries = fs.existsSync(catalogDir)
    ? fs.readdirSync(catalogDir, { withFileTypes: true })
    : [];
  test("catalog/ has at least one skill", catalogEntries.length > 0);
  for (const entry of catalogEntries) {
    const skillPath = path.join(catalogDir, entry.name);
    test(
      `catalog/${entry.name}/ is a real skill directory`,
      entry.isDirectory() &&
        !fs.lstatSync(skillPath).isSymbolicLink() &&
        exists(`${dir}/catalog/${entry.name}/SKILL.md`),
      "catalog children must be non-symlink directories containing SKILL.md",
    );
  }
}

// ──────────────────────────────────────────────
// 5. Marketplace source targets exist
// ──────────────────────────────────────────────
console.log("\n5. Marketplace source targets");

for (const plugin of pluginEntries) {
  if (typeof plugin.source === "string") {
    const target = plugin.source.replace(/^\.\//, "");
    test(
      `source "${plugin.source}" exists as directory`,
      isDir(target),
      "marketplace points to non-existent plugin directory",
    );
  }
}

// ──────────────────────────────────────────────
// 6. GitHub/Copilot marketplace consistency
// ──────────────────────────────────────────────
const ghMarketplace = readJSON(".github/plugin/marketplace.json");
if (ghMarketplace) {
  console.log("\n6. GitHub/Copilot marketplace consistency");

  test(
    "has metadata.description",
    ghMarketplace.metadata &&
      typeof ghMarketplace.metadata.description === "string",
  );

  test(
    "has metadata.version",
    ghMarketplace.metadata &&
      typeof ghMarketplace.metadata.version === "string",
  );

  // Same plugins listed in both marketplaces
  const claudeNames = pluginEntries.map((p) => p.name).sort();
  const ghNames = (ghMarketplace.plugins || []).map((p) => p.name).sort();
  test(
    "same plugin names in both marketplaces",
    JSON.stringify(claudeNames) === JSON.stringify(ghNames),
    `claude: [${claudeNames}], github: [${ghNames}]`,
  );
}

// ──────────────────────────────────────────────
// 7. Generated skill index content
// ──────────────────────────────────────────────
const skillIndex = readJSON("plugins/stuffbucket/router/index.json");
if (skillIndex) {
  console.log("\n7. Generated skill index content");
  const quotedDescriptions = skillIndex.skills.filter(
    (skill) => /^(["']).*\1$/.test(skill.description),
  );
  test(
    "quoted YAML descriptions are decoded",
    quotedDescriptions.length === 0,
    quotedDescriptions.map((skill) => skill.name).join(", "),
  );
}

// ──────────────────────────────────────────────
// 8. Runtime index resources ship with the plugin
// ──────────────────────────────────────────────
// The MCP runtime cannot start without these files, so a clean clone or an
// installed marketplace plugin must contain them. Presence is sufficient to
// prove packaging in CI; the files must also remain outside ignore rules.
console.log("\n8. Runtime index resources are present and current");
{
  const { spawnSync } = require("child_process");
  const git = (...args) =>
    spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  const routerDir = "plugins/stuffbucket/router";
  const files = ["index.json", "semantic-index.json"].map(
    (f) => `${routerDir}/${f}`,
  );
  const namespacePolicyFile = `${routerDir}/namespaces.json`;

  for (const file of files) {
    test(`${file} exists`, exists(file), "runtime resource missing");
    test(
      `${file} is not matched by an ignore rule`,
      git("check-ignore", "--no-index", "-q", "--", file).status === 1,
      "ignored by .gitignore",
    );
    test(
      `${file} does not mention removed catalog skills`,
      exists(file) &&
        !fs
          .readFileSync(path.join(ROOT, file), "utf8")
          .match(/(?:update-skills|example-skill)/),
      "stale generated output",
    );
  }

  test(
    `${namespacePolicyFile} exists`,
    exists(namespacePolicyFile),
    "namespace policy missing",
  );
  test(
    `${namespacePolicyFile} is not matched by an ignore rule`,
    git("check-ignore", "--no-index", "-q", "--", namespacePolicyFile).status === 1,
    "ignored by .gitignore",
  );

  const index = readJSON(files[0]);
  const semantic = readJSON(files[1]);
  const catalogDir = path.join(ROOT, "plugins/stuffbucket/catalog");
  const dirNames = fs
    .readdirSync(catalogDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !fs.lstatSync(path.join(catalogDir, entry.name)).isSymbolicLink() &&
        fs.existsSync(path.join(catalogDir, entry.name, "SKILL.md")),
    )
    .map((entry) => entry.name)
    .sort();
  const indexNames = index ? index.skills.map((skill) => skill.name).sort() : [];
  test(
    "index.json lists exactly the configurable catalog directories",
    JSON.stringify(indexNames) === JSON.stringify(dirNames),
    `index has ${indexNames.length}, catalog has ${dirNames.length}`,
  );
  const badIndexPaths = (index?.skills || []).filter(
    (skill) => skill.path !== `plugins/stuffbucket/catalog/${skill.name}`,
  );
  test(
    "every index path targets the non-native catalog",
    badIndexPaths.length === 0,
    badIndexPaths.map((skill) => skill.path).join(", "),
  );

  const policy = readJSON(namespacePolicyFile);
  const declaredNamespaces = new Set(
    (policy && Array.isArray(policy.namespaces) ? policy.namespaces : []).map(
      (namespace) => namespace.id,
    ),
  );
  const badNamespaceEntries = index
    ? index.skills.filter(
        (skill) =>
          !declaredNamespaces.has(skill.namespace) ||
          skill.id !== `${skill.namespace}/${skill.name}`,
      )
    : [];
  test(
    "every indexed skill has a declared namespace and qualified ID",
    index !== null && policy !== null && badNamespaceEntries.length === 0,
    badNamespaceEntries.map((skill) => skill.name).join(", "),
  );
  const namespaceCounts = new Map(
    (index?.skills || []).map((skill) => [
      skill.namespace,
      (index.skills || []).filter(
        (candidate) => candidate.namespace === skill.namespace,
      ).length,
    ]),
  );
  const badNamespaceCounts = (index?.namespaces || []).filter(
    (namespace) => namespace.count !== (namespaceCounts.get(namespace.id) || 0),
  );
  test(
    "index namespace counts match indexed skills",
    badNamespaceCounts.length === 0,
    badNamespaceCounts.map((namespace) => namespace.id).join(", "),
  );

  const known = new Set(indexNames);
  const dangling = new Set();
  for (const matches of Object.values(semantic || {})) {
    for (const [slug] of matches) if (!known.has(slug)) dangling.add(slug);
  }
  test(
    "semantic-index.json references only skills in index.json",
    semantic !== null && dangling.size === 0,
    [...dangling].join(", ") || "semantic index missing",
  );
}

// ──────────────────────────────────────────────
// 9. Plugin names and catalog-name contract
// ──────────────────────────────────────────────
console.log("\n9. Plugin and catalog names match the expected contract");
{
  // Marketplace/plugin names are part of the install contract.
  test(
    "Claude marketplace lists exactly the stuffbucket plugin",
    JSON.stringify(pluginEntries.map((p) => p.name)) ===
      JSON.stringify(["stuffbucket"]),
    JSON.stringify(pluginEntries.map((p) => p.name)),
  );
  test(
    "GitHub marketplace lists exactly the stuffbucket plugin",
    ghMarketplace !== null &&
      JSON.stringify((ghMarketplace.plugins || []).map((p) => p.name)) ===
        JSON.stringify(["stuffbucket"]),
  );
  test(
    "Claude plugin manifest is named stuffbucket",
    (readJSON("plugins/stuffbucket/.claude-plugin/plugin.json") || {}).name ===
      "stuffbucket",
  );

  // tests/fixtures/skill-names.json is the intentional catalog-name contract.
  // Removed native-only examples must stay absent when the catalog grows.
  const fixture = readJSON("tests/fixtures/skill-names.json") || [];
  const current = skillIndex ? skillIndex.skills.map((s) => s.name).sort() : [];
  test(
    "skill names equal the expected fixture",
    JSON.stringify(current) === JSON.stringify(fixture) &&
      !current.includes("update-skills") &&
      !current.includes("example-skill"),
    `index has ${current.length}, fixture has ${fixture.length}`,
  );
}

// ──────────────────────────────────────────────
// 10. Mode command
// ──────────────────────────────────────────────
console.log("\n10. The mode command ships for both hosts");
{
  // Claude Code reads commands/ and Copilot CLI reads com.github.copilot/commands/. The session
  // hook applies the switch from the raw prompt text on both hosts; the command file only gives
  // the agent its acknowledgement and the user a discoverable entry.
  const claudeCommand = path.join(ROOT, "plugins", "stuffbucket", "commands", "mode.md");
  const copilotCommand = path.join(ROOT, "plugins", "stuffbucket", "com.github.copilot", "commands", "mode.md");
  test("Claude ships commands/mode.md", fs.existsSync(claudeCommand));
  test("Copilot ships com.github.copilot/commands/mode.md", fs.existsSync(copilotCommand));
  if (fs.existsSync(claudeCommand) && fs.existsSync(copilotCommand)) {
    const text = fs.readFileSync(claudeCommand, "utf8");
    test("both hosts ship the same mode command", text === fs.readFileSync(copilotCommand, "utf8"));
    const modes = ((readJSON("plugins/stuffbucket/router/index.json") || {}).modes || []).map((mode) => mode.id);
    const hint = /^argument-hint:\s*"\[([^\]]*)\]"\s*$/m.exec(text)?.[1] || "";
    test(
      "the command's argument hint lists every indexed mode and off",
      modes.length > 0 && JSON.stringify(hint.split("|")) === JSON.stringify([...modes.slice().sort(), "off"]),
      `hint ${hint}; modes ${modes.join(",")}`,
    );
  }
}

// ──────────────────────────────────────────────
// Summary
// ──────────────────────────────────────────────
console.log(`\n======================`);
console.log(`PASS: ${passed}  FAIL: ${failed}`);

if (failed > 0) {
  console.log("STRUCTURE TESTS FAILED");
  process.exit(1);
} else {
  console.log("ALL STRUCTURE TESTS PASSED");
}
