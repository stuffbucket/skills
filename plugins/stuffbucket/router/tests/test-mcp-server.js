#!/usr/bin/env node

// Smoke test for the skill-router MCP server.
// Spawns the server as a child process, sends JSON-RPC requests,
// and validates responses.
//
// Usage: node test-mcp-server.js
// Exit code: 0 = all tests pass, 1 = failures
//
// STUFFBUCKET_MCP_CMD (optional) is a JSON array naming the server command,
// e.g. '["plugins/stuffbucket/runtime/stuffbucket-mcp"]'; the catalog root is
// appended as the last argument and the command runs from the repository
// root. Unset, the committed plugin launcher runs.

const { spawn, spawnSync } = require("child_process");
const { Buffer } = require("buffer");
const os = require("os");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { setTimeout, clearTimeout } = require("timers");

const ROOT = path.join(__dirname, "..", "..", "..", "..");
const LAUNCHER = path.join(
  ROOT,
  "plugins",
  "stuffbucket",
  "runtime",
  process.platform === "win32" ? "stuffbucket-mcp.exe" : "stuffbucket-mcp",
);

const EXPECTED_VERSION = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, "plugins", "stuffbucket", ".claude-plugin", "plugin.json"),
    "utf8",
  ),
).version;
const NAMESPACE_CONFIG_ENV = "STUFFBUCKET_NAMESPACES";
const ROUTING_POLICY = fs
  .readFileSync(path.join(ROOT, "server", "internal", "policy", "routing-policy.txt"), "utf8")
  .trim();

function serverCommand() {
  const raw = process.env.STUFFBUCKET_MCP_CMD;
  if (raw === undefined || raw.trim() === "") return [LAUNCHER];
  const cmd = JSON.parse(raw);
  if (!Array.isArray(cmd) || cmd.length === 0 || cmd.some((part) => typeof part !== "string")) {
    throw new Error("STUFFBUCKET_MCP_CMD must be a non-empty JSON array of strings");
  }
  return cmd;
}

const SERVER_CMD = serverCommand();

function spawnServer(args, options) {
  return spawn(SERVER_CMD[0], [...SERVER_CMD.slice(1), ...args], { cwd: ROOT, ...options });
}

function spawnServerSync(args, options) {
  return spawnSync(SERVER_CMD[0], [...SERVER_CMD.slice(1), ...args], { cwd: ROOT, ...options });
}

function serverEnv(namespaceConfiguration) {
  const env = { ...process.env };
  if (namespaceConfiguration === undefined) {
    delete env[NAMESPACE_CONFIG_ENV];
  } else {
    env[NAMESPACE_CONFIG_ENV] = namespaceConfiguration;
  }
  return env;
}

// Run a short-lived server: initialize (id 0), then `calls` as ids 1..n.
// stdin stays open until every call is answered, because SDK-based servers
// may drop in-flight replies once stdin closes. responses[i] answers calls[i].
function runConfiguredServer(namespaceConfiguration, calls, root = ROOT) {
  return new Promise((resolve) => {
    const proc = spawnServer([root], {
      stdio: ["pipe", "pipe", "pipe"],
      env: serverEnv(namespaceConfiguration),
    });
    const responses = [];
    let stdout = "";
    let stderr = "";
    let answered = 0;
    let settled = false;
    const finish = (status, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status, stdout, stderr, responses, error });
    };
    const timer = setTimeout(() => proc.kill("SIGKILL"), 30000);
    const send = (message) =>
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");

    proc.stdin.on("error", () => {});
    proc.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    readline.createInterface({ input: proc.stdout }).on("line", (line) => {
      stdout += `${line}\n`;
      let message;
      try {
        message = JSON.parse(line);
      } catch (_) {
        return;
      }
      if (message.id === 0) {
        send({ method: "notifications/initialized" });
        calls.forEach((call, index) => send({ id: index + 1, ...call }));
      } else if (
        Number.isInteger(message.id) &&
        message.id >= 1 &&
        message.id <= calls.length &&
        !("method" in message)
      ) {
        responses[message.id - 1] = message;
        answered++;
      } else {
        return;
      }
      if (answered === calls.length) proc.stdin.end();
    });
    proc.on("error", (err) => finish(null, err));
    proc.on("close", (code) => finish(code));

    send({
      id: 0,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      },
    });
  });
}

function createResourceFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "stuffbucket-resource-test-"));
  const routerDir = path.join(root, "router");
  const skillDir = path.join(root, "catalog", "resource-fixture");
  const assetsDir = path.join(skillDir, "assets");
  const referencesDir = path.join(skillDir, "references");
  fs.mkdirSync(routerDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(referencesDir, { recursive: true });

  const skill = {
    name: "resource-fixture",
    namespace: "general",
    id: "general/resource-fixture",
    description: "Fixture skill for MCP resource response tests.",
    path: "plugins/stuffbucket/catalog/resource-fixture",
    tags: ["fixture"],
    "allowed-tools": [],
    lines: 4,
  };
  fs.writeFileSync(
    path.join(routerDir, "index.json"),
    JSON.stringify({
      generated: "test",
      description: "Test index",
      count: 1,
      namespaces: [
        { id: "general", description: "General skills", count: 1 },
      ],
      skills: [skill],
    }),
  );
  fs.writeFileSync(
    path.join(root, "plugin.json"),
    JSON.stringify({ name: "resource-fixture", version: "0.0.0-test" }),
  );
  fs.writeFileSync(
    path.join(skillDir, "SKILL.md"),
    "---\nname: resource-fixture\ndescription: Test fixture.\n---\n",
  );
  fs.writeFileSync(
    path.join(referencesDir, "sample.txt"),
    "plain UTF-8 resource\n",
  );

  const binary = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  fs.writeFileSync(path.join(assetsDir, "pixel.png"), binary);
  fs.writeFileSync(
    path.join(assetsDir, "too-large.bin"),
    Buffer.alloc(1024 * 1024 + 1),
  );

  return { root, binary };
}

let requestId = 0;
let passed = 0;
let failed = 0;

function send(proc, method, params) {
  const id = ++requestId;
  const request = JSON.stringify({ jsonrpc: "2.0", id, method, params });
  proc.stdin.write(request + "\n");
  return id;
}

function test(name, actual, expected) {
  if (actual) {
    console.log(`  ✓ ${name}`);
    passed++;
  } else {
    console.log(`  ✗ ${name} — expected: ${expected}`);
    failed++;
  }
}

