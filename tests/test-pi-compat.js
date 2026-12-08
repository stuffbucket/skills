#!/usr/bin/env node

"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PACKAGE = require(path.join(ROOT, "package.json"));
const EVIDENCE = require(path.join(
  ROOT,
  "docs",
  "compat",
  "evidence",
  "pi",
  "2026-12-07",
  "environment.json",
));
const PROBE_EVIDENCE = require(path.join(
  ROOT,
  "docs",
  "compat",
  "evidence",
  "pi",
  "2026-12-07",
  "probe.json",
));
const LIVE_PROBE_EVIDENCE = require(path.join(
  ROOT,
  "docs",
  "compat",
  "evidence",
  "pi",
  "2026-12-07",
  "live-probe.json",
));
const LAUNCHER = path.join(ROOT, "scripts", "verify-pi-agent.js");
const { resolveLiveInference } = require(LAUNCHER);
const INTEGRATION_STATUS = readFileSync(
  path.join(ROOT, "docs", "integration-status.md"),
  "utf8",
);
const DOCKERFILE = readFileSync(
  path.join(ROOT, "tests", "compat", "pi-agent", "Dockerfile"),
  "utf8",
);

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (error) {
    console.log(`  ✗ ${name} — ${error.message}`);
    failed++;
  }
}

function readContract() {
  const result = spawnSync(process.execPath, [LAUNCHER, "--print-contract"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `launcher exited ${result.status}: ${result.stderr || result.stdout}`,
  );
  return JSON.parse(result.stdout);
}

console.log("Pi Compatibility Contract Tests");
console.log("===============================\n");

let contract;
test("launcher prints a JSON verification contract", () => {
  contract = readContract();
  assert.equal(contract.schemaVersion, 1);
});

test("contract pins Pi, Node, and the Node base image", () => {
  assert.equal(contract.pi.package, "@earendil-works/pi-coding-agent");
  assert.equal(contract.pi.version, "1.7.0");
  assert.deepEqual(contract.node, {
    version: "24.22.3",
    image: "node:24.22.3-bookworm-slim",
    imageDigest:
      "sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530",
  });
  assert.match(
    DOCKERFILE,
    /FROM node:\$\{NODE_VERSION\}-bookworm-slim@\$\{NODE_IMAGE_DIGEST\}/,
  );
  assert.match(
    DOCKERFILE,
    new RegExp(`ARG NODE_IMAGE_DIGEST=${contract.node.imageDigest}`),
  );
});

test("Pi installs with mise-provided pnpm through the host npmrc, never npm", () => {
  const misePnpm = /^\s*pnpm\s*=\s*"([^"]+)"/m.exec(
    readFileSync(path.join(ROOT, "mise.toml"), "utf8"),
  )[1];
  assert.deepEqual(contract.installer, {
    packageManager: `pnpm@${misePnpm}`,
    npmrcSecret: "npmrc",
  });
  assert.match(DOCKERFILE, /^FROM jdxcode\/mise:\$\{MISE_VERSION\}@\$\{MISE_IMAGE_DIGEST\} AS mise$/m);
  assert.match(DOCKERFILE, /ARG MISE_IMAGE_DIGEST=sha256:[0-9a-f]{64}/);
  assert.match(DOCKERFILE, /--mount=type=secret,id=npmrc,target=\/root\/\.npmrc,required=false/);
  assert.match(DOCKERFILE, /mise use --global "pnpm@\$\{PNPM_VERSION\}"/);
  assert.match(DOCKERFILE, /pnpm add --global "@earendil-works\/pi-coding-agent@\$\{PI_VERSION\}"/);
  assert.doesNotMatch(DOCKERFILE, /(^|[\s;&|])(npm|npx)\s/m);
});

test("contract isolates Pi and drives the real Docker invocation", () => {
  assert.deepEqual(contract.docker.pluginMount, {
    source: "plugins/stuffbucket",
    target: "/plugin",
    readOnly: true,
  });
  assert.equal(contract.docker.home, "/tmp/pi-home");
  assert.equal(contract.docker.hostCredentialMounts, false);

  const args = contract.docker.runArgs;
  assert.ok(Array.isArray(args));
  assert.deepEqual(args.slice(0, 7), [
    "run",
    "--rm",
    "--read-only",
    "--network",
    "none",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev",
  ]);
  const mounts = args.filter((arg) => arg.startsWith("type=bind,"));
  assert.equal(mounts.length, 1);
  assert.match(mounts[0], /dst=\/plugin,readonly$/);
  assert.ok(args.includes("HOME=/tmp/pi-home"));
  assert.ok(args.includes("XDG_CACHE_HOME=/tmp/pi-home/.cache"));

  const probeArg = args.find((arg) =>
    arg.startsWith("STUFFBUCKET_PI_CONTRACT="),
  );
  assert.ok(probeArg);
  assert.deepEqual(
    JSON.parse(probeArg.slice("STUFFBUCKET_PI_CONTRACT=".length)),
    {
      pi: contract.pi,
      node: contract.node,
      nativeSkill: contract.nativeSkill,
      mcp: contract.mcp,
    },
  );
});

