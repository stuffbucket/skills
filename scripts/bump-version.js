#!/usr/bin/env node

// Bump the plugin version across every version-bearing manifest, regenerate
// derived files, and verify consistency.
//
// package.json is the version seed (the root package is private; its version
// is not a published package version). The bump also updates both marketplace
// manifests and both plugin manifests (Claude and Agent Plugins 1.0).
//
// This script only edits files in the working tree. It never creates a tag or
// release, never pushes, and never publishes anything; review and commit the
// result yourself.
//
// Usage:
//   pnpm run bump -- 0.3.0
//
// In CI, pass --ci to skip rebuilds (CI already ran them).

const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const ciMode = args.includes("--ci");
const newVersion = args.find((a) => /^\d+\.\d+\.\d+$/.test(a));

if (!newVersion) {
  console.error("Usage: pnpm run bump -- <semver>");
  console.error("  e.g. pnpm run bump -- 0.3.0");
  process.exit(1);
}

// Files and the JSON paths to update
const targets = [
  { file: "package.json", fields: ["version"] },
  { file: ".claude-plugin/marketplace.json", fields: ["plugins.0.version"] },
  {
    file: ".github/plugin/marketplace.json",
    fields: ["metadata.version", "plugins.0.version"],
  },
  {
    file: "plugins/stuffbucket/.claude-plugin/plugin.json",
    fields: ["version"],
  },
  {
    file: "plugins/stuffbucket/plugin.json",
    fields: ["version"],
  },
];

function setField(obj, dotPath, value) {
  const keys = dotPath.split(".");
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
}

// 1. Update all manifest files
const changedFiles = [];
for (const target of targets) {
  const filePath = path.join(ROOT, target.file);
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  for (const field of target.fields) {
    setField(data, field, newVersion);
  }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n");
  changedFiles.push(target.file);
  console.log(`  ✓ ${target.file}`);
}

// 2. Rebuild derived files (skip in CI — already built)
if (!ciMode) {
  console.log("\nRebuilding derived files...");
  const rebuilds = [
    ["pnpm run build:index", "skill index", "plugins/stuffbucket/skills/skill-router/index.json"],
    ["pnpm run build:llms", "llms.txt", "llms.txt"],
    ["pnpm run build:readme", "README.md", "README.md"],
    ["pnpm run build:mcp", "MCP runtime bundle", "plugins/stuffbucket/runtime/stuffbucket-mcp.cjs"],
  ];
  for (const [command, label, file] of rebuilds) {
    execSync(command, { cwd: ROOT, stdio: "ignore" });
    changedFiles.push(file);
    console.log(`  ✓ ${label}`);
  }
}

// 3. Verify
console.log("\nVerifying...");
try {
  execSync("pnpm run check:versions", { cwd: ROOT, stdio: "inherit" });
} catch {
  process.exit(1);
}

// 4. Print changed files (one per line, for scripting)
console.log("\nChanged files:");
for (const f of changedFiles) {
  console.log(f);
}

console.log(`\nBumped to ${newVersion} in the working tree. Review the changes and commit them.`);
