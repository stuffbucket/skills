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
    "committed runtime bundle and Fuse.js license are present",
    exists(`${dir}/runtime/stuffbucket-mcp.cjs`) &&
      exists(`${dir}/runtime/LICENSE.fusejs.txt`),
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
  }

  // ──────────────────────────────────────────────
  // 4. Skills directory structure
  // ──────────────────────────────────────────────
  const skillsDir = path.join(ROOT, dir, "skills");
  if (fs.existsSync(skillsDir)) {
    console.log(`\n4. Skills: ${dir}/skills/`);

    const skillFolders = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);

    test("has at least one skill", skillFolders.length > 0);

    for (const skill of skillFolders) {
      test(
        `${skill}/ has SKILL.md`,
        exists(`${dir}/skills/${skill}/SKILL.md`),
        "every skill directory must contain SKILL.md",
      );
    }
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
const skillIndex = readJSON("plugins/stuffbucket/skills/skill-router/index.json");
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
// installed marketplace plugin must contain them: they must be tracked by Git
// and must not be matched by an ignore rule.
console.log("\n8. Runtime index resources are tracked and current");
{
  const { spawnSync } = require("child_process");
  const git = (...args) =>
    spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  const routerDir = "plugins/stuffbucket/skills/skill-router";
  const files = ["index.json", "semantic-index.json"].map(
    (f) => `${routerDir}/${f}`,
  );

  for (const file of files) {
    test(
      `${file} is tracked by Git`,
      git("ls-files", "--error-unmatch", "--", file).status === 0,
      "not in the Git index",
    );
    test(
      `${file} is not matched by an ignore rule`,
      git("check-ignore", "--no-index", "-q", "--", file).status === 1,
      "ignored by .gitignore",
    );
    test(
      `${file} does not mention the removed update-skills skill`,
      exists(file) &&
        !fs.readFileSync(path.join(ROOT, file), "utf8").includes("update-skills"),
      "stale generated output",
    );
  }

  const index = readJSON(files[0]);
  const semantic = readJSON(files[1]);
  const skillsDir = path.join(ROOT, "plugins/stuffbucket/skills");
  const dirNames = fs
    .readdirSync(skillsDir, { withFileTypes: true })
    .filter(
      (e) =>
        e.isDirectory() &&
        fs.existsSync(path.join(skillsDir, e.name, "SKILL.md")),
    )
    .map((e) => e.name)
    // build-index.js deliberately leaves the router itself out of the catalog.
    .filter((name) => name !== "skill-router")
    .sort();
  const indexNames = index ? index.skills.map((sk) => sk.name).sort() : [];
  test(
    "index.json lists exactly the skill directories (minus skill-router)",
    JSON.stringify(indexNames) === JSON.stringify(dirNames),
    `index has ${indexNames.length}, directories have ${dirNames.length}`,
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
// 9. Names are stable across the runtime migration
// ──────────────────────────────────────────────
console.log("\n9. Plugin and skill names are unchanged");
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

  // tests/fixtures/skill-names.json is the pre-migration catalog minus the
  // single intentional removal of `update-skills`.
  const fixture = readJSON("tests/fixtures/skill-names.json") || [];
  const current = skillIndex ? skillIndex.skills.map((s) => s.name).sort() : [];
  test(
    "skill names equal the pre-migration fixture (update-skills removed)",
    JSON.stringify(current) === JSON.stringify(fixture) &&
      !current.includes("update-skills"),
    `index has ${current.length}, fixture has ${fixture.length}`,
  );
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