test("live contract uses bridge networking without host credentials", () => {
  assert.deepEqual(contract.live.inference, {
    baseUrlEnv: "STUFFBUCKET_PI_LIVE_BASE_URL",
    defaultBaseUrl: "http://host.docker.internal:4141/v1",
    baseUrlsByApi: {
      "openai-responses": "http://host.docker.internal:4141/v1",
      "anthropic-messages": "http://host.docker.internal:4141",
    },
    provider: "stuffbucket-host",
    apiEnv: "STUFFBUCKET_PI_LIVE_API",
    api: "openai-responses",
    modelEnv: "STUFFBUCKET_PI_LIVE_MODEL",
    defaultModel: "gpt-5.6-sol-fast",
  });
  assert.deepEqual(contract.live.expected, {
    tool: "mcp__stuffbucket__get_skill",
    skill: "noodle-testing",
    namespace: "general",
    response: "STUFFBUCKET_PI_LIVE_OK",
  });

  const args = contract.live.docker.runArgs;
  assert.ok(Array.isArray(args));
  assert.deepEqual(args.slice(0, 7), [
    "run",
    "--rm",
    "--read-only",
    "--network",
    "bridge",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev",
  ]);
  assert.ok(!args.includes("none"));
  assert.ok(args.includes("node"));
  assert.ok(args.includes("/opt/stuffbucket-pi/live-probe.mjs"));
  const mounts = args.filter((arg) => arg.startsWith("type=bind,"));
  assert.equal(mounts.length, 1);
  assert.match(mounts[0], /dst=\/plugin,readonly$/);
  assert.equal(contract.live.docker.hostCredentialMounts, false);

  const probeArg = args.find((arg) =>
    arg.startsWith("STUFFBUCKET_PI_LIVE_CONTRACT="),
  );
  assert.ok(probeArg);
  const liveProbe = JSON.parse(
    probeArg.slice("STUFFBUCKET_PI_LIVE_CONTRACT=".length),
  );
  assert.deepEqual(liveProbe.live.inference, {
    baseUrl: contract.live.inference.defaultBaseUrl,
    provider: contract.live.inference.provider,
    api: contract.live.inference.api,
    model: contract.live.inference.defaultModel,
  });
  assert.deepEqual(liveProbe.live.expected, contract.live.expected);
  assert.match(DOCKERFILE, /COPY live-probe\.mjs \/opt\/stuffbucket-pi\/live-probe\.mjs/);
});

test("live inference selects the base URL for each API shape", () => {
  assert.deepEqual(resolveLiveInference({}), {
    api: "openai-responses",
    baseUrl: "http://host.docker.internal:4141/v1",
    model: "gpt-5.6-sol-fast",
  });
  assert.deepEqual(
    resolveLiveInference({
      STUFFBUCKET_PI_LIVE_API: "anthropic-messages",
    }),
    {
      api: "anthropic-messages",
      baseUrl: "http://host.docker.internal:4141",
      model: "gpt-5.6-sol-fast",
    },
  );
  assert.deepEqual(
    resolveLiveInference({
      STUFFBUCKET_PI_LIVE_API: "anthropic-messages",
      STUFFBUCKET_PI_LIVE_BASE_URL: "http://inference.test/custom",
      STUFFBUCKET_PI_LIVE_MODEL: "custom-model",
    }),
    {
      api: "anthropic-messages",
      baseUrl: "http://inference.test/custom",
      model: "custom-model",
    },
  );
  assert.throws(
    () =>
      resolveLiveInference({
        STUFFBUCKET_PI_LIVE_API: "custom-api",
      }),
    /set STUFFBUCKET_PI_LIVE_BASE_URL/,
  );
});

test("contract verifies native skill discovery through Pi RPC", () => {
  assert.deepEqual(contract.nativeSkill.rpcRequest, { type: "get_commands" });
  assert.deepEqual(contract.nativeSkill.cliArgs, [
    "--mode",
    "rpc",
    "--offline",
    "--no-mcp",
    "--skill",
    "/plugin/catalog/noodle-testing/SKILL.md",
  ]);
  assert.equal(contract.nativeSkill.expectedCommand, "skill:noodle-testing");
  assert.equal(contract.nativeSkill.expectedSource, "skill");
});

test("contract configures Pi MCP with absolute paths and direct exposure", () => {
  assert.equal(contract.mcp.configPath, "/tmp/pi-home/.pi/agent/mcp.json");
  assert.equal(contract.mcp.serverName, "stuffbucket");
  assert.deepEqual(contract.mcp.server, {
    command: "/plugin/runtime/stuffbucket-mcp",
    args: ["/plugin"],
    exposure: "direct",
  });
  assert.equal(contract.mcp.defaultExposure, "codemode");
  assert.deepEqual(contract.mcp.unexpandedPluginRootServer, {
    command: "/plugin/runtime/stuffbucket-mcp",
    args: ["${PLUGIN_ROOT}"],
    exposure: "direct",
  });
  assert.deepEqual(contract.mcp.expectedTools, ["get_skill", "list_skills"]);
});

