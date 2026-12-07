#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";

const HOME = "/tmp/pi-home";
const env = {
  ...process.env,
  HOME,
  XDG_CACHE_HOME: `${HOME}/.cache`,
};
const verification = JSON.parse(
  process.env.STUFFBUCKET_PI_CONTRACT || "null",
);
assert.ok(verification, "STUFFBUCKET_PI_CONTRACT is required");

function spawnCommand(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", env });
  if (result.error) throw result.error;
  return result;
}

function run(command, args) {
  const result = spawnCommand(command, args);
  assert.equal(
    result.status,
    0,
    `${command} ${args.join(" ")} failed (${result.status}): ${result.stderr || result.stdout}`,
  );
  return result.stdout.trim();
}

function readRpcCommands() {
  return new Promise((resolve, reject) => {
    const child = spawn("pi", verification.nativeSkill.cliArgs, {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`timed out waiting for get_commands; stderr: ${stderr}`));
    }, 20_000);

    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      let newline;
      while ((newline = stdout.indexOf("\n")) !== -1) {
        const line = stdout.slice(0, newline).trim();
        stdout = stdout.slice(newline + 1);
        if (!line) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (
          message.type === "response" &&
          message.command === "get_commands"
        ) {
          clearTimeout(timer);
          child.kill("SIGTERM");
          resolve(message);
        }
      }
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      if (code !== 0 && code !== null) {
        clearTimeout(timer);
        reject(
          new Error(`Pi RPC exited ${code} before get_commands: ${stderr}`),
        );
      }
    });

    child.stdin.write(`${JSON.stringify(verification.nativeSkill.rpcRequest)}\n`);
  });
}

function writeMcpConfig(server) {
  writeFileSync(
    verification.mcp.configPath,
    `${JSON.stringify(
      {
        $schema: "https://pi.dev/schemas/mcp.schema.json",
        mcpServers: {
          [verification.mcp.serverName]: server,
        },
      },
      null,
      2,
    )}\n`,
  );
}

function readMcpStatus(server, expectedExitStatus) {
  writeMcpConfig(server);
  const result = spawnCommand("pi", ["mcp", "list", "--json"]);
  assert.equal(
    result.status,
    expectedExitStatus,
    `pi mcp list exited ${result.status}: ${result.stderr || result.stdout}`,
  );
  const status = JSON.parse(result.stdout);
  assert.deepEqual(status.errors, [], JSON.stringify(status));
  assert.ok(Array.isArray(status.servers), JSON.stringify(status));
  const matchingServers = status.servers.filter(
    (candidate) => candidate.name === verification.mcp.serverName,
  );
  assert.equal(matchingServers.length, 1, JSON.stringify(status));
  return matchingServers[0];
}

function sortedTools(server) {
  assert.ok(Array.isArray(server.tools), JSON.stringify(server));
  return [...server.tools].sort();
}

const nodeVersion = run("node", ["--version"]);
const piVersion = run("pi", ["--version"]);
assert.equal(nodeVersion, `v${verification.node.version}`);
assert.equal(piVersion, verification.pi.version);

const rpc = await readRpcCommands();
assert.equal(rpc.success, true, JSON.stringify(rpc));
const commands = rpc.data?.commands ?? [];
const skill = commands.find(
  (command) => command.name === verification.nativeSkill.expectedCommand,
);
assert.ok(skill, `skill command not found: ${JSON.stringify(commands)}`);
assert.equal(skill.source, verification.nativeSkill.expectedSource);
const expectedSkillPath = verification.nativeSkill.cliArgs.at(-1);
assert.equal(path.resolve(skill.sourceInfo?.path), expectedSkillPath);

mkdirSync(path.dirname(verification.mcp.configPath), { recursive: true });

const defaultExposureServer = { ...verification.mcp.server };
delete defaultExposureServer.exposure;
const defaultStatus = readMcpStatus(defaultExposureServer, 0);
assert.equal(defaultStatus.state, "connected", JSON.stringify(defaultStatus));
assert.equal(
  defaultStatus.exposure,
  verification.mcp.defaultExposure,
  JSON.stringify(defaultStatus),
);

const pluginRootStatus = readMcpStatus(
  verification.mcp.unexpandedPluginRootServer,
  1,
);
assert.equal(pluginRootStatus.state, "failed", JSON.stringify(pluginRootStatus));
assert.equal(pluginRootStatus.exposure, "direct", JSON.stringify(pluginRootStatus));
assert.deepEqual(pluginRootStatus.tools, [], JSON.stringify(pluginRootStatus));
assert.match(
  pluginRootStatus.transport,
  /\$\{PLUGIN_ROOT\}/,
  JSON.stringify(pluginRootStatus),
);
assert.match(
  pluginRootStatus.error,
  /\$\{PLUGIN_ROOT\}/,
  JSON.stringify(pluginRootStatus),
);

const mcpServer = readMcpStatus(verification.mcp.server, 0);
assert.equal(mcpServer.state, "connected", JSON.stringify(mcpServer));
assert.equal(
  mcpServer.exposure,
  verification.mcp.server.exposure,
  JSON.stringify(mcpServer),
);
const toolNames = sortedTools(mcpServer);
assert.deepEqual(
  toolNames,
  [...verification.mcp.expectedTools].sort(),
  JSON.stringify(mcpServer),
);

process.stdout.write(
  `${JSON.stringify(
    {
      verdict: "pass",
      nodeVersion,
      piVersion,
      platform: `${process.platform}/${process.arch}`,
      nativeSkill: {
        command: skill.name,
        source: skill.source,
        path: skill.sourceInfo.path,
      },
      mcp: {
        server: verification.mcp.serverName,
        state: mcpServer.state,
        exposure: mcpServer.exposure,
        defaultExposure: defaultStatus.exposure,
        pluginRootArgumentExpansion: "unexpanded",
        tools: toolNames,
      },
    },
    null,
    2,
  )}\n`,
);
