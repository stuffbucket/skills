#!/usr/bin/env node

// Active-surface guard: the registry/package compatibility machinery is gone.
//
// Invariants:
//   - no npm lockfile, package-tarball test, package-runner resolver test,
//     package-runner directory, runner workflow, or registry-era skl CLI exists
//   - root package.json has no package-compatibility scripts and no
//     references to the removed tests or runners
//   - every MCP manifest (plugin-local, host-installed, repository-local)
//     launches a local file, never a registry package
//   - publication workflows stay absent
//   - every version-bearing manifest is synchronized at or above the
//     migration release, with the host schema URLs and identifiers intact
//   - active first-party documentation, templates, generators, and site copy
//     use mise/pnpm and plugin-marketplace installation, never a registry
//   - the legacy explicit-launcher migration is documented in the safe order
//   - the active surface (scanned at the end of this file) contains no
//     registry launcher invocation, with explicit exclusions for catalog content
//
// Forbidden command tokens are assembled from fragments so this file's own
// text never contains them.
//
// Usage: node tests/test-active-tooling.js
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

function exists(relPath) {
  return fs.existsSync(path.join(ROOT, relPath));
}

function readText(relPath) {
  return exists(relPath) ? fs.readFileSync(path.join(ROOT, relPath), "utf8") : null;
}

