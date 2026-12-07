#!/usr/bin/env node

// Launches the plugin exactly as each host's shipped configuration says to, with
// the host's placeholders substituted and no shell unless the host uses one:
//
//   - Claude MCP      plugins/stuffbucket/.mcp.json
//   - Agent Plugins   plugins/stuffbucket/mcp.json (Copilot CLI)
//   - Claude hook     plugins/stuffbucket/hooks/hooks.json (exec form)
//   - Copilot hook    plugins/stuffbucket/com.github.copilot/hooks/hooks.json
//                     (`bash -c` on macOS/Linux; `pwsh -c` and Windows PowerShell on Windows)
//
// Runs under Node (libuv process spawning, as Copilot CLI uses) and Bun (as Claude Code uses).
// On Windows this proves the extensionless command resolves to runtime/stuffbucket-mcp.exe.
//
// Usage: node tests/test-launchers.js   |   bun tests/test-launchers.js

const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { setTimeout, clearTimeout } = require("timers");

const ROOT = path.join(__dirname, "..");
const PLUGIN = path.join(ROOT, "plugins", "stuffbucket");
const POLICY = fs.readFileSync(path.join(ROOT, "server", "internal", "policy", "routing-policy.txt"), "utf8").trim();
const IS_WINDOWS = process.platform === "win32";
const RUNTIME = typeof globalThis.Bun === "undefined" ? `node ${process.version}` : `bun ${globalThis.Bun.version}`;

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

function readJSON(rel) {
  return JSON.parse(fs.readFileSync(path.join(PLUGIN, rel), "utf8"));
}

function substitute(value, vars) {
  return Object.entries(vars).reduce((text, [key, replacement]) => text.split(`\${${key}}`).join(replacement), value);
}

// Sends initialize + tools/list and keeps stdin open until both answers arrive,
// because the server may drop replies to requests still in flight when stdin closes.
function mcpSession(command, args, options) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { ...options, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      resolve({ error: String(error), responses: [] });
      return;
    }
    const responses = [];
    let buffer = "";
    let stderr = "";
    let settled = false;
    const finish = (extra) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      resolve({ responses, stderr, ...extra });
    };
    const timer = setTimeout(() => finish({ error: "timed out" }), 15000);
    child.on("error", (error) => finish({ error: String(error) }));
    child.stderr.on("data", (data) => (stderr += data));
    child.stdout.on("data", (data) => {
      buffer += data;
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) responses.push(JSON.parse(line));
      }
      if (responses.length >= 2) finish({});
    });
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    send({
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "launcher-test", version: "0" } },
    });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/list" });
  });
}

function checkMcp(label, session) {
  const init = session.responses.find((r) => r.id === 1);
  const list = session.responses.find((r) => r.id === 2);
  const detail = session.error || session.stderr.trim().slice(0, 300);
  test(`${label}: initialize answers as skill-router`, init?.result?.serverInfo?.name === "skill-router", detail);
  const tools = (list?.result?.tools || []).map((tool) => tool.name).sort();
  test(`${label}: tools/list returns get_skill and list_skills`, tools.join(",") === "get_skill,list_skills", detail);
}

function runHook(label, command, args, options, extract) {
  const result = spawnSync(command, args, { ...options, encoding: "utf8", timeout: 15000 });
  let context;
  try {
    context = extract(JSON.parse(result.stdout));
  } catch {
    context = undefined;
  }
  const detail = result.error ? String(result.error) : `exit ${result.status}; stderr: ${String(result.stderr).trim().slice(0, 300)}`;
  test(`${label}: prints the routing policy as additional context`, typeof context === "string" && context.includes(POLICY), detail);
}

function hasCommand(command) {
  const probe = spawnSync(command, ["-NoProfile", "-NonInteractive", "-Command", "exit 0"], { encoding: "utf8" });
  return !probe.error && probe.status === 0;
}

async function main() {
  console.log(`launchers on ${process.platform}-${process.arch} under ${RUNTIME}`);

  const claudeVars = { CLAUDE_PLUGIN_ROOT: PLUGIN, "user_config.namespaces": "*" };
  const claude = readJSON(".mcp.json").mcpServers.stuffbucket;
  checkMcp(
    "Claude .mcp.json",
    await mcpSession(substitute(claude.command, claudeVars), claude.args.map((arg) => substitute(arg, claudeVars)), {
      env: { ...process.env, ...Object.fromEntries(Object.entries(claude.env).map(([k, v]) => [k, substitute(v, claudeVars)])) },
    }),
  );

  // Agent Plugins 1.0 §7.2.1: a `./` command resolves against the plugin root and is never placeholder-expanded;
  // with no `cwd`, the subprocess runs in the plugin root.
  const agentVars = { PLUGIN_ROOT: PLUGIN };
  const agent = readJSON("mcp.json").mcpServers.stuffbucket;
  test("Agent Plugins command is a ./ path without placeholders", agent.command.startsWith("./") && !agent.command.includes("${"));
  checkMcp(
    "Agent Plugins mcp.json",
    await mcpSession(path.resolve(PLUGIN, agent.command), agent.args.map((arg) => substitute(arg, agentVars)), {
      cwd: PLUGIN,
      env: { ...process.env, PLUGIN_ROOT: PLUGIN },
    }),
  );

  const claudeHook = readJSON("hooks/hooks.json").hooks.SessionStart[0].hooks[0];
  runHook(
    "Claude SessionStart hook (exec form)",
    substitute(claudeHook.command, claudeVars),
    claudeHook.args.map((arg) => substitute(arg, claudeVars)),
    {},
    (output) => output.hookSpecificOutput.hookEventName === "SessionStart" && output.hookSpecificOutput.additionalContext,
  );

  const copilotHook = readJSON("com.github.copilot/hooks/hooks.json").hooks.sessionStart[0];
  const hookEnv = {
    ...process.env,
    PLUGIN_ROOT: PLUGIN,
    COPILOT_PLUGIN_ROOT: PLUGIN,
    CLAUDE_PLUGIN_ROOT: PLUGIN,
    ...Object.fromEntries(Object.entries(copilotHook.env).map(([k, v]) => [k, substitute(v, agentVars)])),
  };
  const copilotContext = (output) => output.additionalContext;
  if (IS_WINDOWS) {
    const shells = ["pwsh", "powershell.exe"].filter(hasCommand);
    test("a PowerShell is available for the Copilot hook", shells.length > 0);
    for (const shell of shells) {
      runHook(`Copilot sessionStart hook (${shell})`, shell, ["-NoProfile", "-NonInteractive", "-Command", copilotHook.powershell], { env: hookEnv }, copilotContext);
    }
  } else {
    runHook("Copilot sessionStart hook (bash)", "bash", ["-c", copilotHook.bash], { env: hookEnv }, copilotContext);
  }

  console.log(`\nPASS: ${passed}  FAIL: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
