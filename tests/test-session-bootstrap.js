#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const PLUGIN = path.join(ROOT, "plugins", "stuffbucket");
const LAUNCHER = path.join(PLUGIN, "runtime", process.platform === "win32" ? "stuffbucket-mcp.exe" : "stuffbucket-mcp");
const CLAUDE_HOOKS = path.join(PLUGIN, "hooks", "hooks.json");
const COPILOT_HOOKS = path.join(
  PLUGIN,
  "com.github.copilot",
  "hooks",
  "hooks.json",
);
const ROUTING_POLICY = fs
  .readFileSync(path.join(ROOT, "server", "internal", "policy", "routing-policy.txt"), "utf8")
  .trim();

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

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function runHook(...args) {
  const result = spawnSync(LAUNCHER, ["session-start", ...args], {
    encoding: "utf8",
  });
  let output;
  try {
    output = JSON.parse(result.stdout);
  } catch {
    output = null;
  }
  return { ...result, output };
}

console.log("Session Bootstrap Tests");
console.log("=======================\n");

// Each host event maps onto one runtime hook event. Copilot's prompt event is
// userPromptTransformed because Copilot CLI drops userPromptSubmitted output.
const EVENTS = [
  { claude: "SessionStart", copilot: "sessionStart", runtime: "session-start", matcher: "startup|resume|clear|compact", hostPid: true },
  { claude: "UserPromptSubmit", copilot: "userPromptTransformed", runtime: "prompt" },
  {
    claude: "PreToolUse",
    copilot: "preToolUse",
    runtime: "pre-tool",
    matcher: "Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit|mcp__.*stuffbucket.*get_skill",
  },
  { claude: "SubagentStart", copilot: "subagentStart", runtime: "subagent-start" },
  // Both hosts give /clear a new session id in the same process; the session end hands the mode to the
  // next session start. Copilot runs hooks through a shell, so its commands pass the host pid explicitly.
  { claude: "SessionEnd", copilot: "sessionEnd", runtime: "session-end", matcher: "clear", hostPid: true },
];

const claudeHooks = readJson(CLAUDE_HOOKS);
test(
  "Claude hooks declare exactly the runtime's events",
  JSON.stringify(Object.keys(claudeHooks.hooks).sort()) === JSON.stringify(EVENTS.map((e) => e.claude).sort()),
);
for (const event of EVENTS) {
  const entry = claudeHooks.hooks?.[event.claude]?.[0];
  test(`Claude ${event.claude} matcher`, entry?.matcher === event.matcher, entry?.matcher);
  test(
    `Claude ${event.claude} synchronously execs the runtime's ${event.runtime} hook without a shell`,
    claudeHooks.hooks[event.claude].length === 1 &&
      entry?.hooks?.length === 1 &&
      entry.hooks[0].type === "command" &&
      entry.hooks[0].async === false &&
      entry.hooks[0].command === "${CLAUDE_PLUGIN_ROOT}/runtime/stuffbucket-mcp" &&
      JSON.stringify(entry.hooks[0].args) === JSON.stringify(["hook", event.runtime, "--root", "${CLAUDE_PLUGIN_ROOT}"]),
    JSON.stringify(entry),
  );
}

// Copilot CLI's cross-platform form: `bash` on macOS/Linux, `powershell` on Windows,
// with the plugin root passed through env as Copilot's own bundled plugins do.
const copilotHooks = readJson(COPILOT_HOOKS);
test("Copilot hooks file declares version 1", copilotHooks.version === 1);
test(
  "Copilot hooks declare exactly the runtime's events",
  JSON.stringify(Object.keys(copilotHooks.hooks).sort()) ===
    JSON.stringify(EVENTS.filter((e) => e.copilot).map((e) => e.copilot).sort()),
);
for (const event of EVENTS.filter((e) => e.copilot)) {
  const hooks = copilotHooks.hooks?.[event.copilot];
  const hook = hooks?.[0];
  test(
    `Copilot ${event.copilot} pairs bash and powershell commands for the ${event.runtime} hook`,
    hooks?.length === 1 &&
      hook.type === "command" &&
      !("command" in hook) &&
      hook.bash ===
        `"$STUFFBUCKET_PLUGIN_ROOT/runtime/stuffbucket-mcp" hook ${event.runtime} --host copilot --root "$STUFFBUCKET_PLUGIN_ROOT"` +
          (event.hostPid ? ' --host-pid "$PPID"' : "") &&
      hook.powershell.includes(
        `'runtime/stuffbucket-mcp.ps1') hook ${event.runtime} --host copilot --root $env:STUFFBUCKET_PLUGIN_ROOT` +
          (event.hostPid ? ' --host-pid ((Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId)' : "") +
          "; exit $LASTEXITCODE",
      ) &&
      hook.env?.STUFFBUCKET_PLUGIN_ROOT === "${PLUGIN_ROOT}" &&
      hook.timeoutSec === 10,
    JSON.stringify(hook),
  );
}

const copilot = runHook("--host", "copilot");
test("Copilot bootstrap exits successfully", copilot.status === 0, copilot.stderr);
test(
  "Copilot bootstrap emits top-level additionalContext with the routing policy",
  typeof copilot.output?.additionalContext === "string" &&
    copilot.output.additionalContext.includes(ROUTING_POLICY) &&
    !("hookSpecificOutput" in copilot.output),
  copilot.stdout,
);
test("unknown --host is rejected", runHook("--host", "bogus").status !== 0);

const claude = runHook();
const claudeContext =
  claude.output?.hookSpecificOutput?.additionalContext || "";
test("Claude bootstrap exits successfully", claude.status === 0, claude.stderr);
test(
  "Claude bootstrap emits SessionStart additionalContext",
  claude.output?.hookSpecificOutput?.hookEventName === "SessionStart" &&
    claudeContext.length > 0,
  claude.stdout,
);
test(
  "bootstrap injects the shared MCP routing policy",
  claudeContext.includes(ROUTING_POLICY) &&
    claudeContext.includes("call `get_skill` directly") &&
    claudeContext.includes("call `list_skills`") &&
    claudeContext.includes("select the best match") &&
    claudeContext.includes("MCP-managed rather than native skills"),
);
test(
  "bootstrap defines the explicit use stuffbucket trigger",
  claudeContext.includes(
    "If the user includes the phrase `use stuffbucket`, always consult the catalog before answering.",
  ),
);

test(
  "bootstrap does not inject a native skill manifest",
  !claudeContext.includes("name: skill-router") &&
    !claudeContext.includes("Mandatory Routing Rule") &&
    !claudeContext.includes("Do Not Rationalize Past Discovery"),
);

console.log(`\n${"=".repeat(23)}`);
console.log(`PASS: ${passed}  FAIL: ${failed}`);
console.log(failed === 0 ? "ALL TESTS PASSED" : "SESSION BOOTSTRAP TESTS FAILED");

process.exit(failed === 0 ? 0 : 1);
