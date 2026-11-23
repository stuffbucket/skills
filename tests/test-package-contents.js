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

const templates = walkFiles(path.join(ROOT, "plugins", "stuffbucket", "skills"))
  .filter((file) => file.split(path.sep).includes("templates"))
  .map((file) => path.relative(ROOT, file).split(path.sep).join("/"));
const binTargets = [...new Set(Object.values(packageJson.bin || {}))];
const missingTemplates = templates.filter((file) => !packedFiles.has(file));
const missingBins = binTargets.filter((file) => !packedFiles.has(file));

if (templates.length === 0) {
  console.error("FAIL: no template files found; package coverage test is ineffective");
  process.exit(1);
}

if (missingTemplates.length > 0 || missingBins.length > 0) {
  for (const file of missingTemplates) {
    console.error(`FAIL: template omitted from npm package: ${file}`);
  }
  for (const file of missingBins) {
    console.error(`FAIL: executable omitted from npm package: ${file}`);
  }
  process.exit(1);
}

console.log(
  `PASS: npm package includes ${templates.length} templates and ${binTargets.length} executable targets`,
);
