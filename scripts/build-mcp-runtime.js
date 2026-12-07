#!/usr/bin/env node

// Cross-compiles the Go MCP server (server/) into the plugin runtime so an
// installed plugin needs no Node.js or other runtime on the host.
//
//   node scripts/build-mcp-runtime.js            write plugins/stuffbucket/runtime/*
//   node scripts/build-mcp-runtime.js --check    build to a temp dir and byte-compare
//
// Builds are reproducible: CGO off, the mise-pinned toolchain only
// (GOTOOLCHAIN=local), -trimpath, no VCS stamping, and an empty build ID.
// Outputs, relative to plugins/stuffbucket/runtime/:
//   <target binaries>             see TARGETS
//   THIRD_PARTY_NOTICES.txt       licenses of Go and every module linked in
//   LICENSE.fusejs.txt            Fuse.js (Apache-2.0); server/internal/fuse ports it

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const SERVER_DIR = path.join(ROOT, "server");
const PACKAGE = "./cmd/stuffbucket-mcp";
const RUNTIME_DIR = path.join(ROOT, "plugins", "stuffbucket", "runtime");
const NOTICES_NAME = "THIRD_PARTY_NOTICES.txt";
const FUSE_LICENSE_NAME = "LICENSE.fusejs.txt";
const FUSE_LICENSE_SOURCE = path.join(SERVER_DIR, "internal", "fuse", FUSE_LICENSE_NAME);

// The one place that maps build targets to their shipped paths. Windows
// x64 sits at the runtime root so hosts that resolve the extensionless
// `runtime/stuffbucket-mcp` command on Windows find the sibling .exe.
const TARGETS = [
  { goos: "darwin", goarch: "arm64", out: "darwin-arm64/stuffbucket-mcp" },
  { goos: "darwin", goarch: "amd64", out: "darwin-x64/stuffbucket-mcp" },
  { goos: "linux", goarch: "arm64", out: "linux-arm64/stuffbucket-mcp" },
  { goos: "linux", goarch: "amd64", out: "linux-x64/stuffbucket-mcp" },
  { goos: "windows", goarch: "arm64", out: "windows-arm64/stuffbucket-mcp.exe" },
  { goos: "windows", goarch: "amd64", out: "stuffbucket-mcp.exe" },
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

// Variables that only say where modules and caches live; they cannot change
// the bytes of a build. Every other GO*/CGO_* setting is dropped and the
// build-affecting ones are pinned below.
const PASSTHROUGH_GO_ENV = new Set([
  "GOPATH",
  "GOMODCACHE",
  "GOCACHE",
  "GOPROXY",
  "GOSUMDB",
  "GONOSUMDB",
  "GOPRIVATE",
  "GONOPROXY",
  "GOINSECURE",
]);

function goEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(GO|CGO_)/.test(key) && !PASSTHROUGH_GO_ENV.has(key)) delete env[key];
  }
  return {
    ...env,
    CGO_ENABLED: "0",
    GOTOOLCHAIN: "local",
    GOFLAGS: "-mod=readonly",
    GOAMD64: "v1",
    GOARM64: "v8.0",
    GOEXPERIMENT: "",
    // Also settable through `go env -w`, which the variable scrub above cannot see.
    GOFIPS140: "off",
    ...extra,
  };
}

function go(args, extraEnv) {
  const result = spawnSync("go", args, {
    cwd: SERVER_DIR,
    env: goEnv(extraEnv),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    fail(`Cannot run go (${result.error.message}). Install the pinned toolchain: mise install`);
  }
  if (result.status !== 0) {
    fail(`go ${args.join(" ")} failed:\n${result.stderr}`);
  }
  return result.stdout;
}

function pinnedGoVersion() {
  const mise = fs.readFileSync(path.join(ROOT, "mise.toml"), "utf8");
  const match = /^\s*go\s*=\s*"([^"]+)"/m.exec(mise);
  if (!match) fail('mise.toml must pin go = "<version>"');
  return match[1];
}

