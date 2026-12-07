#!/usr/bin/env node

// Bundles design-conform into one self-contained ESM executable so the
// marketplace plugin can run it with plain Node and no node_modules.
//
//   node scripts/build-design-conform.js            write the bundle + notices
//   node scripts/build-design-conform.js --check    build to a temp dir and compare

const fs = require("fs");
const os = require("os");
const path = require("path");
const esbuild = require("esbuild");

const ROOT = path.join(__dirname, "..");
const SKILL_DIR = path.join(
  ROOT,
  "plugins",
  "stuffbucket",
  "catalog",
  "design-conform",
);
const ENTRY = path.join(SKILL_DIR, "scripts", "conform.mjs");
const OUTPUT_DIR = path.join(SKILL_DIR, "scripts", "lib");
const BUNDLE_NAME = "conform.bundle.mjs";
const NOTICE_NAME = "LICENSE.design-conform.txt";

function licensePathFor(packageRoot) {
  const names = fs
    .readdirSync(packageRoot)
    .filter((name) => /^(?:licen[cs]e|copying)(?:\..*)?$/i.test(name))
    .sort((a, b) => a.localeCompare(b));
  return names.length > 0 ? path.join(packageRoot, names[0]) : null;
}

function packageRootFor(input) {
  let current = path.dirname(path.resolve(ROOT, input));
  const nodeModulesRoot = path.join(ROOT, "node_modules");
  while (current.startsWith(`${nodeModulesRoot}${path.sep}`)) {
    const manifestPath = path.join(current, "package.json");
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (manifest.name && manifest.version) return current;
    }
    current = path.dirname(current);
  }
  return null;
}

function authorName(author) {
  if (typeof author === "string") return author;
  if (author && typeof author.name === "string") return author.name;
  return "the package authors";
}

function licenseTextFor(packageRoot, manifest) {
  const licensePath = licensePathFor(packageRoot);
  if (licensePath !== null) return fs.readFileSync(licensePath, "utf8").trimEnd();
  if (manifest.license === "ISC") {
    return [
      `Copyright (c) ${authorName(manifest.author)}`,
      "",
      "Permission to use, copy, modify, and/or distribute this software for any",
      "purpose with or without fee is hereby granted, provided that the above",
      "copyright notice and this permission notice appear in all copies.",
      "",
      'THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES',
      "WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF",
      "MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR",
      "ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES",
      "WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN",
      "ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF",
      "OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.",
    ].join("\n");
  }
  throw new Error(
    `No license file found for ${manifest.name}@${manifest.version} (${manifest.license || "unspecified"})`,
  );
}

function thirdPartyNotices(metafile) {
  const packages = new Map();
  for (const input of Object.keys(metafile.inputs)) {
    if (!input.includes("node_modules/")) continue;
    const packageRoot = packageRootFor(input);
    if (packageRoot === null) {
      throw new Error(`Cannot locate package root for bundled input: ${input}`);
    }
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"),
    );
    packages.set(`${manifest.name}@${manifest.version}`, {
      name: manifest.name,
      version: manifest.version,
      license: manifest.license || "unspecified",
      licenseText: licenseTextFor(packageRoot, manifest),
    });
  }

  const sections = [
    "Third-party licenses for the design-conform standalone runtime bundle",
    "",
    "This file is generated from the exact packages included by esbuild.",
  ];
  for (const item of [...packages.values()].sort((a, b) =>
    `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`),
  )) {
    sections.push(
      "",
      "================================================================================",
      `${item.name}@${item.version} (${item.license})`,
      "================================================================================",
      item.licenseText,
    );
  }
  sections.push("");
  return sections.join("\n");
}

async function buildInto(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const bundlePath = path.join(outDir, BUNDLE_NAME);
  const result = await esbuild.build({
    entryPoints: [ENTRY],
    outfile: bundlePath,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18.19",
    minify: true,
    legalComments: "eof",
    banner: {
      js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
    },
    metafile: true,
    absWorkingDir: ROOT,
    logLevel: "warning",
  });
  // Some bundled package comments contain trailing spaces. Normalize generated
  // text so the committed executable satisfies the repository diff checks.
  fs.writeFileSync(
    bundlePath,
    fs.readFileSync(bundlePath, "utf8").replace(/[ \t]+$/gm, ""),
  );
  fs.writeFileSync(
    path.join(outDir, NOTICE_NAME),
    thirdPartyNotices(result.metafile),
  );
}

function sameBytes(a, b) {
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

async function main() {
  const check = process.argv.includes("--check");
  if (!check) {
    await buildInto(OUTPUT_DIR);
    console.log(
      `Wrote ${path.relative(ROOT, OUTPUT_DIR)}/{${BUNDLE_NAME},${NOTICE_NAME}}`,
    );
    return;
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "design-conform-check-"));
  try {
    await buildInto(temp);
    const stale = [BUNDLE_NAME, NOTICE_NAME].filter(
      (name) => !sameBytes(path.join(temp, name), path.join(OUTPUT_DIR, name)),
    );
    if (stale.length > 0) {
      console.error(
        `Stale or missing design-conform output: ${stale.join(", ")}. ` +
          "Run: pnpm run build:design-conform",
      );
      process.exitCode = 1;
      return;
    }
    console.log("Design-conform bundle and licenses are up to date");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
