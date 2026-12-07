"use strict";

// Path boundary for the skill-router MCP runtime.
//
// The server runs in one of two layouts, selected by an explicit root argument:
//   repository  <root>/plugins/stuffbucket/{plugin.json,router,catalog}
//   plugin      <root>/{plugin.json,router,catalog}         (staged plugin)
// Both layouts may fall back to .claude-plugin/plugin.json for Claude-only
// installations.
//
// Generated index entries stay repository-relative
// (`plugins/stuffbucket/catalog/<name>`) in both layouts. This module maps an
// entry to its SKILL.md or a declared bundled resource and guarantees the
// result is a real file below that skill directory: malformed entries are
// rejected before any filesystem join, and symlinks cannot escape containment.

const fs = require("fs");
const path = require("path");

const ENTRY_PREFIX = ["plugins", "stuffbucket"];
const SKILL_NAME = /^[a-z0-9][a-z0-9-]*$/;

const ROUTER_DIR = ["router"];
const INDEX_FILE = "index.json";
const SEMANTIC_FILE = "semantic-index.json";
const MANIFEST_CANDIDATES = [
  { parts: ["plugin.json"], label: "plugin.json" },
  {
    parts: [".claude-plugin", "plugin.json"],
    label: ".claude-plugin/plugin.json",
  },
];

function isBelow(parent, child) {
  return child !== parent && child.startsWith(parent + path.sep);
}

