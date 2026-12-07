#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";

const HOME = "/tmp/pi-home";
const env = {
  ...process.env,
  HOME,
  XDG_CACHE_HOME: `${HOME}/.cache`,
};
const verification = JSON.parse(
  process.env.STUFFBUCKET_PI_LIVE_CONTRACT || "null",
);
assert.ok(verification, "STUFFBUCKET_PI_LIVE_CONTRACT is required");

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", env });
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    0,
    `${command} ${args.join(" ")} failed (${result.status}): ${result.stderr || result.stdout}`,
  );
  return result.stdout.trim();
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function parseEvents(stdout) {
  return stdout
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`Pi emitted non-JSON output: ${line}`, { cause: error });
      }
    });
}

const nodeVersion = run("node", ["--version"]);
const piVersion = run("pi", ["--version"]);
assert.equal(nodeVersion, `v${verification.node.version}`);
assert.equal(piVersion, verification.pi.version);

const endpoint = new URL(verification.live.inference.baseUrl);
assert.ok(
  endpoint.protocol === "http:" || endpoint.protocol === "https:",
  `unsupported inference protocol: ${endpoint.protocol}`,
);
assert.equal(endpoint.username, "", "inference URL must not contain credentials");
assert.equal(endpoint.password, "", "inference URL must not contain credentials");

const modelsUrl = new URL(
  "models",
  `${verification.live.inference.baseUrl.replace(/\/$/, "")}/`,
);
const modelsResponse = await globalThis.fetch(modelsUrl, {
  signal: globalThis.AbortSignal.timeout(10_000),
});
assert.equal(
  modelsResponse.ok,
  true,
  `inference model catalog returned ${modelsResponse.status}`,
);
const models = await modelsResponse.json();
assert.ok(Array.isArray(models.data), "inference model catalog has no data array");
assert.ok(
  models.data.some((model) => model.id === verification.live.inference.model),
  `model ${verification.live.inference.model} is not available`,
);

writeJson(`${HOME}/.pi/agent/models.json`, {
  $schema: "https://pi.dev/schemas/models.schema.json",
  providers: {
    [verification.live.inference.provider]: {
      baseUrl: verification.live.inference.baseUrl,
      api: verification.live.inference.api,
      apiKey: "local",
      models: [{ id: verification.live.inference.model }],
    },
  },
});
writeJson(verification.mcp.configPath, {
  $schema: "https://pi.dev/schemas/mcp.schema.json",
  mcpServers: {
    [verification.mcp.serverName]: verification.mcp.server,
  },
});

const prompt =
  `Use the get_skill tool to load the skill named ${verification.live.expected.skill} ` +
  `from the ${verification.live.expected.namespace} namespace. ` +
  `After the tool succeeds, respond with exactly ${verification.live.expected.response}.`;
const result = spawnSync(
  "pi",
  [
    "--mode",
    "json",
    "--print",
    "--no-session",
    "--no-builtin-tools",
    "--no-skills",
    "--no-context-files",
    "--tools",
    verification.live.expected.tool,
    "--provider",
    verification.live.inference.provider,
    "--model",
    verification.live.inference.model,
    prompt,
  ],
  {
    encoding: "utf8",
    env,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
  },
);
if (result.error) throw result.error;
assert.equal(
  result.status,
  0,
  `Pi live run exited ${result.status}: ${result.stderr || result.stdout.slice(-4000)}`,
);

const events = parseEvents(result.stdout);
const failedMessage = events.find(
  (event) =>
    event.type === "message_end" && event.message?.stopReason === "error",
);
assert.equal(
  failedMessage,
  undefined,
  failedMessage?.message?.errorMessage || "Pi reported a model error",
);

const toolStart = events.find(
  (event) =>
    event.type === "tool_execution_start" &&
    event.toolName === verification.live.expected.tool,
);
assert.ok(toolStart, `${verification.live.expected.tool} was not executed`);
const expectedQualifiedId =
  `${verification.live.expected.namespace}/${verification.live.expected.skill}`;
assert.ok(
  toolStart.args?.name === verification.live.expected.skill ||
    toolStart.args?.name === expectedQualifiedId,
  `get_skill requested unexpected skill ${JSON.stringify(toolStart.args?.name)}`,
);
assert.ok(
  toolStart.args?.namespace === undefined ||
    toolStart.args?.namespace === verification.live.expected.namespace,
  `get_skill requested unexpected namespace ${JSON.stringify(toolStart.args?.namespace)}`,
);
assert.deepEqual(
  Object.keys(toolStart.args).sort(),
  toolStart.args.namespace === undefined ? ["name"] : ["name", "namespace"],
);
const toolEnd = events.find(
  (event) =>
    event.type === "tool_execution_end" &&
    event.toolCallId === toolStart.toolCallId,
);
assert.ok(toolEnd, `${verification.live.expected.tool} did not complete`);
assert.notEqual(
  toolEnd.result?.isError,
  true,
  `${verification.live.expected.tool} returned an error`,
);
assert.equal(toolEnd.result?.details?.server, verification.mcp.serverName);
assert.equal(toolEnd.result?.details?.tool, "get_skill");

const finalMessage = events.findLast(
  (event) =>
    event.type === "message_end" &&
    event.message?.role === "assistant" &&
    event.message?.stopReason === "stop",
);
assert.ok(finalMessage, "Pi did not emit a final assistant response");
assert.equal(finalMessage.message.provider, verification.live.inference.provider);
assert.equal(finalMessage.message.api, verification.live.inference.api);
assert.equal(finalMessage.message.model, verification.live.inference.model);
const finalText = finalMessage.message.content
  .filter((block) => block.type === "text")
  .map((block) => block.text)
  .join("");
assert.equal(finalText, verification.live.expected.response);

process.stdout.write(
  `${JSON.stringify(
    {
      verdict: "pass",
      mode: "live",
      nodeVersion,
      piVersion,
      platform: `${process.platform}/${process.arch}`,
      inference: {
        baseUrl: verification.live.inference.baseUrl,
        provider: verification.live.inference.provider,
        api: verification.live.inference.api,
        model: verification.live.inference.model,
      },
      mcp: {
        server: verification.mcp.serverName,
        tool: toolStart.toolName,
        arguments: toolStart.args,
      },
      response: finalText,
    },
    null,
    2,
  )}\n`,
);
