// Portable invocation: the npm `design-conform` bin, and the actionable failure
// when the plugin directory is run without its npm dependencies (as in a
// marketplace plugin install, which ships `plugins/stuffbucket` alone).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const scriptPath = "plugins/stuffbucket/skills/design-conform/scripts/conform.mjs";

/** True when some ancestor of `dir` holds a node_modules directory. */
function hasAncestorNodeModules(dir) {
  for (let current = path.resolve(dir); ; current = path.dirname(current)) {
    if (existsSync(path.join(current, "node_modules"))) return true;
    if (path.dirname(current) === current) return false;
  }
}

test("package.json declares the portable design-conform bin", () => {
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.bin["design-conform"], scriptPath);
  const script = readFileSync(path.join(root, scriptPath), "utf8");
  assert.ok(script.startsWith("#!/usr/bin/env node\n"), "bin entry needs a node shebang");
  assert.ok(
    manifest.files.includes("plugins/stuffbucket/skills/*/scripts/**"),
    "the bin target must ship in the npm package",
  );
});

test("plugin tree without node_modules fails with an actionable install message and internal exit 3", (t) => {
  const workspace = mkdtempSync(path.join(tmpdir(), "design-conform-plugin-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  if (hasAncestorNodeModules(workspace)) {
    t.skip(`temporary directory ${workspace} has an ancestor node_modules`);
    return;
  }
  // A marketplace install contains the plugin tree only.
  cpSync(path.join(root, "plugins", "stuffbucket"), path.join(workspace, "plugins", "stuffbucket"), { recursive: true });
  writeFileSync(path.join(workspace, "index.html"), "<!doctype html><html lang=en><title>t</title></html>\n");

  const result = spawnSync(process.execPath, [path.join(workspace, scriptPath), "index.html"], {
    cwd: workspace,
    encoding: "utf8",
  });

  assert.equal(result.status, 3, `expected internal exit 3, got ${result.status}: ${result.stderr}`);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^design-conform: missing npm dependency "[^"]+"/);
  assert.match(result.stderr, /npx -y -p @stuffbucket\/skills design-conform <target>/);
  assert.match(result.stderr, /npm install/);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND|\n\s+at /, "no raw module-resolution stack");
});