function readJSON(relPath) {
  const text = readText(relPath);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Forbidden tokens, assembled so they are not literal in this file.
const NPM = ["n", "pm"].join("");
const NPX = ["n", "px"].join("");
const REGISTRY_LAUNCHER = new RegExp(`(^|[\\s/\\\\"'])(${NPM}|${NPX})(\\.cmd)?($|[\\s"'])`);
const PACKAGE_SCOPE = ["@stuffbucket", "/skills"].join("");
const REMOVED_REFERENCES = [
  ["test-package", "-contents"].join(""),
  ["test-mcp-launch", "-command"].join(""),
  ["tests", "/runners"].join(""),
  ["cli", "-runners"].join(""),
  ["test:", "runners"].join(""),
  ["test:", "package"].join(""),
];

console.log("removed files");
for (const rel of [
  "package-lock.json",
  "site/package-lock.json",
  "tests/test-package-contents.js",
  "tests/test-mcp-launch-command.js",
  "tests/runners",
  ".github/workflows/cli-runners.yml",
  "plugins/stuffbucket/router/scripts/cli.js",
]) {
  test(`${rel} is absent`, !exists(rel));
}

console.log("root package.json");
const root = readJSON("package.json");
// The plugin runtime is a native binary: documents must say so and must not claim a Node floor for it.
function statesNoRuntimeRequirement(text) {
  return text.includes("needs no Node.js") && !/Node(?:\.js)? \d+(?:\.\d+)*(?:\+| or newer)/.test(text);
}
test("package.json parses", root !== null);
const scripts = (root && root.scripts) || {};
const rootText = readText("package.json") || "";
test("has no test:package script", !("test:package" in scripts));
test("has no test:runners script", !("test:runners" in scripts));
for (const token of REMOVED_REFERENCES) {
  test(`has no reference to ${token}`, !rootText.includes(token));
}
test("declares test:toolchain", scripts["test:toolchain"] === "node tests/test-toolchain.js");
test("declares test:server", scripts["test:server"] === "go -C server test ./...");
test("declares test:golden", scripts["test:golden"] === "node tests/test-router-golden.js");
test("declares test:launchers", scripts["test:launchers"] === "node tests/test-launchers.js");
test("has no JS router scripts", !("test:paths" in scripts) && !("test:repl" in scripts));
test("declares test:runtime", scripts["test:runtime"] === "node tests/test-plugin-runtime.js");
test(
  "declares test:workflows",
  scripts["test:workflows"] === "python3 -m unittest -v tests/test-workflow-tooling.py",
);
test(
  "declares test:args",
  scripts["test:args"] === "python3 -m unittest -v tests/test-script-args.py",
);
const testSteps = String(scripts.test || "")
  .split("&&")
  .map((s) => s.trim());
test(
  "test runs pnpm run test:workflows exactly once",
  testSteps.filter((step) => step === "pnpm run test:workflows").length === 1,
);
for (const step of [
  "pnpm run test:validator",
  "pnpm run test:schemas",
  "pnpm run test:extractor",
  "pnpm run test:workflows",
  "pnpm run test:args",
  "pnpm run test:index",
  "pnpm run check:index",
  "pnpm run test:server",
  "node plugins/stuffbucket/router/tests/test-mcp-server.js",
  "pnpm run test:golden",
  "pnpm run test:launchers",
  "pnpm run test:structure",
  "pnpm run test:toolchain",
  "pnpm run test:runtime",
  "node tests/test-active-tooling.js",
  "pnpm run check:mcp",
]) {
  test(`test runs ${step}`, testSteps.includes(step));
}
test("test runs each step once", new Set(testSteps).size === testSteps.length);
test("declares test:index", scripts["test:index"] === "node tests/test-index-build.js");
test(
  "declares non-writing check:index",
  scripts["check:index"] === "node plugins/stuffbucket/router/scripts/build-index.js --check",
);
test(
  "declares mutating build:index without --check",
  scripts["build:index"] === "node plugins/stuffbucket/router/scripts/build-index.js",
);
test(
  "test graph never runs mutating build:index",
  !testSteps.some((step) => /\bbuild:index\b|build-index\.js(?!.*--check)/.test(step)),
  "use test:index and check:index so CI cannot rewrite tracked files",
);
test(
  "ci graph never runs mutating build:index",
  !/\bbuild:index\b/.test(scripts.ci || ""),
);
test(
  "test checks the index only after generation tests (test:index before check:index)",
  testSteps.indexOf("pnpm run test:index") !== -1 &&
    testSteps.indexOf("pnpm run test:index") < testSteps.indexOf("pnpm run check:index"),
);
test("setup still builds the index", /pnpm run build:index/.test(scripts.setup || ""));
test(
  "ci does not repeat check:mcp",
  !/\bcheck:mcp\b/.test(scripts.ci || ""),
  "root test already runs check:mcp",
);

console.log("MCP launch manifests");
const MANIFESTS = [
  "plugins/stuffbucket/.mcp.json",
  "plugins/stuffbucket/mcp.json",
  ".mcp.json",
  ".vscode/mcp.json",
];
for (const rel of MANIFESTS) {
  const text = readText(rel);
  test(`${rel} exists`, text !== null);
  if (text === null) continue;
  const parsed = readJSON(rel);
  const servers = (parsed && (parsed.mcpServers || parsed.servers)) || {};
  const launches = Object.values(servers).flatMap((s) => [s.command, ...(s.args || [])]);
  test(
    `${rel} has no registry launcher`,
    !launches.some((arg) => REGISTRY_LAUNCHER.test(String(arg))),
    launches.join(" "),
  );
  test(`${rel} does not name the package scope`, !text.includes(PACKAGE_SCOPE));
}

console.log("publication workflows");
for (const name of ["publish.yml", "bump-version.yml"]) {
  test(`.github/workflows/${name} is absent`, !exists(`.github/workflows/${name}`));
}

// ---------------------------------------------------------------------------
// Versions and manifests
// ---------------------------------------------------------------------------

const MIGRATION_VERSION = [0, 3, 0];

function parseSemver(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function atLeast(version, floor) {
  const a = parseSemver(version);
  if (!a) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== floor[i]) return a[i] > floor[i];
  }
  return true;
}

