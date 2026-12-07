#!/usr/bin/env node

// Path-boundary tests for the MCP runtime (runtime-paths.js).
//
// Uses real temporary directories and real symlinks. No Git, no registry.
//
// Usage: node tests/test-router-paths.js
// Exit code: 0 = all pass, 1 = failures

const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  resolveCatalogLayout,
  resolveSkillManifestPath,
  resolveSkillResourcePath,
} = require("../plugins/stuffbucket/router/scripts/runtime-paths");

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

function throwsError(name, fn, pattern) {
  try {
    fn();
  } catch (err) {
    const ok = pattern ? pattern.test(err.message) : true;
    test(name, ok, `error message "${err.message}" did not match ${pattern}`);
    return;
  }
  test(name, false, "expected an error, but none was thrown");
}

const tmpRoots = [];
function mkTmp() {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "router-paths-")),
  );
  tmpRoots.push(dir);
  return dir;
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

// Populate a plugin directory (the directory holding `router/` and both
// host manifest families) with a minimal catalog.
function populatePlugin(pluginRoot) {
  const manifest = JSON.stringify({ name: "stuffbucket", version: "9.9.9" });
  write(path.join(pluginRoot, "plugin.json"), manifest);
  write(path.join(pluginRoot, ".claude-plugin", "plugin.json"), manifest);
  const router = path.join(pluginRoot, "router");
  write(path.join(router, "index.json"), JSON.stringify({ skills: [] }));
  write(path.join(router, "semantic-index.json"), JSON.stringify({}));
  write(path.join(pluginRoot, "catalog", "alpha", "SKILL.md"), "# alpha\n");
  write(
    path.join(pluginRoot, "catalog", "alpha", "references", "note.md"),
    "# note\n",
  );
  write(
    path.join(pluginRoot, "catalog", "alpha", "scripts", "echo.sh"),
    "#!/bin/sh\nprintf '%s\\n' \"$1\"\n",
  );
  write(
    path.join(pluginRoot, "catalog", "alpha", "templates", "sample.txt"),
    "sample\n",
  );
}

function makeRepo() {
  const root = mkTmp();
  populatePlugin(path.join(root, "plugins", "stuffbucket"));
  return root;
}

function makePlugin() {
  const root = mkTmp();
  populatePlugin(root);
  return root;
}

function symlinkOrSkip(target, link, type) {
  try {
    fs.symlinkSync(target, link, type);
    return true;
  } catch (err) {
    console.log(`  - skipped (symlinks unavailable: ${err.code})`);
    return false;
  }
}

const ENTRY = "plugins/stuffbucket/catalog/alpha";

