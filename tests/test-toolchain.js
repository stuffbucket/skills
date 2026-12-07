#!/usr/bin/env node

// Contract test for the mise + pnpm toolchain.
//
// Invariants:
//   - exact tool pins in mise.toml
//   - a script-free pnpm workspace (ignoreScripts, no build-script approvals)
//   - a private root manifest that publishes nothing
//   - no npm/npx tokens and no install lifecycle hooks in package scripts
//   - pnpm-lock.yaml is the single lockfile
//
// Usage: node tests/test-toolchain.js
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
  return text === null ? null : JSON.parse(text);
}

// Drop comments and blank lines so assertions only see configuration.
function configLines(text) {
  return text
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter(Boolean);
}

const LIFECYCLE_HOOKS = ["preinstall", "install", "postinstall", "prepare"];
const NPM_TOKEN = /(^|[\s;&|()])(npm|npx)(?=$|[\s;&|()])/;

console.log("mise.toml");
const mise = readText("mise.toml");
test("mise.toml exists", mise !== null);
if (mise !== null) {
  const lines = configLines(mise);
  test('pins node = "24.22.3"', lines.includes('node = "24.22.3"'));
  test('pins pnpm = "12.25.1"', lines.includes('pnpm = "12.25.1"'));
  test('pins go = "1.27.4"', lines.includes('go = "1.27.4"'));
}

console.log("pnpm-workspace.yaml");
const workspace = readText("pnpm-workspace.yaml");
test("pnpm-workspace.yaml exists", workspace !== null);
if (workspace !== null) {
  const lines = configLines(workspace);
  test(
    "includes the site package",
    lines.some((l) => /^-\s*["']?site["']?$/.test(l)) || lines.includes("packages: [site]"),
  );
  test("sets ignoreScripts: true", lines.includes("ignoreScripts: true"));
  test("has no allowBuilds", !/allowBuilds/.test(workspace));
  test("has no dangerouslyAllowAllBuilds", !/dangerouslyAllowAllBuilds/.test(workspace));
}

console.log("root package.json");
const root = readJSON("package.json");
test("is private", root && root.private === true);
test("declares packageManager pnpm@12.25.1", root && root.packageManager === "pnpm@12.25.1");
for (const field of ["bin", "files"]) {
  test(`has no ${field}`, root && !(field in root));
}
test("has no prepublishOnly", root && !("prepublishOnly" in (root.scripts || {})));

console.log("package scripts");
for (const [label, manifest] of [
  ["root", root],
  ["site", readJSON("site/package.json")],
]) {
  const scripts = (manifest && manifest.scripts) || {};
  const offenders = Object.entries(scripts)
    .filter(([, cmd]) => NPM_TOKEN.test(cmd))
    .map(([name]) => name);
  test(`${label} scripts use no npm or npx`, offenders.length === 0, offenders.join(", "));
  const hooks = LIFECYCLE_HOOKS.filter((hook) => hook in scripts);
  test(`${label} scripts define no install lifecycle`, hooks.length === 0, hooks.join(", "));
}

console.log("setup script");
const setupScript = (root && root.scripts && root.scripts.setup) || "";
test("root setup defined", setupScript !== "");
test(
  "root setup does not install dependencies",
  !/(^|[\s;&|()])pnpm\s+(install|i|add|update|up|ci)(?=$|[\s;&|()])/.test(setupScript),
  setupScript,
);

console.log("lockfiles");
test("package-lock.json is absent", !exists("package-lock.json"));
test("site/package-lock.json is absent", !exists("site/package-lock.json"));
test("pnpm-lock.yaml exists", exists("pnpm-lock.yaml"));
// Installs resolve through whatever registry ~/.npmrc names (the package feed proxy locally,
// the public registry on CI runners). A registry-neutral lockfile records no tarball URLs, so
// neither the proxy's rotating shard hosts nor any other host can leak into it.
const lock = readText("pnpm-lock.yaml") || "";
test("pnpm-lock.yaml records no tarball URLs", !/^\s+tarball:/m.test(lock));

console.log("dependabot");
// Dependabot reaches only declared registries, and its npm-registry entries require a token;
// the proxy is anonymous, so the NPM_FEED_TOKEN Dependabot secret holds a placeholder.
const dependabot = readText(".github/dependabot.yml") || "";
test("declares the package feed proxy as package-feed", /package-feed:\s*\n\s+type: npm-registry\s*\n\s+url: https:\/\/packagefeedproxy\.microsoft\.io\/npm\//.test(dependabot));
test("package-feed uses the NPM_FEED_TOKEN Dependabot secret", /token: \$\{\{\s*secrets\.NPM_FEED_TOKEN\s*\}\}/.test(dependabot));
test("package-feed replaces the default registry", /replaces-base: true/.test(dependabot));
test("npm updates use package-feed", /package-ecosystem: npm\s*\n\s+directory: \/\s*\n\s+registries:\s*\n\s+- package-feed/.test(dependabot));
test("updates the server's Go modules", /package-ecosystem: gomod\s*\n\s+directory: \/server/.test(dependabot));

console.log("install-time code");
// pnpm runs a pnpmfile's hooks during install even with ignoreScripts: true,
// so no pnpmfile (default name, configured path, global, or config
// dependency) may exist or be configured anywhere pnpm would read it.
for (const dir of ["", "site/"]) {
  for (const name of [".pnpmfile.cjs", ".pnpmfile.mjs", ".pnpmfile.js", "pnpmfile.cjs", "pnpmfile.mjs", "pnpmfile.js"]) {
    test(`${dir}${name} is absent`, !exists(`${dir}${name}`));
  }
  const npmrc = readText(`${dir}.npmrc`);
  test(
    `${dir || "root "}.npmrc configures no pnpmfile`,
    npmrc === null || !/pnpmfile|ignore-scripts\s*=\s*false/i.test(npmrc),
  );
}
if (workspace !== null) {
  test(
    "pnpm-workspace.yaml configures no pnpmfile or config dependency",
    !/pnpmfile|configDependencies|ignorePnpmfile:\s*false/i.test(workspace),
  );
}
for (const [label, manifest] of [
  ["root", root],
  ["site", readJSON("site/package.json")],
]) {
  const settings = JSON.stringify((manifest && manifest.pnpm) || {});
  test(`${label} package.json pnpm settings configure no pnpmfile`, !/pnpmfile|configDependencies/i.test(settings));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
