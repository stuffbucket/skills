#!/usr/bin/env node

// Skill index generation must be deterministic and side-effect free when the
// catalog is unchanged.
//
// Invariants:
//   - build mode over an unchanged catalog leaves the tracked index.json
//     byte-for-byte identical (the `generated` timestamp is not advanced)
//   - `--check` never writes, exits 0 when the catalog is current, and exits
//     nonzero with a regeneration instruction when the index is stale,
//     missing, or invalid
//   - build mode rewrites with a fresh ISO timestamp when the payload changed
//
// Usage: node tests/test-index-build.js
// Exit code: 0 = all pass, 1 = failures

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const SCRIPT_REL = path.join("plugins", "stuffbucket", "skills", "skill-router", "scripts", "build-index.js");
const SCRIPT = path.join(ROOT, SCRIPT_REL);
const TRACKED_INDEX = path.join(ROOT, "plugins", "stuffbucket", "skills", "skill-router", "index.json");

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

function run(script, args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

console.log("tracked index");
{
  const before = fs.readFileSync(TRACKED_INDEX);
  const build = run(SCRIPT, []);
  test("normal build succeeds", build.status === 0, build.stderr);
  test(
    "normal build leaves unchanged-catalog bytes identical",
    before.equals(fs.readFileSync(TRACKED_INDEX)),
  );
  const check = run(SCRIPT, ["--check"]);
  test("--check succeeds on the current catalog", check.status === 0, check.stdout + check.stderr);
  test("--check leaves bytes identical", before.equals(fs.readFileSync(TRACKED_INDEX)));
}

console.log("isolated catalog");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "index-build-"));
  try {
    // Mirror the router layout so the copied script writes inside the sandbox.
    const scriptDir = path.join(tmp, "router", "scripts");
    fs.mkdirSync(scriptDir, { recursive: true });
    const script = path.join(scriptDir, "build-index.js");
    fs.copyFileSync(SCRIPT, script);
    const output = path.join(tmp, "router", "index.json");

    const catalog = path.join(tmp, "catalog");
    const skillDir = path.join(catalog, "plugins", "p", "skills", "demo");
    fs.mkdirSync(skillDir, { recursive: true });
    const skillMd = path.join(skillDir, "SKILL.md");
    fs.writeFileSync(skillMd, "---\nname: demo\ndescription: First description\n---\n\nBody\n");

    const missing = run(script, [catalog, "--check"]);
    test("--check fails when the index is missing", missing.status !== 0);
    test("--check names the regeneration command", /pnpm run build:index/.test(missing.stdout + missing.stderr));
    test("--check does not create a missing index", !fs.existsSync(output));

    const first = run(script, [catalog]);
    test("build writes a missing index", first.status === 0 && fs.existsSync(output), first.stderr);
    const firstBytes = fs.readFileSync(output);
    const firstIndex = JSON.parse(firstBytes.toString("utf8"));
    test("build records an ISO timestamp", !Number.isNaN(Date.parse(firstIndex.generated)));
    test("--check passes right after build", run(script, [catalog, "--check"]).status === 0);

    const second = run(script, [catalog]);
    test("rebuild of an unchanged catalog succeeds", second.status === 0, second.stderr);
    test("rebuild of an unchanged catalog preserves bytes", firstBytes.equals(fs.readFileSync(output)));

    fs.writeFileSync(skillMd, "---\nname: demo\ndescription: Second description\n---\n\nBody\n");
    const staleBytes = fs.readFileSync(output);
    const stale = run(script, [catalog, "--check"]);
    test("--check fails when the catalog changed", stale.status !== 0);
    test("--check names the regeneration command when stale", /pnpm run build:index/.test(stale.stdout + stale.stderr));
    test("--check does not rewrite a stale index", staleBytes.equals(fs.readFileSync(output)));

    const third = run(script, [catalog]);
    const thirdIndex = JSON.parse(fs.readFileSync(output, "utf8"));
    test("build rewrites a changed catalog", third.status === 0 && thirdIndex.skills[0].description === "Second description");
    test(
      "rewrite uses a timestamp no older than before",
      Date.parse(thirdIndex.generated) >= Date.parse(firstIndex.generated),
    );
    test("--check passes after rewrite", run(script, [catalog, "--check"]).status === 0);

    fs.writeFileSync(output, "{ not json");
    const invalid = run(script, [catalog, "--check"]);
    test("--check fails on an invalid index", invalid.status !== 0);
    test("--check leaves an invalid index untouched", fs.readFileSync(output, "utf8") === "{ not json");
    const repaired = run(script, [catalog]);
    test(
      "build repairs an invalid index",
      repaired.status === 0 && JSON.parse(fs.readFileSync(output, "utf8")).count === 1,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log("portable index paths");
{
  // Simulate a Windows host: path.sep is a backslash and path.relative joins
  // segments with it. The runtime rejects backslashes, so the index must
  // always record forward-slash paths.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "index-win-"));
  try {
    const scriptDir = path.join(tmp, "router", "scripts");
    fs.mkdirSync(scriptDir, { recursive: true });
    const script = path.join(scriptDir, "build-index.js");
    fs.copyFileSync(SCRIPT, script);
    const catalog = path.join(tmp, "catalog");
    const skillDir = path.join(catalog, "plugins", "p", "skills", "demo");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: demo\ndescription: Demo\n---\n");
    const preload = path.join(tmp, "win32-separators.js");
    fs.writeFileSync(
      preload,
      [
        "const p = require('path');",
        "const relative = p.relative;",
        "p.sep = '\\\\';",
        "p.relative = (from, to) => relative(from, to).split('/').join('\\\\');",
        "",
      ].join("\n"),
    );
    const built = spawnSync(process.execPath, ["--require", preload, script, catalog], { encoding: "utf8" });
    test("build succeeds with Windows separators", built.status === 0, built.stderr);
    const index = JSON.parse(fs.readFileSync(path.join(tmp, "router", "index.json"), "utf8"));
    test(
      "index paths use forward slashes on Windows",
      index.skills.length === 1 && index.skills[0].path === "plugins/p/skills/demo",
      JSON.stringify(index.skills.map((s) => s.path)),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
