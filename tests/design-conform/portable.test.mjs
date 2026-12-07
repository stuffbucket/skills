// Portable invocation: the committed standalone design-conform runtime and the
// actionable source-entry failure when a checkout has no development modules.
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
const sourcePath = "plugins/stuffbucket/catalog/design-conform/scripts/conform.mjs";
const bundlePath = "plugins/stuffbucket/catalog/design-conform/scripts/lib/conform.bundle.mjs";
const noticePath = "plugins/stuffbucket/catalog/design-conform/scripts/lib/LICENSE.design-conform.txt";

/** True when some ancestor of `dir` holds a node_modules directory. */
function hasAncestorNodeModules(dir) {
  for (let current = path.resolve(dir); ; current = path.dirname(current)) {
    if (existsSync(path.join(current, "node_modules"))) return true;
    if (path.dirname(current) === current) return false;
  }
}

function pluginOnlyWorkspace(t) {
  const workspace = mkdtempSync(path.join(tmpdir(), "design-conform-plugin-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  if (hasAncestorNodeModules(workspace)) {
    t.skip(`temporary directory ${workspace} has an ancestor node_modules`);
    return null;
  }
  cpSync(
    path.join(root, "plugins", "stuffbucket"),
    path.join(workspace, "plugins", "stuffbucket"),
    { recursive: true },
  );
  writeFileSync(
    path.join(workspace, "index.html"),
    "<!doctype html><html lang=en><title>Standalone</title><body><main>ok</main></body></html>\n",
  );
  return workspace;
}

test("package.json keeps the private standalone runtime build checks", () => {
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(manifest.private, true);
  assert.equal(manifest.bin, undefined);
  assert.equal(manifest.scripts["build:design-conform"], "node scripts/build-design-conform.js");
  assert.equal(manifest.scripts["check:design-conform"], "node scripts/build-design-conform.js --check");
  assert.ok(readFileSync(path.join(root, bundlePath), "utf8").startsWith("#!/usr/bin/env node\n"));
  assert.match(readFileSync(path.join(root, noticePath), "utf8"), /Third-party licenses/);
});

test("plugin-only standalone bundle runs without node_modules", (t) => {
  const workspace = pluginOnlyWorkspace(t);
  if (workspace === null) return;

  const result = spawnSync(
    process.execPath,
    [path.join(workspace, bundlePath), path.join(workspace, "index.html")],
    { cwd: workspace, encoding: "utf8" },
  );

  assert.equal(result.status, 0, `expected exit 0, got ${result.status}: ${result.stderr}`);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /^design-conform report \(schema 1\)/);
  assert.match(result.stdout, /Mode: discovery/);
  assert.doesNotMatch(result.stdout, /ERR_MODULE_NOT_FOUND/);
});

test("plugin-only source entry points to the standalone bundle", (t) => {
  const workspace = pluginOnlyWorkspace(t);
  if (workspace === null) return;

  const result = spawnSync(
    process.execPath,
    [path.join(workspace, sourcePath), path.join(workspace, "index.html")],
    { cwd: workspace, encoding: "utf8" },
  );

  assert.equal(result.status, 3, `expected internal exit 3, got ${result.status}: ${result.stderr}`);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^design-conform: missing development dependency "[^"]+"/);
  assert.match(result.stderr, /scripts\/lib\/conform\.bundle\.mjs/);
  assert.match(result.stderr, /pnpm install --frozen-lockfile/);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND|\n\s+at /, "no raw module-resolution stack");
});