function checkToolchain() {
  const want = `go${pinnedGoVersion()}`;
  const have = go(["env", "GOVERSION"]).trim();
  if (have !== want) {
    fail(`Go toolchain is ${have}; mise.toml pins ${want}. Run through mise (mise exec -- pnpm run build:mcp).`);
  }
  return have;
}

function buildTarget(target, outDir) {
  const out = path.join(outDir, target.out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  go(
    ["build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w -buildid=", "-o", out, PACKAGE],
    { GOOS: target.goos, GOARCH: target.goarch },
  );
  return out;
}

// Modules linked into a binary, from its embedded build info.
function linkedModules(binary) {
  const modules = new Map();
  for (const line of go(["version", "-m", binary]).split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields[0] === "dep") modules.set(`${fields[1]}@${fields[2]}`, { path: fields[1], version: fields[2] });
    if (fields[0] === "=>") fail(`Replaced module in build info (${line.trim()}); notices need a published module`);
  }
  return modules;
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt))?$/i;

function moduleLicenses(mod) {
  const info = JSON.parse(go(["mod", "download", "-json", `${mod.path}@${mod.version}`]));
  const files = fs
    .readdirSync(info.Dir)
    .filter((name) => LICENSE_FILE.test(name))
    .sort();
  if (files.length === 0) fail(`No license file found for ${mod.path}@${mod.version} in ${info.Dir}`);
  return files.map((name) => ({ name, text: fs.readFileSync(path.join(info.Dir, name), "utf8") }));
}

function section(title, licenses) {
  const rule = "=".repeat(78);
  const parts = [rule, title, rule, ""];
  for (const { name, text } of licenses) {
    if (licenses.length > 1) parts.push(`--- ${name} ---`, "");
    parts.push(text.replace(/\s+$/, ""), "");
  }
  return parts.join("\n");
}

function writeNotices(outDir, goVersion, modules) {
  const goroot = go(["env", "GOROOT"]).trim();
  const sections = [
    "Third-party notices for stuffbucket-mcp",
    "",
    "The stuffbucket-mcp binaries are built with the Go toolchain and link the",
    "Go standard library and runtime and the modules listed below. Fuse.js",
    `scoring is ported into the server; its license ships as ${FUSE_LICENSE_NAME}.`,
    "",
    section(`The Go Programming Language (${goVersion})`, [
      { name: "LICENSE", text: fs.readFileSync(path.join(goroot, "LICENSE"), "utf8") },
    ]),
  ];
  const sorted = [...modules.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const mod of sorted) {
    sections.push(section(`${mod.path} ${mod.version}`, moduleLicenses(mod)));
  }
  fs.writeFileSync(path.join(outDir, NOTICES_NAME), sections.join("\n"));
}

function buildInto(outDir) {
  const goVersion = checkToolchain();
  const modules = new Map();
  for (const target of TARGETS) {
    const binary = buildTarget(target, outDir);
    for (const [key, mod] of linkedModules(binary)) modules.set(key, mod);
  }
  writeNotices(outDir, goVersion, modules);
  fs.copyFileSync(FUSE_LICENSE_SOURCE, path.join(outDir, FUSE_LICENSE_NAME));
}

const OUTPUTS = [...TARGETS.map((t) => t.out), NOTICES_NAME, FUSE_LICENSE_NAME];

function sameBytes(a, b) {
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

function main() {
  const check = process.argv.includes("--check");
  if (!check) {
    buildInto(RUNTIME_DIR);
    for (const rel of OUTPUTS) {
      const size = fs.statSync(path.join(RUNTIME_DIR, rel)).size;
      console.log(`Wrote ${path.relative(ROOT, path.join(RUNTIME_DIR, rel))} (${size} bytes)`);
    }
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "stuffbucket-mcp-check-"));
  try {
    buildInto(tmp);
    const stale = OUTPUTS.filter((rel) => !sameBytes(path.join(tmp, rel), path.join(RUNTIME_DIR, rel)));
    if (stale.length > 0) {
      console.error(`Stale or missing runtime output: ${stale.join(", ")}. Run: pnpm run build:mcp`);
      process.exitCode = 1;
      return;
    }
    console.log("Runtime binaries and notices are up to date");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main();
