"use strict";

// Shared plumbing for the router golden corpus.
//
// Used by tests/golden/freeze.js (records expected.jsonl from the JS server)
// and tests/test-router-golden.js (replays cases.jsonl against any server
// command). Keeping the fixture materialization, the stdio driver and the
// list_skills encoding in one module guarantees that freezing and replaying
// see byte-identical inputs.

const { spawn } = require("child_process");
const { Buffer } = require("buffer");
const { setTimeout, clearTimeout } = require("timers");
const fs = require("fs");
const os = require("os");
const path = require("path");

const GOLDEN_DIR = __dirname;
const REPO_ROOT = path.resolve(GOLDEN_DIR, "..", "..");
const FIXTURE_DIR = path.join(GOLDEN_DIR, "root");
const CASES_PATH = path.join(GOLDEN_DIR, "cases.jsonl");
const EXPECTED_PATH = path.join(GOLDEN_DIR, "expected.jsonl");
const NAMESPACE_ENV = "STUFFBUCKET_NAMESPACES";
const ROOT_TOKEN = "<ROOT>";
const MAX_RESOURCE_BYTES = 1024 * 1024;

// The skill that carries the golden-only scripts and assets.
const RESOURCE_SKILL = "noodle-meditate";

function readJsonl(file) {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (err) {
        throw new Error(`${path.basename(file)}:${index + 1}: ${err.message}`, { cause: err });
      }
    });
}

function writeJsonl(file, records) {
  fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

// ---------------------------------------------------------------------------
// Fixture materialization
//
// The committed fixture (tests/golden/root) holds only regular files so it
// survives any checkout. Each run copies it to a fresh temp directory and
// applies the mutations below, which cover states git cannot or should not
// carry: symlinks, a >1 MiB resource, and broken skill entries. Scripts run
// with that copy as their working tree, so the repository is never written.
// ---------------------------------------------------------------------------

const MUTATIONS = [
  "catalog/noodle-meditate/assets/golden-too-large.bin: 1 MiB + 1 zero bytes",
  "catalog/noodle-meditate/assets/golden-crlf.txt: CRLF text (kept out of git so autocrlf cannot rewrite it)",
  "catalog/noodle-meditate/assets/golden-link.txt: symlink -> golden-utf8.txt",
  "catalog/noodle-meditate/references/golden-escape.md: symlink -> ../../../plugin.json",
  "catalog/noodle-meditate/templates: directory symlink -> assets",
  "catalog/react-composition: skill directory replaced by a symlink to a copy outside the root",
  "catalog/ghostty-config/SKILL.md: removed",
  "catalog/npm-trusted-publishing: directory removed",
];

function materializeFixture() {
  if (!fs.existsSync(path.join(FIXTURE_DIR, "router", "index.json"))) {
    throw new Error(`Golden fixture missing: ${FIXTURE_DIR} (run tests/golden/freeze.js)`);
  }
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "stuffbucket-golden-")));
  const root = path.join(tmp, "plugin");
  fs.cpSync(FIXTURE_DIR, root, { recursive: true });

  const skill = (name, ...rest) => path.join(root, "catalog", name, ...rest);
  fs.writeFileSync(
    skill(RESOURCE_SKILL, "assets", "golden-too-large.bin"),
    Buffer.alloc(MAX_RESOURCE_BYTES + 1),
  );
  fs.writeFileSync(skill(RESOURCE_SKILL, "assets", "golden-crlf.txt"), "line one\r\nline two\r\n");
  fs.symlinkSync("golden-utf8.txt", skill(RESOURCE_SKILL, "assets", "golden-link.txt"));
  fs.symlinkSync(
    path.join("..", "..", "..", "plugin.json"),
    skill(RESOURCE_SKILL, "references", "golden-escape.md"),
  );
  fs.symlinkSync("assets", skill(RESOURCE_SKILL, "templates"), "dir");

  const outside = path.join(tmp, "outside");
  fs.mkdirSync(outside);
  fs.renameSync(skill("react-composition"), path.join(outside, "react-composition"));
  fs.symlinkSync(path.join(outside, "react-composition"), skill("react-composition"), "dir");

  fs.rmSync(skill("ghostty-config", "SKILL.md"));
  fs.rmSync(skill("npm-trusted-publishing"), { recursive: true });

  return {
    root,
    cleanup() {
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}

// ---------------------------------------------------------------------------
// Server command
// ---------------------------------------------------------------------------

const NATIVE_SERVER = path.join("plugins", "stuffbucket", "runtime", "stuffbucket-mcp");

function serverCommandFromEnv() {
  const raw = process.env.STUFFBUCKET_MCP_CMD;
  if (raw !== undefined && raw.trim() !== "") {
    let cmd;
    try {
      cmd = JSON.parse(raw);
    } catch (err) {
      throw new Error(`STUFFBUCKET_MCP_CMD must be a JSON array of strings: ${err.message}`, {
        cause: err,
      });
    }
    if (!Array.isArray(cmd) || cmd.length === 0 || cmd.some((p) => typeof p !== "string")) {
      throw new Error("STUFFBUCKET_MCP_CMD must be a non-empty JSON array of strings");
    }
    return cmd;
  }
  return [process.platform === "win32" ? `${NATIVE_SERVER}.exe` : NATIVE_SERVER];
}

// ---------------------------------------------------------------------------
// Cases and grouping
// ---------------------------------------------------------------------------

function envKey(env) {
  const value = env && Object.prototype.hasOwnProperty.call(env, NAMESPACE_ENV)
    ? env[NAMESPACE_ENV]
    : undefined;
  return value === undefined ? "(unset)" : JSON.stringify(value);
}

function groupCases(cases) {
  const groups = new Map();
  for (const c of cases) {
    const key = envKey(c.env);
    if (!groups.has(key)) groups.set(key, { key, env: c.env || {}, cases: [] });
    groups.get(key).cases.push(c);
  }
  return [...groups.values()];
}

const DEFAULT_INITIALIZE_PARAMS = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "stuffbucket-golden", version: "1.0.0" },
};

