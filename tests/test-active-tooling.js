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
  "plugins/stuffbucket/skills/skill-router/scripts/cli.js",
]) {
  test(`${rel} is absent`, !exists(rel));
}

console.log("root package.json");
const root = readJSON("package.json");
test("package.json parses", root !== null);
const scripts = (root && root.scripts) || {};
const rootText = readText("package.json") || "";
test("has no test:package script", !("test:package" in scripts));
test("has no test:runners script", !("test:runners" in scripts));
for (const token of REMOVED_REFERENCES) {
  test(`has no reference to ${token}`, !rootText.includes(token));
}
test("declares test:toolchain", scripts["test:toolchain"] === "node tests/test-toolchain.js");
test("declares test:paths", scripts["test:paths"] === "node tests/test-router-paths.js");
test("declares test:runtime", scripts["test:runtime"] === "node tests/test-plugin-runtime.js");
test(
  "declares test:workflows",
  scripts["test:workflows"] === "python3 -m unittest -v tests/test-workflow-tooling.py",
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
  "pnpm run build:index",
  "pnpm run test:paths",
  "node plugins/stuffbucket/skills/skill-router/tests/test-mcp-server.js",
  "pnpm run test:structure",
  "pnpm run test:toolchain",
  "pnpm run test:runtime",
  "node tests/test-active-tooling.js",
  "pnpm run check:mcp",
]) {
  test(`test runs ${step}`, testSteps.includes(step));
}
test("test runs each step once", new Set(testSteps).size === testSteps.length);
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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