test("evidence distinguishes verified capabilities from unprobed packaging", () => {
  assert.deepEqual(EVIDENCE.capabilities, {
    nativeSkills: {
      status: "verified",
      mechanism: "explicit-SKILL.md",
    },
    builtInStdioMcp: {
      status: "verified",
      configuration: "manual-absolute-path",
      exposure: "direct",
      defaultExposure: "codemode",
    },
    pluginRootArgumentExpansion: {
      status: "verified-unexpanded",
    },
    liveModelMcpToolInvocation: {
      status: "failing",
      configuration: "host-bridge-openai-responses",
      model: "gpt-5.6-sol-fast",
      credentialMounts: false,
      reason: EVIDENCE.capabilities.liveModelMcpToolInvocation.reason,
    },
    agentPlugins1: {
      status: "not-probed",
      stuffbucketSupport: "not-shipped",
    },
    claudeCopilotMarketplaces: {
      status: "not-probed",
      stuffbucketSupport: "not-shipped",
    },
  });
  assert.equal(
    EVIDENCE.docker.baseImageIndexDigest,
    contract.node.imageDigest,
  );
  assert.deepEqual(PROBE_EVIDENCE.mcp, {
    server: "stuffbucket",
    state: "connected",
    exposure: "direct",
    defaultExposure: "codemode",
    pluginRootArgumentExpansion: "unexpanded",
    tools: ["get_skill", "list_skills"],
  });
  assert.deepEqual(LIVE_PROBE_EVIDENCE.inference, {
    baseUrl: contract.live.inference.defaultBaseUrl,
    provider: contract.live.inference.provider,
    api: contract.live.inference.api,
    model: contract.live.inference.defaultModel,
  });
  assert.match(EVIDENCE.capabilities.liveModelMcpToolInvocation.reason, /resource ""/);
  assert.equal(LIVE_PROBE_EVIDENCE.verdict, "fail");
  assert.equal(LIVE_PROBE_EVIDENCE.mcp.server, contract.mcp.serverName);
  assert.equal(LIVE_PROBE_EVIDENCE.mcp.tool, contract.live.expected.tool);
  assert.equal(LIVE_PROBE_EVIDENCE.mcp.arguments.name, contract.live.expected.skill);
  assert.equal(LIVE_PROBE_EVIDENCE.mcp.arguments.namespace, contract.live.expected.namespace);
  assert.equal(LIVE_PROBE_EVIDENCE.response, undefined);
  assert.equal(
    EVIDENCE.evidencePath,
    "docs/compat/evidence/pi/2026-12-07/README.md",
  );
});

test("public status documents Pi's verified and unprobed surfaces", () => {
  assert.match(INTEGRATION_STATUS, /### Pi coding agent compatibility/);
  assert.match(INTEGRATION_STATUS, /Native Agent Skills \| Verified/);
  assert.match(INTEGRATION_STATUS, /Built-in stdio MCP \| Verified/);
  assert.match(INTEGRATION_STATUS, /Live model → MCP tool invocation \| Failing/);
  assert.match(INTEGRATION_STATUS, /Agent Plugins 1\.0 \| Not probed/);
  assert.match(
    INTEGRATION_STATUS,
    /Claude\/Copilot marketplaces \| Not probed/,
  );
  assert.match(INTEGRATION_STATUS, /--skill/);
  assert.match(INTEGRATION_STATUS, /\$\{PLUGIN_ROOT\}/);
  assert.match(INTEGRATION_STATUS, /default MCP exposure is `codemode`/);
  assert.match(INTEGRATION_STATUS, /"exposure": "direct"/);
  assert.match(
    INTEGRATION_STATUS,
    /compat\/evidence\/pi\/2026-12-07\/README\.md/,
  );
});

test("manual Docker verification is not part of ordinary CI", () => {
  assert.equal(PACKAGE.scripts["verify:pi"], "node scripts/verify-pi-agent.js");
  assert.equal(
    PACKAGE.scripts["verify:pi:live"],
    "node scripts/verify-pi-agent.js --live",
  );
  assert.equal(
    PACKAGE.scripts["test:pi-contract"],
    "node tests/test-pi-compat.js",
  );
  assert.match(PACKAGE.scripts.test, /pnpm run test:pi-contract/);
  assert.doesNotMatch(PACKAGE.scripts.test, /verify:pi/);
  assert.doesNotMatch(PACKAGE.scripts.ci, /verify:pi/);
});

console.log(`\n${"=".repeat(31)}`);
console.log(`PASS: ${passed}  FAIL: ${failed}`);
process.exitCode = failed === 0 ? 0 : 1;