function resolvePath(obj, dotPath) {
  return dotPath.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

console.log("version synchronization");
const VERSION_FIELDS = [
  ["package.json", "version"],
  [".claude-plugin/marketplace.json", "plugins.0.version"],
  [".github/plugin/marketplace.json", "metadata.version"],
  [".github/plugin/marketplace.json", "plugins.0.version"],
  ["plugins/stuffbucket/.claude-plugin/plugin.json", "version"],
  ["plugins/stuffbucket/plugin.json", "version"],
];
const seedVersion = root && root.version;
test(
  "package.json version is the 0.3.0 migration release or later",
  atLeast(seedVersion, MIGRATION_VERSION),
  String(seedVersion),
);
for (const [rel, field] of VERSION_FIELDS) {
  const actual = resolvePath(readJSON(rel), field);
  test(`${rel} ${field} matches package.json`, actual === seedVersion, String(actual));
}

console.log("manifest identity");
const claudeMarketplace = readJSON(".claude-plugin/marketplace.json");
const copilotMarketplace = readJSON(".github/plugin/marketplace.json");
const claudePlugin = readJSON("plugins/stuffbucket/.claude-plugin/plugin.json");
const agentPlugin = readJSON("plugins/stuffbucket/plugin.json");
test("Claude marketplace identifier is stuffbucket-skills", claudeMarketplace && claudeMarketplace.name === "stuffbucket-skills");
test("Copilot marketplace identifier is stuffbucket-skills", copilotMarketplace && copilotMarketplace.name === "stuffbucket-skills");
test("Claude marketplace plugin identifier is stuffbucket", resolvePath(claudeMarketplace, "plugins.0.name") === "stuffbucket");
test("Copilot marketplace plugin identifier is stuffbucket", resolvePath(copilotMarketplace, "plugins.0.name") === "stuffbucket");
test("Claude plugin identifier is stuffbucket", claudePlugin && claudePlugin.name === "stuffbucket");
test("Agent Plugins identifier is stuffbucket", agentPlugin && agentPlugin.name === "stuffbucket");
for (const field of ["name", "description", "version", "author", "license", "homepage", "repository", "keywords"]) {
  test(
    `both plugin manifests agree on ${field}`,
    claudePlugin &&
      agentPlugin &&
      JSON.stringify(claudePlugin[field]) === JSON.stringify(agentPlugin[field]),
  );
}
test(
  "plugin.json keeps the exact Agent Plugins 1.0.0 schema URL",
  agentPlugin && agentPlugin.$schema === "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
);
test(
  "mcp.json keeps the exact Agent Plugins 1.0.0 schema URL",
  (readJSON("plugins/stuffbucket/mcp.json") || {}).$schema ===
    "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
);

console.log("version tooling");
const bumpSrc = readText("scripts/bump-version.js") || "";
const checkSrc = readText("scripts/check-versions.js") || "";
test("bump-version updates plugins/stuffbucket/plugin.json", bumpSrc.includes('"plugins/stuffbucket/plugin.json"'));
test("check-versions checks plugins/stuffbucket/plugin.json", checkSrc.includes('"plugins/stuffbucket/plugin.json"'));
test("bump-version has no lockfile regeneration", !/package-lock|lock-only/.test(bumpSrc));
test(
  "bump-version runs repository commands through pnpm",
  /pnpm run build:index/.test(bumpSrc) && /pnpm run check:versions/.test(bumpSrc),
);
test(
  "bump-version rebuilds llms.txt and README",
  /pnpm run build:llms/.test(bumpSrc) && /pnpm run build:readme/.test(bumpSrc),
);
// The server reads its version from the plugin manifest at startup, so a bump never changes the binaries.
test("bump-version does not rebuild the MCP binaries", !/pnpm run build:mcp/.test(bumpSrc));
test(
  "bump-version creates no tag, release, push, or publication",
  !/\bgit\s+(tag|push|commit)\b|\bgh\s+release\b|\bpublish\b/.test(bumpSrc.replace(/\/\/.*$/gm, "")),
);
{
  const { spawnSync } = require("child_process");
  const run = spawnSync(process.execPath, [path.join(ROOT, "scripts/check-versions.js")], { encoding: "utf8" });
  test("check-versions passes", run.status === 0, run.stdout + run.stderr);
  test("check-versions reports the Agent Plugins manifest", /plugins\/stuffbucket\/plugin\.json/.test(run.stdout));
}

// ---------------------------------------------------------------------------
// Active documentation
// ---------------------------------------------------------------------------

const CLAUDE_INSTALL = "/plugin marketplace add stuffbucket/skills";
const CLAUDE_PLUGIN_INSTALL = "/plugin install stuffbucket@stuffbucket-skills";
const COPILOT_INSTALL = "copilot plugin marketplace add stuffbucket/skills";
const COPILOT_PLUGIN_INSTALL = "copilot plugin install stuffbucket@stuffbucket-skills";
const BOOTSTRAP = ["mise install", "pnpm install --frozen-lockfile", "pnpm run setup"];
const REGISTRY_RUN = new RegExp(`\\b${NPM} (run|test|install|ci)\\b`);

console.log("consumer documentation (README)");
const readme = readText("README.md") || "";
// The generated skill table copies catalog descriptions whose subject may be a package manager.
const readmeProse = readme.replace(/<!-- BEGIN:SKILLS -->[\s\S]*?<!-- END:SKILLS -->/, "");
for (const cmd of [CLAUDE_INSTALL, CLAUDE_PLUGIN_INSTALL, COPILOT_INSTALL, COPILOT_PLUGIN_INSTALL]) {
  test(`README documents ${cmd}`, readme.includes(cmd));
}
test("README states the plugin needs no Node.js", statesNoRuntimeRequirement(readme));
test("README has no registry version badge", !new RegExp(`img\\.shields\\.io/${NPM}/`).test(readme));
test("README does not advertise a registry package", !new RegExp(`${NPM}js\\.com`).test(readmeProse) && !REGISTRY_RUN.test(readmeProse));
for (const cmd of BOOTSTRAP) {
  test(`README contributor bootstrap includes ${cmd}`, readme.includes(cmd));
}
test("README packages skills with pnpm run package", readme.includes("pnpm run package plugins/"));
test("README points legacy launchers at the migration guide", readme.includes("docs/integration-status.md"));

console.log("contributor documentation");
for (const rel of ["CONTRIBUTING.md", "docs/contributing.md"]) {
  const text = readText(rel) || "";
  test(`${rel} scaffolds with pnpm run new`, text.includes("pnpm run new my-new-skill"));
  test(`${rel} validates with pnpm run validate`, text.includes("pnpm run validate"));
  test(`${rel} packages with pnpm run package`, text.includes("pnpm run package plugins/"));
}
test(
  "CONTRIBUTING.md documents the mise/pnpm bootstrap",
  BOOTSTRAP.every((c) => (readText("CONTRIBUTING.md") || "").includes(c)),
);
const claudeMd = readText("CLAUDE.md") || "";
test("CLAUDE.md commands use pnpm run", /pnpm run (setup|test|build:index)/.test(claudeMd));
test("CLAUDE.md documents mise", /\bmise\b/.test(claudeMd));
test(
  "CLAUDE.md describes the native plugin runtime",
  claudeMd.includes("plugins/stuffbucket/runtime/stuffbucket-mcp") && !claudeMd.includes("stuffbucket-mcp.cjs"),
);
test(
  "CLAUDE.md claims no published package, package files list, or package bin",
  !claudeMd.includes(`publishes \`${PACKAGE_SCOPE}\``) &&
    !/package\.json#files|prepublishOnly|GitHub Packages|\bskl\b/.test(claudeMd),
);
const prTemplate = readText(".github/pull_request_template.md") || "";
test("PR template validates with pnpm", /pnpm run validate/.test(prTemplate));
test("PR template tests with pnpm", /pnpm (run )?test/.test(prTemplate));
test(
  "new-skill issue template packages with pnpm",
  (readText(".github/ISSUE_TEMPLATE/new-skill.yml") || "").includes("pnpm run package <path/to/skill>"),
);

console.log("integration status and legacy migration");
const status = readText("docs/integration-status.md") || "";
const legacyMatch = /^## Legacy explicit launcher configurations\s*$/m.exec(status);
test("integration-status has a legacy launcher section", legacyMatch !== null);
const legacyRest = legacyMatch ? status.slice(legacyMatch.index + legacyMatch[0].length) : "";
const legacyEnd = legacyRest.search(/^## /m);
const legacy = legacyMatch ? legacyMatch[0] + (legacyEnd === -1 ? legacyRest : legacyRest.slice(0, legacyEnd)) : "";
test("legacy section labels the old package frozen", /\bfrozen\b/i.test(legacy));
test("legacy section does not call the old package broken", !/\bbroken\b/i.test(legacy.replace(/rather than broken/gi, "")));
{
  const order = [
    legacy.search(/1\.\s+Remove or disable/),
    legacy.search(/2\.\s+(Add|Install)[^\n]*(marketplace|plugin)/),
    legacy.search(/3\.\s+Start a new session[^\n]*list_skills[^\n]*get_skill/),
  ];
  test(
    "legacy section gives remove, install, verify steps in order",
    order[0] >= 0 && order[1] > order[0] && order[2] > order[1],
    order.join(","),
  );
}
test("legacy section keeps existing identifiers", legacy.includes("stuffbucket@stuffbucket-skills"));
test("legacy section documents both hosts", legacy.includes(CLAUDE_INSTALL) && legacy.includes(COPILOT_INSTALL));
test(
  "integration status documents no host update command, probe, cache, or self-mutation",
  !/(plugin|marketplace)\s+update|update[- ]check|\bgit\s+(tag|ls-remote)\b|cache|self-?(update|mutat)/i.test(status),
);
test("integration status mentions no removed setup-links script", !/setup-links/.test(status));
test("integration status uses pnpm run for scripts", /pnpm run build:index/.test(status) && /pnpm run setup/.test(status));
test("integration status states the plugin needs no Node.js", statesNoRuntimeRequirement(status));

console.log("site install copy");
const indexPage = readText("site/src/pages/index.astro") || "";
test(
  "site landing page has no registry install command or package name",
  !REGISTRY_RUN.test(indexPage) && !new RegExp(`${PACKAGE_SCOPE}(?!-site)`).test(indexPage),
);
test("site landing page advertises marketplace installation", indexPage.includes(CLAUDE_INSTALL));

console.log("generators");
const readmeGen = readText("scripts/build-readme.js") || "";
test("build-readme emits pnpm run rows", readmeGen.includes("pnpm run ${name}"));
test(
  "README script table uses pnpm run",
  /\| `pnpm run build:index` \|/.test(readme) && !new RegExp(`\\| \`${NPM} run`).test(readme),
);
const llmsText = readText("llms.txt") || "";
test("llms.txt quick start uses pnpm run", /^ {2}pnpm run setup /m.test(llmsText));
test("llms.txt names no registry command", !new RegExp(`(^ {2}|\\()${NPM} run`, "m").test(llmsText));

console.log("historical records");
const priorDesign = readText("docs/superpowers/specs/2026-11-23-skills-audit-remediation-design.md") || "";
test(
  "2026-11-23 design carries a supersession note linking the migration design",
  /supersed/i.test(priorDesign) && priorDesign.includes("2026-11-30-mise-pnpm-migration-design.md"),
);
test("2026-11-23 design keeps its Phase 1 record", priorDesign.includes("Phase 1 implemented"));

// ---------------------------------------------------------------------------
// Active-surface scan
//
// Scanned: root config and docs, first-party scripts, workflows, the skill
// template, both marketplace manifests, the site (excluding generated
// content), router and creator tooling, the session bootstrap hook, and the
// creator skill's own text (these describe repository workflow, not a catalog subject).
//
// Excluded: tests (they assert the absence of these tokens), historical
// specs and plans, generated catalog indexes, the generated skill tables in
// README.md and llms.txt (their rows are copied from skill descriptions whose
// subject may be a package manager), every other skill body (catalog skills
// such as npm-trusted-publishing legitimately teach npm), the single
// Dependabot ecosystem identifier (the ecosystem id that also covers pnpm),
// the docs-site search vocabulary list, and the legacy migration section of docs/integration-status.md (it must
// show the frozen command so users can recognize it).
// ---------------------------------------------------------------------------

console.log("active-surface scan");

function listFiles(relDir, accept, { recurse = true, skipDirs = [] } = {}) {
  const abs = path.join(ROOT, relDir);
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.posix.join(relDir, entry.name);
    if (entry.isDirectory()) {
      if (recurse && !skipDirs.includes(entry.name)) out.push(...listFiles(rel, accept, { recurse, skipDirs }));
    } else if (accept(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const CODE_OR_DOC = (n) => /\.(js|mjs|py|sh|md|ya?ml|json|jsonc|toml|astro|txt|ts)$/.test(n);
const ROUTER = "plugins/stuffbucket/router";
const CREATOR = "plugins/stuffbucket/catalog/skill-creator";
const activeFiles = [
  ...[
    "package.json",
    "mise.toml",
    "pnpm-workspace.yaml",
    "README.md",
    "CONTRIBUTING.md",
    "CLAUDE.md",
    "SECURITY.md",
    "SUPPORT.md",
    "llms.tmpl.txt",
    "llms.txt",
    "eslint.config.mjs",
    ".mcp.json",
    ".vscode/mcp.json",
    "site/package.json",
    "site/astro.config.mjs",
    "plugins/stuffbucket/hooks/hooks.json",
    "plugins/stuffbucket/com.github.copilot/hooks/hooks.json",
    "plugins/stuffbucket/runtime/stuffbucket-mcp",
    "plugins/stuffbucket/runtime/stuffbucket-mcp.ps1",
    "server/internal/policy/routing-policy.txt",
    `${CREATOR}/SKILL.md`,
  ],
  // Recorded test data copies catalog descriptions, whose subject may be a package manager.
  ...listFiles("server", (n) => /\.(go|json|txt|mod)$/.test(n), { skipDirs: ["testdata"] }),
  ...listFiles("template", CODE_OR_DOC),
  ...listFiles(".claude-plugin", CODE_OR_DOC),
  ...listFiles("scripts", CODE_OR_DOC),
  ...listFiles("docs", CODE_OR_DOC, { recurse: false }),
  ...listFiles(".github", CODE_OR_DOC),
  ...listFiles("site/src", CODE_OR_DOC, { skipDirs: ["content"] }),
  ...listFiles("site/scripts", CODE_OR_DOC),
  ...listFiles("plugins/stuffbucket", (n) => n.endsWith(".json"), { recurse: false }),
  ...listFiles("plugins/stuffbucket/.claude-plugin", CODE_OR_DOC),
  ...listFiles(`${ROUTER}/scripts`, CODE_OR_DOC),
  ...listFiles(`${ROUTER}/tests`, CODE_OR_DOC),
  ...listFiles(`${CREATOR}/scripts`, CODE_OR_DOC),
  ...listFiles(`${CREATOR}/references`, CODE_OR_DOC),
].filter((rel, i, all) => all.indexOf(rel) === i && exists(rel));

const NPM_WORD = new RegExp(`\\b(${NPM}|${NPX})\\b`);
const PACKAGE_REF = new RegExp(`${PACKAGE_SCOPE}(?!-site)`);
const DEPENDABOT_ECOSYSTEM = new RegExp(`^\\s*-\\s*package-ecosystem:\\s*${NPM}\\s*$`);
// Dependabot's registry schema names the type, and the package feed proxy's URL path names the protocol.
const DEPENDABOT_REGISTRY = new RegExp(
  `^\\s*(?:type:\\s*${NPM}-registry|url:\\s*https://packagefeedproxy\\.microsoft\\.io/${NPM}/)\\s*$`,
);

const SEARCH_VOCABULARY = new RegExp(`^\\s*'${NPM}', 'pnpm',`);

// Blank excluded text (keeping line numbers stable for diagnostics).
function blank(text) {
  return text.replace(/[^\n]/g, "");
}

function stripExclusions(rel, text) {
  let out = text;
  if (rel === "README.md") {
    out = out.replace(/<!-- BEGIN:SKILLS -->[\s\S]*?<!-- END:SKILLS -->/, blank);
  }
  if (rel === "docs/integration-status.md" && legacy) {
    out = out.replace(legacy, blank);
  }
  return out
    .split("\n")
    .map((line) => {
      // Generated catalog rows copy skill names and descriptions.
      if (rel === "llms.txt" && line.startsWith("| ")) return "";
      if (rel === ".github/dependabot.yml" && (DEPENDABOT_ECOSYSTEM.test(line) || DEPENDABOT_REGISTRY.test(line))) return "";
      // Search vocabulary for the docs site, not an invocation.
      if (rel === "site/scripts/build-semantic-index.js" && SEARCH_VOCABULARY.test(line)) return "";
      return line;
    })
    .join("\n");
}

test("scan covers the active surface", activeFiles.length > 40, `${activeFiles.length} files`);
for (const rel of [
  "README.md",
  "CLAUDE.md",
  "docs/integration-status.md",
  "scripts/bump-version.js",
  ".github/workflows/lint.yml",
  "site/src/pages/index.astro",
  "plugins/stuffbucket/com.github.copilot/hooks/hooks.json",
  "server/internal/policy/routing-policy.txt",
  "server/internal/router/tools.json",
  `${CREATOR}/SKILL.md`,
  `${CREATOR}/scripts/generate_llms_txt.py`,
  `${CREATOR}/scripts/init_skill.py`,
  "template/SKILL.md",
  ".claude-plugin/marketplace.json",
  ".github/plugin/marketplace.json",
  ".github/ISSUE_TEMPLATE/new-skill.yml",
]) {
  test(`scan includes ${rel}`, activeFiles.includes(rel));
}
test(
  "scan still exempts catalog skills whose subject is npm",
  !activeFiles.some((rel) => rel.startsWith("plugins/stuffbucket/catalog/npm-trusted-publishing/")),
);
const offenders = [];
for (const rel of activeFiles) {
  const text = stripExclusions(rel, readText(rel) || "");
  text.split("\n").forEach((line, i) => {
    if (rel === "package.json" && /^\s*"name":/.test(line)) return;
    if (NPM_WORD.test(line) || PACKAGE_REF.test(line)) offenders.push(`${rel}:${i + 1}`);
  });
}
test("no active file invokes or advertises a registry launcher or package", offenders.length === 0, offenders.join(", "));

// pnpm 12 forwards a literal `--` to the script (`pnpm run new -- x` runs
// `init_skill.py -- x`), unlike npm, which stripped it. Documented commands
// pass arguments directly: `pnpm run new my-skill`.
//
// Justified exception: CLAUDE.md is agent-instruction configuration and is
// changed only with direct maintainer approval. Its separator forms are
// allowed solely for scripts whose leading-`--` tolerance is proven by
// tests/test-script-args.py (and bump-version.js, which scans for a semver).
const SEPARATOR_FORM = /\bpnpm\s+(?:run\s+)?([A-Za-z][\w:.-]*)\s+--(?=\s|$|[`'"])/g;
const SEPARATOR_TOLERANT = new Set(["new", "validate:one", "package", "build:index", "bump"]);
const separatorOffenders = [];
for (const rel of activeFiles) {
  (readText(rel) || "").split("\n").forEach((line, i) => {
    for (const match of line.matchAll(SEPARATOR_FORM)) {
      if (rel === "CLAUDE.md" && SEPARATOR_TOLERANT.has(match[1])) continue;
      separatorOffenders.push(`${rel}:${i + 1} (${match[0]})`);
    }
  });
}
test(
  "no active file documents the npm-era `pnpm run <script> -- <arg>` form",
  separatorOffenders.length === 0,
  separatorOffenders.join(", "),
);
{
  const sample = "pnpm run package -- x; `pnpm run new -- y`; pnpm install --frozen-lockfile; mise exec -- pnpm run setup";
  test(
    "separator guard detects the broken form and ignores flags",
    [...sample.matchAll(SEPARATOR_FORM)].map((m) => m[1]).join(",") === "package,new",
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