// ---------------------------------------------------------------------------
// Stdio driver
//
// One server per env group. The client sends initialize, waits for its reply,
// sends notifications/initialized, then pipelines every case. stdin stays open
// until each request id has been answered (SDK-based servers may drop
// in-flight replies when stdin closes), then closes and waits for exit.
// A group made only of "$startup" cases sends nothing and records how the
// server exits.
// ---------------------------------------------------------------------------

function runGroup({ cmd, root, group, timeoutMs = 120000 }) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    const value = group.env[NAMESPACE_ENV];
    if (value === undefined) delete env[NAMESPACE_ENV];
    else env[NAMESPACE_ENV] = value;

    const startupOnly = group.cases.every((c) => c.method === "$startup");
    const outcome = {
      responses: new Map(), // case id -> JSON-RPC message
      exitCode: null,
      signal: null,
      stderr: "",
      timedOut: false,
      spawnError: null,
      noise: [],
    };

    let proc;
    try {
      proc = spawn(cmd[0], [...cmd.slice(1), root], {
        cwd: REPO_ROOT,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err) {
      outcome.spawnError = err.message;
      resolve(outcome);
      return;
    }

    const pending = new Map(); // rpc id -> case id
    const requests = [];
    let nextId = 1;
    const initCase = group.cases.find((c) => c.method === "initialize");
    const initId = nextId++;
    for (const c of group.cases) {
      if (c.method === "$startup" || c === initCase) continue;
      const id = nextId++;
      pending.set(id, c.id);
      const message = { jsonrpc: "2.0", id, method: c.method };
      if (c.params !== undefined) message.params = c.params;
      requests.push(message);
    }

    let finished = false;
    let stdinClosed = false;
    let initialized = false;
    let stdoutBuffer = "";
    const write = (message) => {
      if (!stdinClosed) proc.stdin.write(JSON.stringify(message) + "\n");
    };
    const closeStdin = () => {
      if (!stdinClosed) {
        stdinClosed = true;
        proc.stdin.end();
      }
    };
    const timer = setTimeout(() => {
      outcome.timedOut = true;
      closeStdin();
      proc.kill("SIGKILL");
    }, timeoutMs);

    proc.stdin.on("error", () => {});
    proc.stderr.on("data", (chunk) => {
      outcome.stderr += chunk.toString("utf8");
    });
    proc.on("error", (err) => {
      outcome.spawnError = err.message;
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      outcome.unanswered = [...pending.values()];
      resolve(outcome);
    });

    const maybeDone = () => {
      if (initialized && pending.size === 0) closeStdin();
    };

    const onMessage = (message) => {
      if (message === null || typeof message !== "object" || !("id" in message)) return;
      if ("method" in message) return; // server -> client request; not part of the corpus
      if (message.id === initId && !initialized) {
        initialized = true;
        if (initCase) outcome.responses.set(initCase.id, message);
        write({ jsonrpc: "2.0", method: "notifications/initialized" });
        for (const request of requests) write(request);
        maybeDone();
        return;
      }
      const caseId = pending.get(message.id);
      if (caseId === undefined) {
        outcome.noise.push(message);
        return;
      }
      pending.delete(message.id);
      outcome.responses.set(caseId, message);
      maybeDone();
    };

    proc.stdout.on("data", (chunk) => {
      stdoutBuffer += chunk.toString("utf8");
      let newline;
      while ((newline = stdoutBuffer.indexOf("\n")) !== -1) {
        const line = stdoutBuffer.slice(0, newline).trim();
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        if (!line) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          outcome.noise.push(line.slice(0, 200));
          continue;
        }
        onMessage(message);
      }
    });

    proc.on("close", (code, signal) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      outcome.exitCode = code;
      outcome.signal = signal;
      outcome.unanswered = [...pending.values()];
      resolve(outcome);
    });

    if (startupOnly) {
      // Leave stdin open: a server that fails startup must exit on its own.
      return;
    }
    write({
      jsonrpc: "2.0",
      id: initId,
      method: "initialize",
      params: initCase && initCase.params !== undefined ? initCase.params : DEFAULT_INITIALIZE_PARAMS,
    });
  });
}

