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

const claudeHooks = readJson(CLAUDE_HOOKS);
const claudeSession = claudeHooks.hooks?.SessionStart?.[0];
test(
  "Claude hook runs at startup, clear, and compact",
  claudeSession?.matcher === "startup|clear|compact",
);
test(
  "Claude hook synchronously execs the runtime's session-start without a shell",
  claudeSession?.hooks?.length === 1 &&
    claudeSession.hooks[0].type === "command" &&
    claudeSession.hooks[0].async === false &&
    claudeSession.hooks[0].command === "${CLAUDE_PLUGIN_ROOT}/runtime/stuffbucket-mcp" &&
    JSON.stringify(claudeSession.hooks[0].args) === JSON.stringify(["session-start"]),
);

// Copilot CLI's cross-platform form: `bash` on macOS/Linux, `powershell` on Windows,
// with the plugin root passed through env as Copilot's own bundled plugins do.
const copilotSession = readJson(COPILOT_HOOKS).hooks?.sessionStart;
const copilotHook = copilotSession?.[0];
test("Copilot hooks file declares version 1", readJson(COPILOT_HOOKS).version === 1);
test(
  "Copilot sessionStart hook pairs bash and powershell commands",
  copilotSession?.length === 1 &&
    copilotHook.type === "command" &&
    !("command" in copilotHook) &&
    copilotHook.bash.includes("$STUFFBUCKET_PLUGIN_ROOT/runtime/stuffbucket-mcp\" session-start --host copilot") &&
    copilotHook.powershell.includes("'runtime/stuffbucket-mcp.ps1') session-start --host copilot") &&
    copilotHook.env?.STUFFBUCKET_PLUGIN_ROOT === "${PLUGIN_ROOT}",
);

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
