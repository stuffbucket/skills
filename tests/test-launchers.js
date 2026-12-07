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

// Runs one hook launch and returns its parsed JSON output (or undefined) and a failure detail.
function launch(command, args, options, input) {
  const result = spawnSync(command, args, { ...options, input, encoding: "utf8", timeout: 15000 });
  let output;
  try {
    output = JSON.parse(result.stdout);
  } catch {
    output = undefined;
  }
  const detail = result.error ? String(result.error) : `exit ${result.status}; stderr: ${String(result.stderr).trim().slice(0, 300)}`;
  return { output, detail };
}

// Drives a session through the host's launch path: the policy at session start, then a mode
// switched on from a prompt (non-ASCII text checks stdin encoding), the playbook gate, the
// delegate contract, and switching off. `run(event, input)` launches one hook the way the host
// does; `fields` names the host's payload keys and output shapes.
function hookFlow(label, run, host) {
  const session = `launcher-${label.replace(/[^a-z0-9]+/gi, "-")}`;
  const payload = (extra) => JSON.stringify({ [host.sessionKey]: session, ...extra });

  const start = run("session-start", payload({}));
  test(`${label}: session start prints the routing policy`, String(host.context(start.output)).includes(POLICY), start.detail);

  const prompt = "Use poteto mode — café ☕";
  const on = run("prompt", payload(host.prompt(prompt)));
  const onText = String(host.promptContext(on.output));
  test(`${label}: a prompt turns Poteto mode on`, onText.includes("Poteto mode is now on") && onText.includes("# Poteto mode"), on.detail);
  if (host.echoesPrompt) {
    test(`${label}: the prompt survives stdin encoding`, onText.startsWith(`<ctx/>\n\n${prompt}\n\n`), JSON.stringify(onText.slice(0, 80)));
  }

  const gate = run("pre-tool", payload(host.tool("write")));
  test(`${label}: the first change without a playbook is refused`, host.denied(gate.output) === true, gate.detail);

  const sub = run("subagent-start", payload({}));
  test(`${label}: delegates receive the delegate contract`, String(host.context(sub.output)).includes("## Delegate contract"), sub.detail);

  // /clear: the host ends this session and starts a new one in the same process.
  run("session-end", payload({ reason: host.clearReason }));
  const cleared = `${session}-cleared`;
  const next = run("session-start", JSON.stringify({ [host.sessionKey]: cleared, source: host.clearSource }));
  test(`${label}: the mode survives /clear`, String(host.context(next.output)).includes("Poteto mode is on for this session"), next.detail);

  const off = run("prompt", JSON.stringify({ [host.sessionKey]: cleared, ...host.prompt("poteto mode off") }));
  test(`${label}: a prompt turns the mode off`, String(host.promptContext(off.output)).includes("now off"), off.detail);
}

const CLAUDE_SHAPE = {
  sessionKey: "session_id",
  prompt: (text) => ({ prompt: text }),
  tool: () => ({ tool_name: "Write", tool_input: { file_path: "x", content: "y" } }),
  context: (output) => output?.hookSpecificOutput?.additionalContext,
  promptContext: (output) => output?.hookSpecificOutput?.additionalContext,
  denied: (output) => output?.hookSpecificOutput?.permissionDecision === "deny",
  echoesPrompt: false,
  clearReason: "clear",
  clearSource: "clear",
};

const COPILOT_SHAPE = {
  sessionKey: "sessionId",
  prompt: (text) => ({ prompt: text, transformedPrompt: `<ctx/>\n\n${text}` }),
  tool: () => ({ toolName: "apply_patch", toolArgs: "*** Begin Patch\n*** Add File: x\n+y\n*** End Patch" }),
  context: (output) => output?.additionalContext,
  promptContext: (output) => output?.modifiedTransformedPrompt,
  denied: (output) => output?.permissionDecision === "deny",
  echoesPrompt: true,
  clearReason: "user_exit",
  clearSource: "new",
};

function hasCommand(command) {
  const probe = spawnSync(command, ["-NoProfile", "-NonInteractive", "-Command", "exit 0"], { encoding: "utf8" });
  return !probe.error && probe.status === 0;
}

async function main() {
  console.log(`launchers on ${process.platform}-${process.arch} under ${RUNTIME}`);

  const claudeVars = { CLAUDE_PLUGIN_ROOT: PLUGIN, "user_config.namespaces": "*" };
  const claude = readJSON(".mcp.json").mcpServers.skills;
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

  // Session state goes to a throwaway directory, never the user's cache.
  const stateDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "launcher-state-"));
  const stateEnv = { ...process.env, STUFFBUCKET_STATE_DIR: stateDir };

  const claudeHooks = readJSON("hooks/hooks.json").hooks;
  const claudeEvents = {
    "session-start": "SessionStart",
    prompt: "UserPromptSubmit",
    "pre-tool": "PreToolUse",
    "subagent-start": "SubagentStart",
    "session-end": "SessionEnd",
  };
  hookFlow(
    "Claude hooks (exec form)",
    (event, input) => {
      const hook = claudeHooks[claudeEvents[event]][0].hooks[0];
      return launch(substitute(hook.command, claudeVars), hook.args.map((arg) => substitute(arg, claudeVars)), { env: stateEnv }, input);
    },
    CLAUDE_SHAPE,
  );

  const copilotHooks = readJSON("com.github.copilot/hooks/hooks.json").hooks;
  const copilotEvents = {
    "session-start": "sessionStart",
    prompt: "userPromptTransformed",
    "pre-tool": "preToolUse",
    "subagent-start": "subagentStart",
    "session-end": "sessionEnd",
  };
  const hookEnv = (hook) => ({
    ...stateEnv,
    PLUGIN_ROOT: PLUGIN,
    COPILOT_PLUGIN_ROOT: PLUGIN,
    CLAUDE_PLUGIN_ROOT: PLUGIN,
    ...Object.fromEntries(Object.entries(hook.env).map(([k, v]) => [k, substitute(v, agentVars)])),
  });
  const copilotRun = (shell) => (event, input) => {
    const hook = copilotHooks[copilotEvents[event]][0];
    return shell === "bash"
      ? launch("bash", ["-c", hook.bash], { env: hookEnv(hook) }, input)
      : launch(shell, ["-NoProfile", "-NonInteractive", "-Command", hook.powershell], { env: hookEnv(hook) }, input);
  };
  if (IS_WINDOWS) {
    const shells = ["pwsh", "powershell.exe"].filter(hasCommand);
    test("a PowerShell is available for the Copilot hooks", shells.length > 0);
    for (const shell of shells) hookFlow(`Copilot hooks (${shell})`, copilotRun(shell), COPILOT_SHAPE);
  } else {
    hookFlow("Copilot hooks (bash)", copilotRun("bash"), COPILOT_SHAPE);
  }
  fs.rmSync(stateDir, { recursive: true, force: true });

  console.log(`\nPASS: ${passed}  FAIL: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