function lexists(file) {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

function canonical(file, label) {
  try {
    return fs.realpathSync(file);
  } catch {
    throw new Error(`${label} not found`);
  }
}

// Resolve a required or present marker file and keep it inside `boundary`.
function resolveMarker(file, boundary, label) {
  const real = canonical(file, label);
  if (!isBelow(boundary, real)) {
    throw new Error(`${label} resolves outside the catalog root`);
  }
  return real;
}

function resolvePluginManifest(pluginRoot) {
  for (const candidate of MANIFEST_CANDIDATES) {
    const file = path.join(pluginRoot, ...candidate.parts);
    if (lexists(file)) {
      return resolveMarker(file, pluginRoot, candidate.label);
    }
  }
  throw new Error(
    "Plugin manifest not found (expected plugin.json or .claude-plugin/plugin.json)",
  );
}

function resolveCatalogLayout(rootArg) {
  if (
    typeof rootArg !== "string" ||
    rootArg.length === 0 ||
    rootArg.includes("\0")
  ) {
    throw new Error(
      "A catalog root directory argument is required (repository or plugin root)",
    );
  }

  let root;
  try {
    root = fs.realpathSync(path.resolve(rootArg));
  } catch {
    throw new Error("Catalog root does not exist or is not accessible");
  }
  if (!fs.statSync(root).isDirectory()) {
    throw new Error("Catalog root is not a directory");
  }

  const repoPluginRoot = path.join(root, ...ENTRY_PREFIX);
  const isRepo = lexists(path.join(repoPluginRoot, ...ROUTER_DIR, INDEX_FILE));
  const isPlugin = lexists(path.join(root, ...ROUTER_DIR, INDEX_FILE));

  if (isRepo && isPlugin) {
    throw new Error(
      "Catalog root is ambiguous: it matches both the repository and plugin layouts",
    );
  }
  if (!isRepo && !isPlugin) {
    throw new Error(
      "Catalog root matches neither the repository layout (plugins/stuffbucket/router/index.json) nor the plugin layout (router/index.json)",
    );
  }

  const kind = isRepo ? "repository" : "plugin";
  const declaredPluginRoot = isRepo ? repoPluginRoot : root;
  const pluginRoot = canonical(declaredPluginRoot, "Plugin root");
  if (pluginRoot !== root && !isBelow(root, pluginRoot)) {
    throw new Error("Plugin root resolves outside the catalog root");
  }

  const routerDir = path.join(pluginRoot, ...ROUTER_DIR);
  const indexPath = resolveMarker(
    path.join(routerDir, INDEX_FILE),
    pluginRoot,
    "index.json",
  );
  const semanticFile = path.join(routerDir, SEMANTIC_FILE);
  // The semantic index is optional; when present it must stay contained.
  const semanticPath = lexists(semanticFile)
    ? resolveMarker(semanticFile, pluginRoot, "semantic-index.json")
    : semanticFile;
  const pluginManifestPath = resolvePluginManifest(pluginRoot);

  return {
    kind,
    root,
    pluginRoot,
    indexPath,
    semanticPath,
    pluginManifestPath,
  };
}

function invalid(reason) {
  return new Error(`Invalid skill path: ${reason}`);
}

// Validate an index entry and return the skill name, without touching the
// filesystem. Entries are always `plugins/stuffbucket/catalog/<name>`.
function parseEntry(entry) {
  if (typeof entry !== "string" || entry.length === 0) {
    throw invalid("expected a non-empty string");
  }
  if (entry.includes("\0")) throw invalid("contains a NUL byte");
  if (entry.includes("\\")) throw invalid("contains a backslash");
  if (entry.startsWith("/")) throw invalid("must be relative");

  const segments = entry.split("/");
  if (segments.some((s) => s === "")) throw invalid("contains an empty segment");
  if (segments.some((s) => s === "." || s === "..")) {
    throw invalid("contains a dot segment");
  }
  if (
    segments.length !== ENTRY_PREFIX.length + 2 ||
    segments[0] !== ENTRY_PREFIX[0] ||
    segments[1] !== ENTRY_PREFIX[1] ||
    segments[2] !== "catalog"
  ) {
    throw invalid("expected plugins/stuffbucket/catalog/<name>");
  }

  const name = segments[3];
  if (!SKILL_NAME.test(name)) throw invalid("malformed skill name");
  return name;
}

function resolveSkillDirectory(layout, indexEntryPath) {
  const name = parseEntry(indexEntryPath);

  // Both layouts keep configurable skills under <pluginRoot>/catalog; in the
  // plugin layout the single `plugins/stuffbucket/` prefix was stripped by
  // construction.
  const catalogRoot = canonical(
    path.join(layout.pluginRoot, "catalog"),
    "Skill catalog",
  );
  if (!isBelow(layout.pluginRoot, catalogRoot)) {
    throw new Error("Skill catalog resolves outside the plugin root");
  }

  const declaredSkillDir = path.join(catalogRoot, name);
  let dirStat;
  try {
    dirStat = fs.lstatSync(declaredSkillDir);
  } catch {
    throw new Error(`Skill directory not found for ${indexEntryPath}`);
  }
  if (dirStat.isSymbolicLink()) {
    throw invalid("skill directory is a symlink");
  }
  if (!dirStat.isDirectory()) {
    throw invalid("skill path is not a directory");
  }

  const skillDir = canonical(declaredSkillDir, `Skill directory for ${indexEntryPath}`);
  if (!isBelow(catalogRoot, skillDir)) {
    throw new Error("Skill directory resolves outside the skill catalog");
  }
  return skillDir;
}

function resolveSkillManifestPath(layout, indexEntryPath) {
  const skillDir = resolveSkillDirectory(layout, indexEntryPath);
  const manifest = canonical(
    path.join(skillDir, "SKILL.md"),
    `SKILL.md for ${indexEntryPath}`,
  );
  if (!isBelow(skillDir, manifest)) {
    throw new Error("SKILL.md resolves outside the skill directory");
  }
  if (!fs.statSync(manifest).isFile()) {
    throw new Error("SKILL.md is not a file");
  }
  return manifest;
}

const RESOURCE_ROOTS = new Set(["assets", "references", "scripts", "templates"]);

function parseResourcePath(resourcePath) {
  if (typeof resourcePath !== "string" || resourcePath.length === 0) {
    throw invalid("resource path must be a non-empty string");
  }
  if (resourcePath.includes("\0")) throw invalid("resource path contains a NUL byte");
  if (resourcePath.includes("\\")) throw invalid("resource path contains a backslash");
  if (resourcePath.startsWith("/")) throw invalid("resource path must be relative");

  const segments = resourcePath.split("/");
  if (segments.length < 2 || !RESOURCE_ROOTS.has(segments[0])) {
    throw invalid(
      "resource path must start with assets/, references/, scripts/, or templates/",
    );
  }
  if (segments.some((segment) => segment === "")) {
    throw invalid("resource path contains an empty segment");
  }
  if (segments.some((segment) => segment === "." || segment === "..")) {
    throw invalid("resource path contains a dot segment");
  }
  return segments;
}

function resolveSkillResourcePath(layout, indexEntryPath, resourcePath) {
  const skillDir = resolveSkillDirectory(layout, indexEntryPath);
  const segments = parseResourcePath(resourcePath);
  let current = skillDir;

  for (let index = 0; index < segments.length; index++) {
    current = path.join(current, segments[index]);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      throw new Error(`Skill resource not found: ${resourcePath}`);
    }
    if (stat.isSymbolicLink()) {
      throw invalid("skill resource contains a symlink");
    }
    if (index < segments.length - 1 && !stat.isDirectory()) {
      throw invalid("skill resource parent is not a directory");
    }
    if (index === segments.length - 1 && !stat.isFile()) {
      throw invalid("skill resource is not a file");
    }
  }

  const resource = canonical(current, `Skill resource ${resourcePath}`);
  if (!isBelow(skillDir, resource)) {
    throw new Error("Skill resource resolves outside the skill directory");
  }
  return resource;
}

module.exports = {
  resolveCatalogLayout,
  resolveSkillManifestPath,
  resolveSkillResourcePath,
};
