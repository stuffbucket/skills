#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const packageJson = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
);

function walkFiles(directory) {
  if (!fs.existsSync(directory)) return [];

  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return walkFiles(fullPath);
    return entry.isFile() ? [fullPath] : [];
  });
}

const packOutput = execFileSync(
  "npm",
  ["pack", "--dry-run", "--json", "--ignore-scripts"],
  { cwd: ROOT, encoding: "utf8" },
);
const [packResult] = JSON.parse(packOutput);
const packedFiles = new Set(packResult.files.map((file) => file.path));

const skillsRoot = path.join(ROOT, "plugins", "stuffbucket", "skills");
const resourceDirectories = new Set([
  "assets",
  "references",
  "resources",
  "rules",
  "scripts",
  "templates",
]);
const skillResources = walkFiles(skillsRoot)
  .filter((file) => {
    const relativeParts = path.relative(skillsRoot, file).split(path.sep);
    if (relativeParts.includes("__pycache__") || file.endsWith(".pyc")) return false;
    return (
      resourceDirectories.has(relativeParts[1]) ||
      (relativeParts.length === 2 && relativeParts[1] === "AGENTS.md")
    );
  })
  .map((file) => path.relative(ROOT, file).split(path.sep).join("/"));
const templateCount = skillResources.filter((file) =>
  file.split("/").includes("templates"),
).length;
const binTargets = [...new Set(Object.values(packageJson.bin || {}))];
const missingResources = skillResources.filter((file) => !packedFiles.has(file));
const missingBins = binTargets.filter((file) => !packedFiles.has(file));

if (templateCount === 0) {
  console.error("FAIL: no template files found; package coverage test is ineffective");
  process.exit(1);
}

if (missingResources.length > 0 || missingBins.length > 0) {
  for (const file of missingResources) {
    console.error(`FAIL: skill resource omitted from npm package: ${file}`);
  }
  for (const file of missingBins) {
    console.error(`FAIL: executable omitted from npm package: ${file}`);
  }
  process.exit(1);
}

console.log(
  `PASS: npm package includes ${skillResources.length} skill resources (${templateCount} templates) and ${binTargets.length} executable targets`,
);
