#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const PLUGIN = path.join(ROOT, "plugins", "stuffbucket");
const HOOK_SCRIPT = path.join(PLUGIN, "hooks", "session-start.cjs");
const CLAUDE_HOOKS = path.join(PLUGIN, "hooks", "hooks.json");
const COPILOT_HOOKS = path.join(
  PLUGIN,
  "com.github.copilot",
  "hooks",
  "hooks.json",
);
const { ROUTING_POLICY } = require(path.join(
  PLUGIN,
  "router",
  "routing-policy",
));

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

function runHook() {
  const result = spawnSync(process.execPath, [HOOK_SCRIPT], {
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
  "Claude hook synchronously runs the bundled bootstrap",
  claudeSession?.hooks?.length === 1 &&
    claudeSession.hooks[0].type === "command" &&
    claudeSession.hooks[0].async === false &&
    claudeSession.hooks[0].command.includes(
      "${CLAUDE_PLUGIN_ROOT}/hooks/session-start.cjs",
    ),
);
test(
  "Copilot bootstrap does not depend on an unconsumed plugin hook",
  !fs.existsSync(COPILOT_HOOKS),
);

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
