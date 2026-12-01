#!/usr/bin/env node

// Bundles the MCP skill-router server into one self-contained CommonJS file so
// an installed plugin runs with plain `node` and no node_modules.
//
//   node scripts/build-mcp-runtime.js            write plugins/stuffbucket/runtime/*
//   node scripts/build-mcp-runtime.js --check    build to a temp dir and byte-compare
//
// Outputs:
//   runtime/stuffbucket-mcp.cjs     the bundle (legal comments kept at end of file)
//   runtime/LICENSE.fusejs.txt      the full Fuse.js (Apache-2.0) license text

const fs = require("fs");
const os = require("os");
const path = require("path");
const esbuild = require("esbuild");

const ROOT = path.join(__dirname, "..");
const ENTRY = path.join(
  ROOT,
  "plugins",
  "stuffbucket",
  "skills",
  "skill-router",
  "scripts",
  "mcp-server.js",
);
const RUNTIME_DIR = path.join(ROOT, "plugins", "stuffbucket", "runtime");
const BUNDLE_NAME = "stuffbucket-mcp.cjs";
const LICENSE_NAME = "LICENSE.fusejs.txt";
const FUSE_LICENSE = path.join(ROOT, "node_modules", "fuse.js", "LICENSE");

// Fuse.js ships its Apache-2.0 notice as a plain block comment (`/** ... */`),
// which esbuild treats as ordinary and drops. Promote exactly that leading
// comment to a legal comment (`/*! ... */`) so `legalComments: "eof"` keeps it,
// and fail the build rather than silently lose the notice if it ever changes.
const keepFuseNotice = {
  name: "keep-fuse-notice",
  setup(build) {
    build.onLoad({ filter: /node_modules[\\/]fuse\.js[\\/].*\.[cm]?js$/ }, (args) => {
      const source = fs.readFileSync(args.path, "utf8");
      if (!/^\/\*\*\n \* Fuse\.js v[^\n]*\n[\s\S]*?Apache[\s\S]*?\*\//.test(source)) {
        throw new Error(`Fuse.js license header not found at the top of ${args.path}`);
      }
      return {
        contents: source.replace(/^\/\*\*/, "/*!"),
        loader: "js",
      };
    });
  },
};

async function buildInto(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  await esbuild.build({
    entryPoints: [ENTRY],
    outfile: path.join(outDir, BUNDLE_NAME),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    legalComments: "eof",
    plugins: [keepFuseNotice],
    // Deterministic output: no absolute paths or timestamps in the bundle.
    absWorkingDir: ROOT,
    logLevel: "warning",
  });
  fs.copyFileSync(FUSE_LICENSE, path.join(outDir, LICENSE_NAME));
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
    await buildInto(RUNTIME_DIR);
    console.log(`Wrote ${path.relative(ROOT, RUNTIME_DIR)}/{${BUNDLE_NAME},${LICENSE_NAME}}`);
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "stuffbucket-mcp-check-"));
  try {
    await buildInto(tmp);
    const stale = [BUNDLE_NAME, LICENSE_NAME].filter(
      (name) => !sameBytes(path.join(tmp, name), path.join(RUNTIME_DIR, name)),
    );
    if (stale.length > 0) {
      console.error(
        `Stale or missing runtime output: ${stale.join(", ")}. Run: pnpm run build:mcp`,
      );
      process.exitCode = 1;
      return;
    }
    console.log("Runtime bundle and license are up to date");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
