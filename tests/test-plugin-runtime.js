#!/usr/bin/env node

// Tests for the self-contained plugin runtime.
//
//   - the committed CommonJS bundle and its Fuse.js license notice exist
//   - the Claude and Agent Plugins 1.0 plugin manifests agree with each other
//   - the Claude and Agent Plugins 1.0 MCP manifests share one portable launch contract
//   - repository-local MCP configs are regular files launched through mise
//   - the skill catalog still contains every pre-migration skill
//   - staged Claude and Agent Plugins layouts with NO node_modules answer MCP over stdio
//
// Usage: node tests/test-plugin-runtime.js
// Exit code: 0 = all pass, 1 = failures

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { setTimeout, clearTimeout } = require("timers");

const ROOT = path.join(__dirname, "..");
const PLUGIN = path.join(ROOT, "plugins", "stuffbucket");
const BUNDLE = path.join(PLUGIN, "runtime", "stuffbucket-mcp.cjs");
const { ROUTING_POLICY } = require(path.join(PLUGIN, "router", "routing-policy"));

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

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function readJSON(file) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isRegularFile(file) {
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Replace a placeholder token everywhere in a JSON value.
function substitute(value, from, to) {
  return JSON.parse(JSON.stringify(value).split(from).join(to));
}

async function stdioSession(root) {
  const child = spawn(process.execPath, [path.join(root, "runtime", "stuffbucket-mcp.cjs"), root], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, NODE_PATH: "" },
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));

  const pending = new Map();
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      const waiter = pending.get(msg.id);
      if (waiter) {
        pending.delete(msg.id);
        waiter(msg);
      }
    }
  });
  const exited = new Promise((resolve) => child.on("exit", resolve));

  let nextId = 0;
  function request(method, params) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`timeout waiting for ${method}; stderr: ${stderr}`)),
        15000,
      );
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  return {
    request,
    stderr: () => stderr,
    async close() {
      child.stdin.end();
      setTimeout(() => child.kill(), 2000).unref();
      await exited;
    },
  };
}

