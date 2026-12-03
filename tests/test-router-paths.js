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
} = require("../plugins/stuffbucket/skills/skill-router/scripts/runtime-paths");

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

// Populate a plugin directory (the directory holding `skills/` and both
// host manifest families) with a minimal catalog.
function populatePlugin(pluginRoot) {
  const manifest = JSON.stringify({ name: "stuffbucket", version: "9.9.9" });
  write(path.join(pluginRoot, "plugin.json"), manifest);
  write(path.join(pluginRoot, ".claude-plugin", "plugin.json"), manifest);
  const router = path.join(pluginRoot, "skills", "skill-router");
  write(path.join(router, "index.json"), JSON.stringify({ skills: [] }));
  write(path.join(router, "semantic-index.json"), JSON.stringify({}));
  write(path.join(pluginRoot, "skills", "alpha", "SKILL.md"), "# alpha\n");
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

const ENTRY = "plugins/stuffbucket/skills/alpha";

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
        path.join(pluginRoot, "skills", "skill-router", "index.json"),
      layout.indexPath,
    );
    test(
      "repo layout semanticPath",
      layout.semanticPath ===
        path.join(pluginRoot, "skills", "skill-router", "semantic-index.json"),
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
      pl.indexPath === path.join(plugin, "skills", "skill-router", "index.json"),
      pl.indexPath,
    );
    test(
      "plugin layout semanticPath",
      pl.semanticPath ===
        path.join(plugin, "skills", "skill-router", "semantic-index.json"),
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
    fs.rmSync(path.join(missingIndexTarget, "skills", "skill-router", "index.json"));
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
    const idxPath = path.join(idx, "skills", "skill-router", "index.json");
    fs.rmSync(idxPath);
    if (symlinkOrSkip(path.join(outside, "elsewhere.json"), idxPath)) {
      throwsError(
        "index.json symlinked outside root",
        () => resolveCatalogLayout(idx),
        /outside/i,
      );
    }

    const sem = makePlugin();
    const semPath = path.join(sem, "skills", "skill-router", "semantic-index.json");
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
      "skills",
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
        path.join(plugin, "skills", "alpha", "SKILL.md"),
      resolveSkillManifestPath(pl, ENTRY),
    );
    throwsError(
      "plugin layout strips exactly one prefix",
      () =>
        resolveSkillManifestPath(
          pl,
          "plugins/stuffbucket/plugins/stuffbucket/skills/alpha",
        ),
      /invalid skill path/i,
    );
    throwsError(
      "plugin layout rejects already-stripped entries",
      () => resolveSkillManifestPath(pl, "skills/alpha"),
      /invalid skill path/i,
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
          "skills",
          "alpha",
        ),
        "parent segment": "plugins/stuffbucket/skills/../skills/alpha",
        "trailing parent segment": "plugins/stuffbucket/skills/alpha/..",
        "escape through parent segments":
          "plugins/stuffbucket/skills/../../../..",
        "dot segment": "plugins/stuffbucket/skills/./alpha",
        "empty segment": "plugins/stuffbucket/skills//alpha",
        "trailing slash": "plugins/stuffbucket/skills/alpha/",
        "leading slash": "/plugins/stuffbucket/skills/alpha",
        "backslash separators": "plugins\\stuffbucket\\skills\\alpha",
        "backslash within name": "plugins/stuffbucket/skills/alpha\\..",
        "wrong prefix": "vendor/stuffbucket/skills/alpha",
        "wrong plugin": "plugins/other/skills/alpha",
        "missing skills segment": "plugins/stuffbucket/alpha",
        "extra nesting": "plugins/stuffbucket/skills/alpha/nested",
        "NUL byte": "plugins/stuffbucket/skills/alpha\0",
        "NUL byte mid-path": "plugins/stuffbucket/skills/al\0pha",
        "empty string": "",
        "prefix only": "plugins/stuffbucket/skills",
        "drive-like name": "plugins/stuffbucket/skills/C:",
        "skill-router scripts dir": "plugins/stuffbucket/skills/skill-router/scripts",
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
        ["array", ["plugins/stuffbucket/skills/alpha"]],
      ]) {
        throwsError(
          `${kind}: non-string (${label})`,
          () => resolveSkillManifestPath(layout, entry),
          /invalid skill path/i,
        );
      }
    }
  }

  // --- Symlink containment ---
  console.log("\n6. Symlinked skill directories and SKILL.md");
  {
    const outside = mkTmp();
    write(path.join(outside, "SKILL.md"), "# secret\n");

    for (const [kind, make, skillsDir] of [
      ["repo", makeRepo, (r) => path.join(r, "plugins", "stuffbucket", "skills")],
      ["plugin", makePlugin, (r) => path.join(r, "skills")],
    ]) {
      const root = make();
      const layout = resolveCatalogLayout(root);
      const skills = skillsDir(root);

      // Skill directory symlinked outside the catalog.
      const outsideLink = path.join(skills, "linked-out");
      if (symlinkOrSkip(outside, outsideLink, "dir")) {
        throwsError(
          `${kind}: skill directory symlinked outside catalog`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/skills/linked-out"),
          /symlink|outside/i,
        );
      }

      // Skill directory symlinked to a sibling skill inside the catalog.
      const insideLink = path.join(skills, "linked-in");
      if (symlinkOrSkip(path.join(skills, "alpha"), insideLink, "dir")) {
        throwsError(
          `${kind}: skill directory symlinked within catalog`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/skills/linked-in"),
          /symlink/i,
        );
      }

      // SKILL.md symlinked outside the catalog.
      const evil = path.join(skills, "evil");
      fs.mkdirSync(evil);
      if (symlinkOrSkip(path.join(outside, "SKILL.md"), path.join(evil, "SKILL.md"))) {
        throwsError(
          `${kind}: SKILL.md symlinked outside catalog`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/skills/evil"),
          /outside/i,
        );
      }

      // SKILL.md symlinked to a file elsewhere inside the selected root but
      // outside the skills catalog.
      const sneaky = path.join(skills, "sneaky");
      fs.mkdirSync(sneaky);
      const rootFile = path.join(root, "README.md");
      write(rootFile, "# readme\n");
      if (symlinkOrSkip(rootFile, path.join(sneaky, "SKILL.md"))) {
        throwsError(
          `${kind}: SKILL.md symlinked to non-catalog file in root`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/skills/sneaky"),
          /outside/i,
        );
      }

      // Dangling SKILL.md symlink.
      const dangling = path.join(skills, "dangling");
      fs.mkdirSync(dangling);
      if (symlinkOrSkip(path.join(root, "nope"), path.join(dangling, "SKILL.md"))) {
        throwsError(
          `${kind}: dangling SKILL.md symlink`,
          () => resolveSkillManifestPath(layout, "plugins/stuffbucket/skills/dangling"),
          /not found|SKILL\.md/i,
        );
      }

      // Missing SKILL.md.
      fs.mkdirSync(path.join(skills, "empty"));
      throwsError(
        `${kind}: missing SKILL.md`,
        () => resolveSkillManifestPath(layout, "plugins/stuffbucket/skills/empty"),
        /not found/i,
      );

      // Nonexistent skill directory.
      throwsError(
        `${kind}: missing skill directory`,
        () => resolveSkillManifestPath(layout, "plugins/stuffbucket/skills/ghost"),
        /not found/i,
      );

      // SKILL.md that is a directory.
      const dirManifest = path.join(skills, "dirmanifest");
      fs.mkdirSync(path.join(dirManifest, "SKILL.md"), { recursive: true });
      throwsError(
        `${kind}: SKILL.md is a directory`,
        () => resolveSkillManifestPath(layout, "plugins/stuffbucket/skills/dirmanifest"),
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

  // The skills directory itself being a symlink out of the plugin root.
  console.log("\n7. Skills directory symlinked outside the plugin root");
  {
    const outside = mkTmp();
    write(path.join(outside, "alpha", "SKILL.md"), "# outside\n");
    write(path.join(outside, "skill-router", "index.json"), "{}");
    const plugin = makePlugin();
    const skills = path.join(plugin, "skills");
    // Swap `skills/` for a symlink to an external tree that has an index.
    fs.rmSync(skills, { recursive: true });
    if (symlinkOrSkip(outside, skills, "dir")) {
      throwsError(
        "layout with skills/ symlinked outside plugin root",
        () => {
          const layout = resolveCatalogLayout(plugin);
          resolveSkillManifestPath(layout, ENTRY);
        },
        /outside/i,
      );
    }
  }

  // The skills catalog itself escaping the plugin root, with every marker
  // file still valid and inside. The layout is resolved while the catalog is
  // legitimate, then `skills/` is swapped for a symlink to an external tree
  // that holds a well-formed skill. Only the catalog-containment check in
  // resolveSkillManifestPath can reject this; it is independent of the
  // marker-escape checks in resolveCatalogLayout.
  console.log("\n8. Skills catalog resolving outside the plugin root");
  for (const [kind, make, pluginDir] of [
    ["repo", makeRepo, (r) => path.join(r, "plugins", "stuffbucket")],
    ["plugin", makePlugin, (r) => r],
  ]) {
    const root = make();
    const layout = resolveCatalogLayout(root);
    const pluginRoot = pluginDir(root);
    const skills = path.join(pluginRoot, "skills");
    test(
      `${kind}: skill resolves before the catalog is swapped`,
      resolveSkillManifestPath(layout, ENTRY) ===
        path.join(skills, "alpha", "SKILL.md"),
    );

    const outside = mkTmp();
    write(path.join(outside, "alpha", "SKILL.md"), "# outside alpha\n");
    fs.renameSync(skills, path.join(pluginRoot, "skills-moved"));
    if (symlinkOrSkip(outside, skills, "dir")) {
      throwsError(
        `${kind}: skills/ symlinked outside the plugin root is rejected`,
        () => resolveSkillManifestPath(layout, ENTRY),
        /skills catalog resolves outside/i,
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