function main() {
  console.log("Router Path Boundary Tests");
  console.log("==========================\n");

  // --- Layout detection ---
  console.log("1. Layout detection");
  {
    const repo = makeRepo();
    const layout = resolveCatalogLayout(repo);
    const pluginRoot = path.join(repo, "plugins", "stuffbucket");
    test("repo layout kind", layout.kind === "repository", layout.kind);
    test("repo layout root", layout.root === repo, layout.root);
    test("repo layout pluginRoot", layout.pluginRoot === pluginRoot);
    test(
      "repo layout indexPath",
      layout.indexPath ===
        path.join(pluginRoot, "router", "index.json"),
      layout.indexPath,
    );
    test(
      "repo layout semanticPath",
      layout.semanticPath ===
        path.join(pluginRoot, "router", "semantic-index.json"),
      layout.semanticPath,
    );
    test(
      "repo layout prefers the Agent Plugins manifest",
      layout.pluginManifestPath === path.join(pluginRoot, "plugin.json"),
      layout.pluginManifestPath,
    );
    test(
      "repo layout accepts a relative/unnormalized root argument",
      resolveCatalogLayout(path.join(repo, "plugins", "..")).root === repo,
    );

    const plugin = makePlugin();
    const pl = resolveCatalogLayout(plugin);
    test("plugin layout kind", pl.kind === "plugin", pl.kind);
    test("plugin layout root", pl.root === plugin);
    test("plugin layout pluginRoot", pl.pluginRoot === plugin);
    test(
      "plugin layout indexPath",
      pl.indexPath === path.join(plugin, "router", "index.json"),
      pl.indexPath,
    );
    test(
      "plugin layout semanticPath",
      pl.semanticPath ===
        path.join(plugin, "router", "semantic-index.json"),
    );
    test(
      "plugin layout prefers the Agent Plugins manifest",
      pl.pluginManifestPath === path.join(plugin, "plugin.json"),
      pl.pluginManifestPath,
    );

    const claudeOnly = makePlugin();
    fs.rmSync(path.join(claudeOnly, "plugin.json"));
    const claudeLayout = resolveCatalogLayout(claudeOnly);
    test(
      "plugin layout falls back to the Claude manifest",
      claudeLayout.pluginManifestPath ===
        path.join(claudeOnly, ".claude-plugin", "plugin.json"),
      claudeLayout.pluginManifestPath,
    );
  }

  // --- Startup errors ---
  console.log("\n2. Startup errors");
  {
    throwsError("undefined root", () => resolveCatalogLayout(undefined), /root/i);
    throwsError("empty root", () => resolveCatalogLayout(""), /root/i);
    throwsError(
      "NUL byte in root",
      () => resolveCatalogLayout("/tmp/a\0b"),
      /root/i,
    );
    throwsError(
      "nonexistent root",
      () => resolveCatalogLayout(path.join(mkTmp(), "missing")),
      /root/i,
    );
    throwsError(
      "root matching neither layout",
      () => resolveCatalogLayout(mkTmp()),
      /neither|unrecognized|not a/i,
    );

    const ambiguous = makeRepo();
    populatePlugin(ambiguous);
    throwsError(
      "root matching both layouts",
      () => resolveCatalogLayout(ambiguous),
      /ambiguous/i,
    );

    const missingManifest = makePlugin();
    fs.rmSync(path.join(missingManifest, "plugin.json"));
    fs.rmSync(path.join(missingManifest, ".claude-plugin", "plugin.json"));
    throwsError(
      "missing both plugin manifests",
      () => resolveCatalogLayout(missingManifest),
      /plugin\.json/,
    );

    const missingIndexTarget = makePlugin();
    fs.rmSync(path.join(missingIndexTarget, "router", "index.json"));
    throwsError(
      "missing index",
      () => resolveCatalogLayout(missingIndexTarget),
      /neither|unrecognized|not a/i,
    );
  }

  // --- Marker containment ---
  console.log("\n3. Marker files must stay inside the selected root");
  {
    const outside = mkTmp();
    write(path.join(outside, "elsewhere.json"), "{}");

    const idx = makePlugin();
    const idxPath = path.join(idx, "router", "index.json");
    fs.rmSync(idxPath);
    if (symlinkOrSkip(path.join(outside, "elsewhere.json"), idxPath)) {
      throwsError(
        "index.json symlinked outside root",
        () => resolveCatalogLayout(idx),
        /outside/i,
      );
    }

    const sem = makePlugin();
    const semPath = path.join(sem, "router", "semantic-index.json");
    fs.rmSync(semPath);
    if (symlinkOrSkip(path.join(outside, "elsewhere.json"), semPath)) {
      throwsError(
        "semantic-index.json symlinked outside root",
        () => resolveCatalogLayout(sem),
        /outside/i,
      );
    }

    const man = makePlugin();
    const manPath = path.join(man, "plugin.json");
    fs.rmSync(manPath);
    if (symlinkOrSkip(path.join(outside, "elsewhere.json"), manPath)) {
      throwsError(
        "Agent Plugins manifest symlinked outside root",
        () => resolveCatalogLayout(man),
        /outside/i,
      );
    }

    const claudeMan = makePlugin();
    fs.rmSync(path.join(claudeMan, "plugin.json"));
    const claudeManPath = path.join(
      claudeMan,
      ".claude-plugin",
      "plugin.json",
    );
    fs.rmSync(claudeManPath);
    if (symlinkOrSkip(path.join(outside, "elsewhere.json"), claudeManPath)) {
      throwsError(
        "Claude fallback manifest symlinked outside root",
        () => resolveCatalogLayout(claudeMan),
        /outside/i,
      );
    }

    const repo = makeRepo();
    const repoManifest = path.join(repo, "plugins", "stuffbucket", "plugin.json");
    fs.rmSync(repoManifest);
    // Inside the repo root but outside the plugin directory is still rejected.
    write(path.join(repo, "other.json"), "{}");
    if (symlinkOrSkip(path.join(repo, "other.json"), repoManifest)) {
      throwsError(
        "repo plugin.json symlinked outside the plugin directory",
        () => resolveCatalogLayout(repo),
        /outside/i,
      );
    }

    const linkedRoot = makeRepo();
    const linkParent = mkTmp();
    const via = path.join(linkParent, "via-link");
    if (symlinkOrSkip(linkedRoot, via)) {
      test(
        "root passed through a symlink is canonicalized",
        resolveCatalogLayout(via).root === linkedRoot,
      );
    }
  }

  // --- Valid resolution ---
  console.log("\n4. Valid entries");
  {
    const repo = makeRepo();
    const layout = resolveCatalogLayout(repo);
    const expected = path.join(
      repo,
      "plugins",
      "stuffbucket",
      "catalog",
      "alpha",
      "SKILL.md",
    );
    test(
      "repo layout resolves entry to canonical SKILL.md",
      resolveSkillManifestPath(layout, ENTRY) === expected,
      resolveSkillManifestPath(layout, ENTRY),
    );

    const plugin = makePlugin();
    const pl = resolveCatalogLayout(plugin);
    test(
      "plugin layout strips one plugins/stuffbucket/ prefix",
      resolveSkillManifestPath(pl, ENTRY) ===
        path.join(plugin, "catalog", "alpha", "SKILL.md"),
      resolveSkillManifestPath(pl, ENTRY),
    );
    throwsError(
      "plugin layout strips exactly one prefix",
      () =>
        resolveSkillManifestPath(
          pl,
          "plugins/stuffbucket/plugins/stuffbucket/catalog/alpha",
        ),
      /invalid skill path/i,
    );
    throwsError(
      "plugin layout rejects already-stripped entries",
      () => resolveSkillManifestPath(pl, "catalog/alpha"),
      /invalid skill path/i,
    );
    test(
      "plugin layout resolves a bundled reference",
      resolveSkillResourcePath(pl, ENTRY, "references/note.md") ===
        path.join(plugin, "catalog", "alpha", "references", "note.md"),
    );
    test(
      "plugin layout resolves a bundled script",
      resolveSkillResourcePath(pl, ENTRY, "scripts/echo.sh") ===
        path.join(plugin, "catalog", "alpha", "scripts", "echo.sh"),
    );
    test(
      "plugin layout resolves a bundled template",
      resolveSkillResourcePath(pl, ENTRY, "templates/sample.txt") ===
        path.join(plugin, "catalog", "alpha", "templates", "sample.txt"),
    );
  }

  // --- Malformed entries ---
  console.log("\n5. Malformed entries are rejected before joining");
  {
    for (const [kind, make] of [
      ["repo", makeRepo],
      ["plugin", makePlugin],
    ]) {
      const root = make();
      const layout = resolveCatalogLayout(root);
      // A would-be escape target that exists, so rejection must come from
      // validation rather than from a missing file.
      write(path.join(path.dirname(root), "SKILL.md"), "# escaped\n");

      const cases = {
        "absolute path": "/etc/passwd",
        "absolute path to existing skill": path.join(
          root,
          "plugins",
          "stuffbucket",
          "catalog",
          "alpha",
        ),
        "parent segment": "plugins/stuffbucket/catalog/../catalog/alpha",
        "trailing parent segment": "plugins/stuffbucket/catalog/alpha/..",
        "escape through parent segments":
          "plugins/stuffbucket/catalog/../../../..",
        "dot segment": "plugins/stuffbucket/catalog/./alpha",
        "empty segment": "plugins/stuffbucket/catalog//alpha",
        "trailing slash": "plugins/stuffbucket/catalog/alpha/",
        "leading slash": "/plugins/stuffbucket/catalog/alpha",
        "backslash separators": "plugins\\stuffbucket\\catalog\\alpha",
        "backslash within name": "plugins/stuffbucket/catalog/alpha\\..",
        "wrong prefix": "vendor/stuffbucket/catalog/alpha",
        "wrong plugin": "plugins/other/catalog/alpha",
        "legacy skills segment": "plugins/stuffbucket/skills/alpha",
        "extra nesting": "plugins/stuffbucket/catalog/alpha/nested",
        "NUL byte": "plugins/stuffbucket/catalog/alpha\0",
        "NUL byte mid-path": "plugins/stuffbucket/catalog/al\0pha",
        "empty string": "",
        "prefix only": "plugins/stuffbucket/catalog",
        "drive-like name": "plugins/stuffbucket/catalog/C:",
        "skill-router scripts dir": "plugins/stuffbucket/router/scripts",
      };
      for (const [label, entry] of Object.entries(cases)) {
        throwsError(
          `${kind}: ${label}`,
          () => resolveSkillManifestPath(layout, entry),
          /invalid skill path/i,
        );
      }
      for (const [label, entry] of [
        ["undefined", undefined],
        ["null", null],
        ["number", 42],
        ["object", {}],
        ["array", ["plugins/stuffbucket/catalog/alpha"]],
      ]) {
        throwsError(
          `${kind}: non-string (${label})`,
          () => resolveSkillManifestPath(layout, entry),
          /invalid skill path/i,
        );
      }
    }
  }

  console.log("\n5a. Malformed resource paths");
  {
    const plugin = makePlugin();
    const layout = resolveCatalogLayout(plugin);
    for (const [label, resource] of [
      ["absolute", "/etc/passwd"],
      ["parent traversal", "scripts/../SKILL.md"],
      ["dot segment", "references/./note.md"],
      ["backslash", "references\\note.md"],
      ["undeclared root", "SKILL.md"],
      ["missing file", "references/missing.md"],
    ]) {
      throwsError(
        `resource: ${label}`,
        () => resolveSkillResourcePath(layout, ENTRY, resource),
        /invalid skill path|not found/i,
      );
    }
  }

  // --- Symlink containment ---
  console.log("\n6. Symlinked skill directories and SKILL.md");
  {
    const outside = mkTmp();
    write(path.join(outside, "SKILL.md"), "# secret\n");

    for (const [kind, make, catalogDir] of [
      ["repo", makeRepo, (r) => path.join(r, "plugins", "stuffbucket", "catalog")],
      ["plugin", makePlugin, (r) => path.join(r, "catalog")],
    ]) {
      const root = make();
      const layout = resolveCatalogLayout(root);
      const skills = catalogDir(root);

      // Skill directory symlinked outside the catalog.
      const outsideLink = path.join(skills, "linked-out");
      if (symlinkOrSkip(outside, outsideLink, "dir")) {
        throwsError(
          `${kind}: skill directory symlinked outside catalog`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/catalog/linked-out"),
          /symlink|outside/i,
        );
      }

      // Skill directory symlinked to a sibling skill inside the catalog.
      const insideLink = path.join(skills, "linked-in");
      if (symlinkOrSkip(path.join(skills, "alpha"), insideLink, "dir")) {
        throwsError(
          `${kind}: skill directory symlinked within catalog`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/catalog/linked-in"),
          /symlink/i,
        );
      }

      // SKILL.md symlinked outside the catalog.
      const evil = path.join(skills, "evil");
      fs.mkdirSync(evil);
      if (symlinkOrSkip(path.join(outside, "SKILL.md"), path.join(evil, "SKILL.md"))) {
        throwsError(
          `${kind}: SKILL.md symlinked outside catalog`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/catalog/evil"),
          /outside/i,
        );
      }

      // SKILL.md symlinked to a file elsewhere inside the selected root but
      // outside the skill catalog.
      const sneaky = path.join(skills, "sneaky");
      fs.mkdirSync(sneaky);
      const rootFile = path.join(root, "README.md");
      write(rootFile, "# readme\n");
      if (symlinkOrSkip(rootFile, path.join(sneaky, "SKILL.md"))) {
        throwsError(
          `${kind}: SKILL.md symlinked to non-catalog file in root`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/catalog/sneaky"),
          /outside/i,
        );
      }

      // Dangling SKILL.md symlink.
      const dangling = path.join(skills, "dangling");
      fs.mkdirSync(dangling);
      if (symlinkOrSkip(path.join(root, "nope"), path.join(dangling, "SKILL.md"))) {
        throwsError(
          `${kind}: dangling SKILL.md symlink`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/catalog/dangling"),
          /not found|SKILL\.md/i,
        );
      }

      // Bundled resources cannot traverse a symlink, even when its target is a
      // regular file elsewhere in the catalog or outside it.
      const linkedResource = path.join(
        skills,
        "alpha",
        "references",
        "linked.md",
      );
      if (symlinkOrSkip(path.join(outside, "SKILL.md"), linkedResource)) {
        throwsError(
          `${kind}: resource symlinked outside skill directory`,
          () => resolveSkillResourcePath(layout, ENTRY, "references/linked.md"),
          /symlink/i,
        );
      }

      // Missing SKILL.md.
      fs.mkdirSync(path.join(skills, "empty"));
      throwsError(
        `${kind}: missing SKILL.md`,
        () => resolveSkillManifestPath(layout, "plugins/stuffbucket/catalog/empty"),
        /not found/i,
      );

      // Nonexistent skill directory.
      throwsError(
        `${kind}: missing skill directory`,
        () => resolveSkillManifestPath(layout, "plugins/stuffbucket/catalog/ghost"),
        /not found/i,
      );

      // SKILL.md that is a directory.
      const dirManifest = path.join(skills, "dirmanifest");
      fs.mkdirSync(path.join(dirManifest, "SKILL.md"), { recursive: true });
      throwsError(
        `${kind}: SKILL.md is a directory`,
        () => resolveSkillManifestPath(layout, "plugins/stuffbucket/catalog/dirmanifest"),
        /not a file|not found/i,
      );

      // Valid skill still resolves after the hostile fixtures exist.
      test(
        `${kind}: valid skill unaffected by hostile siblings`,
        resolveSkillManifestPath(layout, ENTRY) ===
          path.join(skills, "alpha", "SKILL.md"),
      );
    }
  }

  // The router directory itself being a symlink out of the plugin root.
  console.log("\n7. Router directory symlinked outside the plugin root");
  {
    const outside = mkTmp();
    write(path.join(outside, "index.json"), "{}");
    const plugin = makePlugin();
    const router = path.join(plugin, "router");
    // Swap `router/` for a symlink to an external tree that has an index.
    fs.rmSync(router, { recursive: true });
    if (symlinkOrSkip(outside, router, "dir")) {
      throwsError(
        "layout with router/ symlinked outside plugin root",
        () => {
          const layout = resolveCatalogLayout(plugin);
          resolveSkillManifestPath(layout, ENTRY);
        },
        /outside/i,
      );
    }
  }

  // The configurable catalog itself escaping the plugin root, with every
  // router marker still valid and inside. The layout is resolved while the
  // catalog is legitimate, then `catalog/` is swapped for a symlink to an
  // external tree that holds a well-formed skill. Only the catalog-containment
  // check in resolveSkillManifestPath can reject this.
  console.log("\n8. Skill catalog resolving outside the plugin root");
  for (const [kind, make, pluginDir] of [
    ["repo", makeRepo, (r) => path.join(r, "plugins", "stuffbucket")],
    ["plugin", makePlugin, (r) => r],
  ]) {
    const root = make();
    const layout = resolveCatalogLayout(root);
    const pluginRoot = pluginDir(root);
    const catalog = path.join(pluginRoot, "catalog");
    test(
      `${kind}: skill resolves before the catalog is swapped`,
      resolveSkillManifestPath(layout, ENTRY) ===
        path.join(catalog, "alpha", "SKILL.md"),
    );

    const outside = mkTmp();
    write(path.join(outside, "alpha", "SKILL.md"), "# outside alpha\n");
    fs.renameSync(catalog, path.join(pluginRoot, "catalog-moved"));
    if (symlinkOrSkip(outside, catalog, "dir")) {
      throwsError(
        `${kind}: catalog/ symlinked outside the plugin root is rejected`,
        () => resolveSkillManifestPath(layout, ENTRY),
        /skill catalog resolves outside/i,
      );
    }
  }

  for (const dir of tmpRoots) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {
      // best-effort cleanup
    }
  }

  console.log(`\n${"=".repeat(26)}`);
  console.log(`PASS: ${passed}  FAIL: ${failed}`);
  console.log(failed === 0 ? "ALL TESTS PASSED" : "SOME TESTS FAILED");
  console.log("");
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