async function run() {
  console.log("MCP Server Smoke Tests");
  console.log("======================\n");

  const proc = spawnServer([ROOT], {
    stdio: ["pipe", "pipe", "pipe"],
    env: serverEnv(),
  });

  const rl = readline.createInterface({ input: proc.stdout });
  const responses = [];
  const waiters = [];

  rl.on("line", (line) => {
    try {
      const response = JSON.parse(line);
      if (waiters.length > 0) {
        // Deliver directly to the pending waiter
        const resolve = waiters.shift();
        resolve(response);
      } else {
        // Queue for the next waitForResponse call
        responses.push(response);
      }
    } catch (_) {
      // ignore JSON parse errors from partial chunks
    }
  });

  function waitForResponse() {
    return new Promise((resolve) => {
      // Check if we already have a response queued
      if (responses.length > 0) {
        resolve(responses.shift());
      } else {
        waiters.push(resolve);
      }
    });
  }

  // --- Test 1: initialize ---
  console.log("1. Initialize");
  send(proc, "initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "test", version: "1.0.0" },
  });
  const initResp = await waitForResponse();
  test("has result", !!initResp.result, "result object");
  test(
    "has serverInfo",
    initResp.result &&
      initResp.result.serverInfo &&
      initResp.result.serverInfo.name === "skill-router",
    "serverInfo.name = skill-router",
  );
  test(
    "reports the plugin.json version",
    !!EXPECTED_VERSION &&
      initResp.result &&
      initResp.result.serverInfo &&
      initResp.result.serverInfo.version === EXPECTED_VERSION,
    `serverInfo.version = ${EXPECTED_VERSION}`,
  );
  test(
    "has tools capability",
    initResp.result &&
      initResp.result.capabilities &&
      initResp.result.capabilities.tools !== undefined,
    "capabilities.tools",
  );
  test(
    "publishes the shared routing policy as MCP instructions",
    initResp.result?.instructions === ROUTING_POLICY &&
      initResp.result.instructions.includes("`use stuffbucket`") &&
      initResp.result.instructions.includes("call `get_skill` directly"),
    "initialize.result.instructions",
  );

  // Send initialized notification (no response expected)
  proc.stdin.write(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }) + "\n",
  );

  // --- Test 2: ping ---
  console.log("\n2. Ping");
  send(proc, "ping", {});
  const pingResp = await waitForResponse();
  test("responds to ping", !!pingResp.result, "result object");
  test("no error", !pingResp.error, "no error");

  // --- Test 3: tools/list ---
  console.log("\n3. Tools List");
  send(proc, "tools/list", {});
  const toolsResp = await waitForResponse();
  const tools = toolsResp.result && toolsResp.result.tools;
  test("returns tools array", Array.isArray(tools), "array");
  test("has 2 tools", tools && tools.length === 2, "2");
  test(
    "has list_skills",
    tools && tools.some((t) => t.name === "list_skills"),
    "list_skills tool",
  );
  test(
    "has get_skill",
    tools && tools.some((t) => t.name === "get_skill"),
    "get_skill tool",
  );
  test(
    "tools have inputSchema",
    tools &&
      tools.every((t) => t.inputSchema && t.inputSchema.type === "object"),
    "inputSchema.type = object",
  );
  const getTool = tools && tools.find((tool) => tool.name === "get_skill");
  test(
    "get_skill declares resource retrieval and explicit execution",
    getTool?.inputSchema?.properties?.resource?.type === "string" &&
      getTool?.inputSchema?.properties?.execute?.type === "boolean" &&
      getTool?.inputSchema?.properties?.scriptArgs?.type === "array",
    "resource, execute, and scriptArgs properties",
  );
  const listTool = tools && tools.find((tool) => tool.name === "list_skills");
  const namespaceEnum =
    listTool?.inputSchema?.properties?.namespaces?.items?.enum;
  test(
    "list_skills publishes namespace choices",
    Array.isArray(namespaceEnum) &&
      namespaceEnum.includes("tauri") &&
      namespaceEnum.includes("general"),
    "namespace enum containing tauri and general",
  );

  // --- Test 4: list_skills (no filter) ---
  // Empty query returns family-grouped markdown (not raw JSON).
  console.log("\n4. List Skills (all, grouped markdown)");
  send(proc, "tools/call", {
    name: "list_skills",
    arguments: {},
  });
  const listResp = await waitForResponse();
  const listContent = listResp.result && listResp.result.content;
  test("returns content", Array.isArray(listContent), "content array");
  const listText = listContent && listContent[0] && listContent[0].text;
  test("returns text content", typeof listText === "string" && listText.length > 0, "non-empty text");
  test(
    "contains family heading",
    listText && /^## /m.test(listText),
    "## heading present",
  );
  test(
    "contains skill bullets",
    listText && /- `[a-z-]+` — /.test(listText),
    "bullet rows with name and dash",
  );
  test(
    "does not include skill-router as a listed skill",
    listText && !/- `skill-router`/.test(listText),
    "skill-router excluded from index",
  );

  // --- Test 5: list_skills (with query) ---
  console.log("\n5. List Skills (filtered: 'file')");
  send(proc, "tools/call", {
    name: "list_skills",
    arguments: { query: "file" },
  });
  const filterResp = await waitForResponse();
  const filterText = filterResp.result.content[0].text;
  let filteredSkills;
  try {
    filteredSkills = JSON.parse(filterText);
  } catch (_) {
    filteredSkills = null;
  }
  test("returns results", Array.isArray(filteredSkills), "array");
  test(
    "file-management-skill is top result",
    filteredSkills &&
      filteredSkills.length > 0 &&
      filteredSkills[0].name === "file-management-skill",
    "file-management-skill first",
  );

  console.log("\n5a. List Skills (namespace filter: react)");
  send(proc, "tools/call", {
    name: "list_skills",
    arguments: { namespaces: ["react"] },
  });
  const reactResp = await waitForResponse();
  const reactText = reactResp.result.content[0].text;
  test(
    "react namespace includes React skills",
    /- `react(?:-|`)/.test(reactText),
    "React skill bullets",
  );
  test(
    "react namespace excludes Tauri skills",
    !/- `tauri(?:-|`)/.test(reactText),
    "no Tauri skill bullets",
  );

  console.log("\n5b. List Skills (query plus namespace union)");
  send(proc, "tools/call", {
    name: "list_skills",
    arguments: { query: "performance", namespaces: ["react", "design"] },
  });
  const scopedResp = await waitForResponse();
  const scopedSkills = JSON.parse(scopedResp.result.content[0].text);
  test(
    "query results stay inside selected namespaces",
    scopedSkills.length > 0 &&
      scopedSkills.every((skill) =>
        ["react", "design"].includes(skill.namespace),
      ),
    "only react or design results",
  );
  test(
    "query results include qualified IDs",
    scopedSkills.every(
      (skill) => skill.id === `${skill.namespace}/${skill.name}`,
    ),
    "namespace/name IDs",
  );

  console.log("\n5c. List Skills (unknown namespace)");
  send(proc, "tools/call", {
    name: "list_skills",
    arguments: { namespaces: ["unknown"] },
  });
  const unknownNamespaceResp = await waitForResponse();
  test(
    "unknown namespace returns isError",
    !!unknownNamespaceResp.result.isError,
    "isError = true",
  );
  test(
    "unknown namespace lists valid choices",
    /Valid namespaces:/.test(unknownNamespaceResp.result.content[0].text),
    "valid namespace list",
  );

  console.log("\n5d. List Skills (explicit-only routing)");
  send(proc, "tools/call", {
    name: "list_skills",
    arguments: {
      query: "Fix a failing unit test in a small JavaScript function",
    },
  });
  const explicitRoutingResp = await waitForResponse();
  const explicitRoutingSkills = JSON.parse(
    explicitRoutingResp.result.content[0].text,
  );
  test(
    "generic intent excludes explicit-only Poteto workflows",
    explicitRoutingSkills.every((skill) => !skill.name.startsWith("poteto-")),
    "no poteto-* results",
  );
  test(
    "full-sentence failing-test intent finds the public testing workflow",
    explicitRoutingSkills.some((skill) => skill.name === "testing-skill"),
    "testing-skill result",
  );

  send(proc, "tools/call", {
    name: "list_skills",
    arguments: { query: "Use Poteto mode to ship a change" },
  });
  const potetoOptInResp = await waitForResponse();
  const potetoOptInSkills = JSON.parse(
    potetoOptInResp.result.content[0].text,
  );
  test(
    "explicit Poteto opt-in discovers the Poteto root",
    potetoOptInSkills.some((skill) => skill.name === "poteto-mode"),
    "poteto-mode result",
  );

  send(proc, "tools/call", {
    name: "get_skill",
    arguments: { name: "poteto-bug-fix" },
  });
  const explicitGetResp = await waitForResponse();
  test(
    "explicit-only playbooks remain directly loadable",
    explicitGetResp.result.content[0].text.includes("name: poteto-bug-fix") &&
      !explicitGetResp.result.isError,
    "poteto-bug-fix body",
  );

  // --- Test 6: list_skills (stemming test) ---
  console.log("\n6. List Skills (stemming: 'refactoring')");
  send(proc, "tools/call", {
    name: "list_skills",
    arguments: { query: "refactoring" },
  });
  const stemResp = await waitForResponse();
  const stemText = stemResp.result.content[0].text;
  let stemSkills;
  try {
    stemSkills = JSON.parse(stemText);
  } catch (_) {
    stemSkills = null;
  }
  test(
    "returns results for stemmed query",
    Array.isArray(stemSkills) && stemSkills.length > 0,
    "non-empty array",
  );
  test(
    "code-analysis-skill in results",
    stemSkills && stemSkills.some((s) => s.name === "code-analysis-skill"),
    "code-analysis-skill found",
  );

  // --- Test 7: get_skill (exact and qualified names) ---
  console.log("\n7. Get Skill (exact: 'git-workflow-skill')");
  send(proc, "tools/call", {
    name: "get_skill",
    arguments: { name: "git-workflow-skill" },
  });
  const getResp = await waitForResponse();
  const getContent = getResp.result.content[0].text;
  test("returns content", getContent && getContent.length > 0, "non-empty");
  test(
    "contains frontmatter",
    getContent && getContent.includes("name: git-workflow-skill"),
    "name: git-workflow-skill",
  );
  test("no isError", !getResp.result.isError, "not an error");

  send(proc, "tools/call", {
    name: "get_skill",
    arguments: { name: "general/git-workflow-skill" },
  });
  const qualifiedResp = await waitForResponse();
  test(
    "qualified namespace/name resolves",
    qualifiedResp.result.content[0].text.includes("name: git-workflow-skill") &&
      !qualifiedResp.result.isError,
    "qualified skill body",
  );
  test(
    "exact qualified name is not reported as fuzzy resolution",
    !qualifiedResp.result.content[0].text.startsWith("Resolved "),
    "skill body without a resolution note",
  );

  send(proc, "tools/call", {
    name: "get_skill",
    arguments: { name: "noodle-ruminate" },
  });
  const familyRelatedResp = await waitForResponse();
  const familyRelatedText = familyRelatedResp.result.content[0].text;
  const relatedFooter = familyRelatedText.split("## Related skills")[1] || "";
  test(
    "related skills stay within a declared skill family",
    relatedFooter.includes("`noodle-") &&
      !relatedFooter.includes("azure-cli-setup"),
    "Noodle-only related skills",
  );

  send(proc, "tools/call", {
    name: "get_skill",
    arguments: { name: "git-workflow-skill", namespace: "react" },
  });
  const wrongNamespaceResp = await waitForResponse();
  test(
    "wrong namespace does not load the skill",
    !!wrongNamespaceResp.result.isError,
    "isError = true",
  );

  console.log("\n7a. Get Skill Resources");
  send(proc, "tools/call", {
    name: "get_skill",
    arguments: {
      name: "noodle-unslop",
      resource: "references/patterns.md",
    },
  });
  const resourceResp = await waitForResponse();
  test(
    "get_skill preserves text resource responses",
    resourceResp.result.content.length === 1 &&
      resourceResp.result.content[0].type === "text" &&
      resourceResp.result.content[0].text.includes("# Prose pattern catalog") &&
      !resourceResp.result.isError,
    "single text content block with reference content",
  );

  send(proc, "tools/call", {
    name: "get_skill",
    arguments: {
      name: "noodle-unslop",
      resource: "references/../SKILL.md",
    },
  });
  const traversalResp = await waitForResponse();
  test(
    "get_skill rejects resource traversal",
    traversalResp.result.isError === true &&
      /Invalid skill path/.test(traversalResp.result.content[0].text),
    "contained resource error",
  );

  const resourceFixture = createResourceFixture();
  try {
    const fixtureResponses = await runConfiguredServer(undefined, [
      {
        method: "tools/call",
        params: {
          name: "get_skill",
          arguments: {
            name: "resource-fixture",
            resource: "references/sample.txt",
          },
        },
      },
      {
        method: "tools/call",
        params: {
          name: "get_skill",
          arguments: {
            name: "resource-fixture",
            resource: "assets/pixel.png",
          },
        },
      },
      {
        method: "tools/call",
        params: {
          name: "get_skill",
          arguments: {
            name: "resource-fixture",
            resource: "assets/too-large.bin",
          },
        },
      },
    ], resourceFixture.root);
    test(
      "resource fixture server starts successfully",
      fixtureResponses.status === 0,
      fixtureResponses.stderr,
    );

    const fixtureTextResult = fixtureResponses.responses[0]?.result;
    test(
      "UTF-8 fixture remains a text content block",
      fixtureTextResult?.content?.length === 1 &&
        fixtureTextResult.content[0].type === "text" &&
        fixtureTextResult.content[0].text === "plain UTF-8 resource\n" &&
        !fixtureTextResult.isError,
      "unchanged text block",
    );

    const binaryResult = fixtureResponses.responses[1]?.result;
    const binaryBlock = binaryResult?.content?.[0];
    test(
      "binary asset uses an MCP blob resource block",
      binaryResult?.content?.length === 1 &&
        binaryBlock?.type === "resource" &&
        binaryBlock.resource?.uri ===
          "stuffbucket://skills/general/resource-fixture/assets/pixel.png" &&
        binaryBlock.resource?.mimeType === "image/png" &&
        Buffer.from(binaryBlock.resource?.blob || "", "base64").equals(
          resourceFixture.binary,
        ) &&
        !binaryResult.isError,
      "BlobResourceContents-compatible base64 image/png block",
    );

    const oversizedResult = fixtureResponses.responses[2]?.result;
    test(
      "binary resources retain the retrieval size limit",
      oversizedResult?.isError === true &&
        /maximum retrievable size is 1048576 bytes/.test(
          oversizedResult.content?.[0]?.text || "",
        ),
      "bounded binary response error",
    );
  } finally {
    fs.rmSync(resourceFixture.root, { recursive: true, force: true });
  }

  const executionDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "stuffbucket-script-test-"),
  );
  const snapshotInput = path.join(executionDir, "notes");
  const snapshotOutput = path.join(executionDir, "snapshot.md");
  fs.mkdirSync(snapshotInput);
  fs.writeFileSync(path.join(snapshotInput, "alpha.md"), "# Alpha\n");
  send(proc, "tools/call", {
    name: "get_skill",
    arguments: {
      name: "noodle-meditate",
      resource: "scripts/snapshot.sh",
      execute: true,
      scriptArgs: [snapshotInput, snapshotOutput],
    },
  });
  const executeResp = await waitForResponse();
  let execution;
  try {
    execution = JSON.parse(executeResp.result.content[0].text);
  } catch (_) {
    execution = null;
  }
  test(
    "get_skill explicitly executes a bundled script",
    execution?.exitCode === 0 &&
      execution?.script === "scripts/snapshot.sh" &&
      !executeResp.result.isError,
    "successful script execution result",
  );
  const snapshotText = fs.existsSync(snapshotOutput)
    ? fs.readFileSync(snapshotOutput, "utf8")
    : "";
  test(
    "executed helper produces its declared artifact",
    snapshotText.includes("=== alpha.md ===") &&
      snapshotText.includes("# Alpha"),
    "snapshot output",
  );
  fs.rmSync(executionDir, { recursive: true, force: true });

  send(proc, "tools/call", {
    name: "get_skill",
    arguments: {
      name: "noodle-unslop",
      resource: "references/patterns.md",
      execute: true,
    },
  });
  const nonScriptExecutionResp = await waitForResponse();
  test(
    "get_skill executes only scripts resources",
    nonScriptExecutionResp.result.isError === true &&
      /Only resources under scripts/.test(
        nonScriptExecutionResp.result.content[0].text,
      ),
    "scripts-only execution error",
  );

  // --- Test 8: get_skill (fuzzy — prefix match) ---
  console.log("\n8. Get Skill (fuzzy prefix: 'file-management')");
  send(proc, "tools/call", {
    name: "get_skill",
    arguments: { name: "file-management" },
  });
  const fuzzyResp = await waitForResponse();
  const fuzzyContent = fuzzyResp.result.content[0].text;
  test(
    "resolves to file-management-skill",
    fuzzyContent && fuzzyContent.includes("file-management-skill"),
    "file-management-skill in content",
  );
  test("no isError", !fuzzyResp.result.isError, "not an error");

  // --- Test 9: get_skill (not found) ---
  console.log("\n9. Get Skill (not found: 'xyzzy-nonexistent')");
  send(proc, "tools/call", {
    name: "get_skill",
    arguments: { name: "xyzzy-nonexistent" },
  });
  const notFoundResp = await waitForResponse();
  test("returns isError", !!notFoundResp.result.isError, "isError = true");
  test(
    "lists available skills",
    notFoundResp.result.content[0].text.includes("Available:") ||
      notFoundResp.result.content[0].text.includes("not found"),
    "shows available skills",
  );

  // --- Test 10: get_skill (missing name param) ---
  console.log("\n10. Get Skill (missing param)");
  send(proc, "tools/call", {
    name: "get_skill",
    arguments: {},
  });
  const missingResp = await waitForResponse();
  test("returns isError", !!missingResp.result.isError, "isError = true");

  // --- Test 11: unknown method ---
  console.log("\n11. Unknown Method");
  send(proc, "foo/bar", {});
  const unknownResp = await waitForResponse();
  test("returns error", !!unknownResp.error, "error object");
  test(
    "method not found code",
    unknownResp.error && unknownResp.error.code === -32601,
    "-32601",
  );

  // --- Test 12: update-skills is no longer a catalog skill or virtual skill ---
  console.log("\n12. Get Skill (update-skills is not a catalog skill)");
  send(proc, "tools/call", {
    name: "get_skill",
    arguments: { name: "update-skills" },
  });
  const updateResp = await waitForResponse();
  const updateText =
    (updateResp.result &&
      updateResp.result.content &&
      updateResp.result.content[0] &&
      updateResp.result.content[0].text) ||
    "";
  test("returns isError", !!updateResp.result.isError, "isError = true");
  test(
    "does not load any SKILL.md",
    !updateText.includes("name: update-skills"),
    "no skill body",
  );
  test(
    "ordinary not-found or suggestion result",
    /not found|No exact match/.test(updateText),
    "standard not-found text",
  );
  test(
    "not offered as a suggestion or search result",
    !updateText.includes("`update-skills`") &&
      !/Cannot load skill/.test(updateText),
    "no stale index entry",
  );

  // --- Test 13: list_skills carries no update banner ---
  console.log("\n13. List Skills (no update banner)");
  send(proc, "tools/call", { name: "list_skills", arguments: {} });
  const bannerResp = await waitForResponse();
  test(
    "no update banner",
    !/Update available/.test(bannerResp.result.content[0].text),
    "no banner",
  );

  // --- Test 14: the root argument is required ---
  console.log("\n14. Startup requires an explicit, recognizable root");
  const noArg = spawnServerSync([], {
    input: "",
    encoding: "utf8",
  });
  test("no root exits non-zero", noArg.status === 1, `status ${noArg.status}`);
  test(
    "no root explains why on stderr",
    /root/i.test(noArg.stderr),
    "stderr mentions root",
  );
  const badRoot = spawnServerSync([os.tmpdir()], {
    input: "",
    encoding: "utf8",
  });
  test(
    "unrecognized root exits non-zero",
    badRoot.status === 1,
    `status ${badRoot.status}`,
  );

  // --- Test 15: persistent namespace configuration ---
  console.log("\n15. Persistent namespace configuration");
  const reactOnly = await runConfiguredServer("react", [
    { method: "tools/list", params: {} },
    {
      method: "tools/call",
      params: { name: "list_skills", arguments: {} },
    },
    {
      method: "tools/call",
      params: {
        name: "get_skill",
        arguments: { name: "git-workflow-skill" },
      },
    },
    {
      method: "tools/call",
      params: {
        name: "get_skill",
        arguments: { name: "react/react" },
      },
    },
    {
      method: "tools/call",
      params: {
        name: "list_skills",
        arguments: { namespaces: ["tauri"] },
      },
    },
  ]);
  test(
    "selected namespace allowlist starts successfully",
    reactOnly.status === 0,
    reactOnly.stderr,
  );
  const reactTools = reactOnly.responses[0]?.result?.tools;
  const reactNamespaceEnum = reactTools
    ?.find((tool) => tool.name === "list_skills")
    ?.inputSchema?.properties?.namespaces?.items?.enum;
  test(
    "tool schema publishes only enabled namespaces",
    JSON.stringify(reactNamespaceEnum) === JSON.stringify(["react"]),
    "namespace enum [react]",
  );
  const reactList = reactOnly.responses[1]?.result?.content?.[0]?.text || "";
  test(
    "unscoped discovery is restricted to enabled namespaces",
    /- `react(?:-|`)/.test(reactList) && !/- `tauri(?:-|`)/.test(reactList),
    "React skills without Tauri skills",
  );
  const disabledGet = reactOnly.responses[2]?.result;
  test(
    "get_skill rejects a disabled namespace",
    disabledGet?.isError === true &&
      /disabled by STUFFBUCKET_NAMESPACES/.test(disabledGet.content[0].text),
    "disabled configuration error",
  );
  test(
    "get_skill loads a skill from an enabled namespace",
    reactOnly.responses[3]?.result?.content?.[0]?.text.includes("name: react") &&
      !reactOnly.responses[3]?.result?.isError,
    "React skill body",
  );
  const disabledList = reactOnly.responses[4]?.result;
  test(
    "explicit disabled namespace selection is rejected clearly",
    disabledList?.isError === true &&
      /disabled by STUFFBUCKET_NAMESPACES: tauri/.test(
        disabledList.content[0].text,
      ),
    "disabled namespace error",
  );

  const unknownConfiguration = await runConfiguredServer("not-a-namespace", []);
  test(
    "unknown configured namespace fails at startup",
    unknownConfiguration.status === 1 &&
      /STUFFBUCKET_NAMESPACES contains unknown namespace/.test(
        unknownConfiguration.stderr,
      ) &&
      /Valid namespaces:/.test(unknownConfiguration.stderr),
    unknownConfiguration.stderr,
  );

  const noneEnabled = await runConfiguredServer("none", [
    { method: "tools/list", params: {} },
    {
      method: "tools/call",
      params: { name: "list_skills", arguments: {} },
    },
    {
      method: "tools/call",
      params: { name: "get_skill", arguments: { name: "react" } },
    },
  ]);
  const noneTools = noneEnabled.responses[0]?.result?.tools;
  const noneListProperties = noneTools?.find(
    (tool) => tool.name === "list_skills",
  )?.inputSchema?.properties;
  const noneGetProperties = noneTools?.find(
    (tool) => tool.name === "get_skill",
  )?.inputSchema?.properties;
  test(
    "none removes namespace selectors from tool schemas",
    noneListProperties &&
      !("namespaces" in noneListProperties) &&
      noneGetProperties &&
      !("namespace" in noneGetProperties),
    "no namespace selector properties",
  );
  test(
    "none makes list_skills report an empty configured catalog",
    /No Stuffbucket namespaces are enabled/.test(
      noneEnabled.responses[1]?.result?.content?.[0]?.text || "",
    ),
    "no namespaces enabled message",
  );
  test(
    "none makes get_skill reject loads",
    noneEnabled.responses[2]?.result?.isError === true &&
      /No Stuffbucket namespaces are enabled/.test(
        noneEnabled.responses[2]?.result?.content?.[0]?.text || "",
      ),
    "no namespaces enabled error",
  );

  // --- Done ---
  proc.kill();

  console.log(`\n${"=".repeat(22)}`);
  console.log(`PASS: ${passed}  FAIL: ${failed}`);
  console.log(failed === 0 ? "ALL TESTS PASSED" : "SOME TESTS FAILED");
  console.log("");

  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error("Test runner error:", err);
  process.exitCode = 1;
});