// ---------------------------------------------------------------------------
// list_skills query encoding
//
// A query result is the JSON text of the matching index summaries. The
// expected file stores only the ranked skill IDs ("$listSkills"); the runner
// rebuilds the exact text from the frozen fixture index and compares text
// byte-for-byte. freeze.js asserts the round trip before writing.
// ---------------------------------------------------------------------------

function loadFixtureIndex() {
  return JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "router", "index.json"), "utf8"));
}

function summaryOf(skill) {
  return {
    id: skill.id || `${skill.namespace || "general"}/${skill.name}`,
    name: skill.name,
    namespace: skill.namespace || "general",
    description: skill.description,
    tags: skill.tags,
  };
}

function makeListCodec(index) {
  const byId = new Map(index.skills.map((s) => [summaryOf(s).id, s]));
  return {
    expand(ids) {
      return JSON.stringify(
        ids.map((id) => {
          const skill = byId.get(id);
          if (!skill) throw new Error(`$listSkills references unknown skill ${id}`);
          return summaryOf(skill);
        }),
        null,
        2,
      );
    },
    // Return the ID list when `text` is exactly an encodable list, else null.
    encode(text) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return null;
      }
      if (!Array.isArray(parsed) || parsed.some((s) => !s || typeof s.id !== "string")) return null;
      const ids = parsed.map((s) => s.id);
      try {
        return this.expand(ids) === text ? ids : null;
      } catch {
        return null;
      }
    },
  };
}

// "list.exact.012" -> "list.exact"; "resource.007" -> "resource".
function caseCategory(id) {
  return id.replace(/\.\d+$/, "");
}

function replaceAll(text, needle, replacement) {
  return needle ? text.split(needle).join(replacement) : text;
}

module.exports = {
  CASES_PATH,
  DEFAULT_INITIALIZE_PARAMS,
  EXPECTED_PATH,
  FIXTURE_DIR,
  GOLDEN_DIR,
  MAX_RESOURCE_BYTES,
  MUTATIONS,
  NAMESPACE_ENV,
  REPO_ROOT,
  RESOURCE_SKILL,
  ROOT_TOKEN,
  caseCategory,
  groupCases,
  loadFixtureIndex,
  makeListCodec,
  materializeFixture,
  readJsonl,
  replaceAll,
  runGroup,
  serverCommandFromEnv,
  writeJsonl,
};