async function main() {
  console.log("Plugin Runtime Tests");
  console.log("====================\n");

  // ── 1. Bundle and license ───────────────────────────────────────────────
  console.log("1. Committed runtime bundle");
  const bundle = readText(BUNDLE);
  test("runtime/stuffbucket-mcp.cjs exists", bundle !== null);
  test(
    "bundle retains the Fuse.js legal comment",
    bundle !== null && /Fuse\.js v\d/.test(bundle) && /Apache Software License 2\.0/.test(bundle) && /Copyright \(c\) \d{4} Kiro Risk/.test(bundle),
  );
  test(
    "bundle does not require fuse.js at run time",
    bundle !== null && !/require\(["']fuse\.js["']\)/.test(bundle),
  );

  const license = readText(path.join(PLUGIN, "runtime", "LICENSE.fusejs.txt"));
  const fuseLicense = readText(path.join(ROOT, "node_modules", "fuse.js", "LICENSE"));
  test("runtime/LICENSE.fusejs.txt exists", license !== null);
  test(
    "license file is the full Apache-2.0 text",
    license !== null &&
      /Apache License\s+Version 2\.0, January 2004/.test(license) &&
      /END OF TERMS AND CONDITIONS/.test(license) &&
      /APPENDIX: How to apply the Apache License/.test(license),
  );
  test(
    "license file matches the installed fuse.js LICENSE",
    license !== null && fuseLicense !== null && license === fuseLicense,
  );

  // ── 2. Plugin manifests ─────────────────────────────────────────────────
  console.log("\n2. Plugin manifests");
  const claudePlugin = readJSON(path.join(PLUGIN, ".claude-plugin", "plugin.json"));
  const agentPlugin = readJSON(path.join(PLUGIN, "plugin.json"));
  test("Claude plugin manifest identifies stuffbucket", claudePlugin && claudePlugin.name === "stuffbucket");
  test("Agent Plugins manifest identifies stuffbucket", agentPlugin && agentPlugin.name === "stuffbucket");
  test(
    "Agent Plugins manifest declares the 1.0.0 plugin schema",
    agentPlugin &&
      agentPlugin.$schema === "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
    `got: ${agentPlugin && agentPlugin.$schema}`,
  );
  for (const field of [
    "version",
    "description",
    "author",
    "license",
    "homepage",
    "repository",
    "keywords",
  ]) {
    test(
      `manifests agree on ${field}`,
      claudePlugin !== null &&
        agentPlugin !== null &&
        claudePlugin[field] !== undefined &&
        same(claudePlugin[field], agentPlugin[field]),
    );
  }

  // ── 3. Plugin MCP manifests ─────────────────────────────────────────────
  console.log("\n3. Plugin MCP manifests");
  const claudeMcp = readJSON(path.join(PLUGIN, ".mcp.json"));
  const agentMcp = readJSON(path.join(PLUGIN, "mcp.json"));
  test(
    "Agent Plugins mcp.json declares the 1.0.0 MCP schema",
    agentMcp && agentMcp.$schema === "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
    `got: ${agentMcp && agentMcp.$schema}`,
  );
  for (const [label, manifest] of [
    [".mcp.json", claudeMcp],
    ["mcp.json", agentMcp],
  ]) {
    const servers = manifest && manifest.mcpServers;
    test(
      `${label} defines exactly one server named stuffbucket`,
      servers && same(Object.keys(servers), ["stuffbucket"]),
    );
  }
  const claudeServer = claudeMcp && claudeMcp.mcpServers && claudeMcp.mcpServers.stuffbucket;
  const agentServer = agentMcp && agentMcp.mcpServers && agentMcp.mcpServers.stuffbucket;
  test(
    ".mcp.json launches node with ${CLAUDE_PLUGIN_ROOT}",
    claudeServer &&
      claudeServer.command === "node" &&
      Array.isArray(claudeServer.args) &&
      claudeServer.args.length > 0 &&
      claudeServer.args.every((a) => typeof a === "string") &&
      claudeServer.args.some((a) => a.includes("${CLAUDE_PLUGIN_ROOT}")),
  );
  test(
    ".mcp.json stays below the plugin root and runs the committed bundle",
    claudeServer &&
      Array.isArray(claudeServer.args) &&
      claudeServer.args[0] === "${CLAUDE_PLUGIN_ROOT}/runtime/stuffbucket-mcp.cjs" &&
      claudeServer.args.every((a) => !a.split("/").includes("..")),
    claudeServer && JSON.stringify(claudeServer.args),
  );
  test(
    "mcp.json launches node with ${PLUGIN_ROOT}",
    agentServer &&
      agentServer.command === "node" &&
      Array.isArray(agentServer.args) &&
      agentServer.args.some((a) => a.includes("${PLUGIN_ROOT}")) &&
      !JSON.stringify(agentServer).includes("CLAUDE_PLUGIN_ROOT"),
  );
  test(
    ".mcp.json maps Claude plugin configuration into the runtime environment",
    claudeServer?.env?.STUFFBUCKET_NAMESPACES ===
      "${user_config.namespaces}",
  );
  const { env: claudeOnlyEnvironment, ...portableClaudeServer } =
    claudeServer || {};
  test(
    "MCP launch contracts match apart from host-specific configuration",
    claudeMcp !== null &&
      agentMcp !== null &&
      claudeOnlyEnvironment !== undefined &&
      same(
        substitute(
          { stuffbucket: portableClaudeServer },
          "${CLAUDE_PLUGIN_ROOT}",
          "${PLUGIN_ROOT}",
        ),
        agentMcp.mcpServers,
      ),
  );

  // ── 4. Catalog preserved ────────────────────────────────────────────────
  console.log("\n4. Skill catalog");
  // tests/fixtures/skill-names.json is the sorted pre-migration catalog minus
  // the single intentional removal of `update-skills` (repository-owned update
  // logic was deleted in the runtime-hardening task). Any other difference is
  // an accidental skill addition or loss.
  const fixture = readJSON(path.join(__dirname, "fixtures", "skill-names.json"));
  const index = readJSON(path.join(PLUGIN, "router", "index.json"));
  const names = index ? index.skills.map((s) => s.name).sort() : [];
  test("fixture does not list the removed update-skills skill", fixture && !fixture.includes("update-skills"));
  test(
    "sorted index names equal tests/fixtures/skill-names.json",
    fixture !== null && same(names, fixture),
    `index has ${names.length}, fixture has ${fixture && fixture.length}`,
  );

  // ── 5. Repository-local MCP configs ─────────────────────────────────────
  console.log("\n5. Repository-local MCP configs");
  for (const [rel, key] of [
    [".mcp.json", "mcpServers"],
    [".vscode/mcp.json", "servers"],
  ]) {
    const file = path.join(ROOT, rel);
    test(`${rel} is a regular file, not a symlink`, isRegularFile(file));
    const cfg = readJSON(file);
    const servers = cfg && cfg[key];
    const server = servers && servers.stuffbucket;
    test(`${rel} defines exactly one server named stuffbucket`, servers && same(Object.keys(servers), ["stuffbucket"]));
    test(
      `${rel} launches the bundle through mise exec -- node`,
      server &&
        server.command === "mise" &&
        same((server.args || []).slice(0, 3), ["exec", "--", "node"]) &&
        server.args[3] === "plugins/stuffbucket/runtime/stuffbucket-mcp.cjs" &&
        server.args[4] === "." &&
        server.args.length === 5,
      server && JSON.stringify(server),
    );
    test(
      `${rel} does not use a registry command`,
      server && !/\b(npx|pnpm|npm|dlx)\b/.test(JSON.stringify(server)),
    );
  }

  // ── 6. Staged Claude plugin over stdio ──────────────────────────────────
  console.log("\n6. Staged Claude plugin without node_modules over stdio");
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "stuffbucket-plugin-"));
  const staged = path.join(stage, "stuffbucket");
  let session = null;
  try {
    if (!fs.existsSync(BUNDLE)) {
      test("staged runtime can start", false, "bundle is missing");
    } else {
      fs.cpSync(PLUGIN, staged, { recursive: true });
      fs.rmSync(path.join(staged, "plugin.json"));
      test(
        "staged Claude plugin has only its host manifest",
        !fs.existsSync(path.join(staged, "plugin.json")) &&
          fs.existsSync(path.join(staged, ".claude-plugin", "plugin.json")),
      );
      test("staged plugin has no node_modules", !fs.existsSync(path.join(staged, "node_modules")));
      test(
        "no node_modules is resolvable above the staged plugin",
        !fs.existsSync(path.join(stage, "node_modules")),
      );

      session = await stdioSession(staged);
      const init = await session.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "plugin-runtime-test", version: "0.0.0" },
      });
      test(
        "initialize reports the stuffbucket server",
        init.result && init.result.serverInfo && typeof init.result.serverInfo.name === "string",
        JSON.stringify(init),
      );
      test(
        "bundled runtime publishes the shared routing policy",
        init.result?.instructions === ROUTING_POLICY,
        JSON.stringify(init),
      );

      const tools = await session.request("tools/list", {});
      const toolNames = ((tools.result && tools.result.tools) || []).map((t) => t.name).sort();
      test(
        "tools/list exposes list_skills and get_skill only",
        same(toolNames, ["get_skill", "list_skills"]),
        JSON.stringify(toolNames),
      );

      const list = await session.request("tools/call", {
        name: "list_skills",
        arguments: { query: "tauri windows" },
      });
      const listText = list.result && list.result.content && list.result.content[0].text;
      test(
        "list_skills returns matching skills",
        typeof listText === "string" && listText.includes("tauri-windows") && !list.result.isError,
      );

      const get = await session.request("tools/call", {
        name: "get_skill",
        arguments: { name: "git-workflow-skill" },
      });
      const getText = get.result && get.result.content && get.result.content[0].text;
      test(
        "get_skill returns the full SKILL.md",
        typeof getText === "string" &&
          getText.startsWith("---") &&
          /^name: git-workflow-skill$/m.test(getText) &&
          !get.result.isError,
      );

      const resource = await session.request("tools/call", {
        name: "get_skill",
        arguments: {
          name: "noodle-unslop",
          resource: "references/patterns.md",
        },
      });
      const resourceText = resource.result?.content?.[0]?.text;
      test(
        "staged get_skill retrieves bundled references",
        typeof resourceText === "string" &&
          resourceText.includes("# Prose pattern catalog") &&
          !resource.result.isError,
      );

      const notes = path.join(stage, "notes");
      const snapshot = path.join(stage, "snapshot.md");
      fs.mkdirSync(notes);
      fs.writeFileSync(path.join(notes, "one.md"), "# One\n");
      const execution = await session.request("tools/call", {
        name: "get_skill",
        arguments: {
          name: "noodle-meditate",
          resource: "scripts/snapshot.sh",
          execute: true,
          scriptArgs: [notes, snapshot],
        },
      });
      let executionResult;
      try {
        executionResult = JSON.parse(execution.result?.content?.[0]?.text || "");
      } catch {
        executionResult = null;
      }
      test(
        "staged get_skill executes bundled scripts",
        executionResult?.exitCode === 0 &&
          fs.existsSync(snapshot) &&
          fs.readFileSync(snapshot, "utf8").includes("=== one.md ===") &&
          !execution.result.isError,
        JSON.stringify(execution.result),
      );
    }
  } catch (err) {
    test("staged stdio session completes", false, err.message);
  } finally {
    if (session) await session.close();
    fs.rmSync(stage, { recursive: true, force: true });
  }

  // ── 7. Staged Agent Plugins runtime over stdio ──────────────────────────
  console.log("\n7. Staged Agent Plugins layout without Claude metadata");
  const agentStage = fs.mkdtempSync(
    path.join(os.tmpdir(), "stuffbucket-agent-plugin-"),
  );
  const stagedAgent = path.join(agentStage, "stuffbucket");
  let agentSession = null;
  try {
    if (!fs.existsSync(BUNDLE)) {
      test("staged Agent Plugins runtime can start", false, "bundle is missing");
    } else {
      fs.cpSync(PLUGIN, stagedAgent, { recursive: true });
      fs.rmSync(path.join(stagedAgent, ".claude-plugin"), {
        recursive: true,
        force: true,
      });
      test(
        "staged Agent Plugins layout has only its host manifest",
        fs.existsSync(path.join(stagedAgent, "plugin.json")) &&
          !fs.existsSync(path.join(stagedAgent, ".claude-plugin")),
      );

      agentSession = await stdioSession(stagedAgent);
      const init = await agentSession.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "agent-plugin-runtime-test", version: "0.0.0" },
      });
      test(
        "Agent Plugins-only initialize reports the root manifest version",
        init.result &&
          init.result.serverInfo &&
          init.result.serverInfo.version === agentPlugin.version,
        JSON.stringify(init),
      );
      test(
        "Agent Plugins-only initialize publishes the shared routing policy",
        init.result?.instructions === ROUTING_POLICY,
        JSON.stringify(init),
      );

      const tools = await agentSession.request("tools/list", {});
      const toolNames = ((tools.result && tools.result.tools) || [])
        .map((tool) => tool.name)
        .sort();
      test(
        "Agent Plugins-only tools/list exposes the router tools",
        same(toolNames, ["get_skill", "list_skills"]),
        JSON.stringify(toolNames),
      );
    }
  } catch (err) {
    test("staged Agent Plugins stdio session completes", false, err.message);
  } finally {
    if (agentSession) await agentSession.close();
    fs.rmSync(agentStage, { recursive: true, force: true });
  }

  console.log(`\n====================`);
  console.log(`PASS: ${passed}  FAIL: ${failed}`);
  if (failed > 0) {
    console.log("PLUGIN RUNTIME TESTS FAILED");
    process.exit(1);
  }
  console.log("ALL PLUGIN RUNTIME TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
