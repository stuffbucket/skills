#!/usr/bin/env node

"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const PI_VERSION = "1.7.0";
const NODE_VERSION = "24.22.3";
const NODE_IMAGE_DIGEST =
  "sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530";
const PNPM_VERSION = /^\s*pnpm\s*=\s*"([^"]+)"/m.exec(
  fs.readFileSync(path.join(__dirname, "..", "mise.toml"), "utf8"),
)[1];
// The host's registry config: the image installs Pi through the same registry as the repository's pnpm.
const NPMRC = process.env.NPM_CONFIG_USERCONFIG || path.join(os.homedir(), ".npmrc");
const IMAGE = `stuffbucket-pi-verification:${PI_VERSION}-node-${NODE_VERSION}`;
const CONTEXT = path.join(ROOT, "tests", "compat", "pi-agent");
const PLUGIN = path.join(ROOT, "plugins", "stuffbucket");
const LIVE_HOST_ORIGIN = "http://host.docker.internal:4141";
const LIVE_DEFAULT_API = "openai-responses";
const LIVE_BASE_URLS_BY_API = Object.freeze({
  "openai-responses": `${LIVE_HOST_ORIGIN}/v1`,
  "anthropic-messages": LIVE_HOST_ORIGIN,
});
const LIVE_DEFAULT_BASE_URL = LIVE_BASE_URLS_BY_API[LIVE_DEFAULT_API];
const LIVE_DEFAULT_MODEL = "gpt-5.6-sol-fast";

const contract = {
  schemaVersion: 1,
  pi: {
    package: "@earendil-works/pi-coding-agent",
    version: PI_VERSION,
  },
  node: {
    version: NODE_VERSION,
    image: `node:${NODE_VERSION}-bookworm-slim`,
    imageDigest: NODE_IMAGE_DIGEST,
  },
  installer: {
    packageManager: `pnpm@${PNPM_VERSION}`,
    npmrcSecret: "npmrc",
  },
  docker: {
    pluginMount: {
      source: "plugins/stuffbucket",
      target: "/plugin",
      readOnly: true,
    },
    home: "/tmp/pi-home",
    hostCredentialMounts: false,
  },
  nativeSkill: {
    rpcRequest: { type: "get_commands" },
    cliArgs: [
      "--mode",
      "rpc",
      "--offline",
      "--no-mcp",
      "--skill",
      "/plugin/catalog/git-workflow-skill/SKILL.md",
    ],
    expectedCommand: "skill:git-workflow-skill",
    expectedSource: "skill",
  },
  mcp: {
    configPath: "/tmp/pi-home/.pi/agent/mcp.json",
    serverName: "stuffbucket",
    server: {
      command: "/plugin/runtime/stuffbucket-mcp",
      args: ["/plugin"],
      exposure: "direct",
    },
    defaultExposure: "codemode",
    unexpandedPluginRootServer: {
      command: "/plugin/runtime/stuffbucket-mcp",
      args: ["${PLUGIN_ROOT}"],
      exposure: "direct",
    },
    expectedTools: ["get_skill", "list_skills"],
  },
  live: {
    inference: {
      baseUrlEnv: "STUFFBUCKET_PI_LIVE_BASE_URL",
      defaultBaseUrl: LIVE_DEFAULT_BASE_URL,
      baseUrlsByApi: LIVE_BASE_URLS_BY_API,
      provider: "stuffbucket-host",
      apiEnv: "STUFFBUCKET_PI_LIVE_API",
      api: LIVE_DEFAULT_API,
      modelEnv: "STUFFBUCKET_PI_LIVE_MODEL",
      defaultModel: LIVE_DEFAULT_MODEL,
    },
    expected: {
      tool: "mcp__stuffbucket__get_skill",
      skill: "git-workflow-skill",
      namespace: "general",
      response: "STUFFBUCKET_PI_LIVE_OK",
    },
    docker: {
      network: "bridge",
      hostCredentialMounts: false,
    },
  },
};

const probeContract = {
  pi: contract.pi,
  node: contract.node,
  nativeSkill: contract.nativeSkill,
  mcp: contract.mcp,
};
const dockerRunArgs = [
  "run",
  "--rm",
  "--read-only",
  "--network",
  "none",
  "--tmpfs",
  "/tmp:rw,nosuid,nodev",
  "--env",
  `HOME=${contract.docker.home}`,
  "--env",
  `XDG_CACHE_HOME=${contract.docker.home}/.cache`,
  "--env",
  `STUFFBUCKET_PI_CONTRACT=${JSON.stringify(probeContract)}`,
  "--mount",
  `type=bind,src=${PLUGIN},dst=${contract.docker.pluginMount.target},readonly`,
  IMAGE,
];
contract.docker.runArgs = dockerRunArgs;

function createLiveDockerRunArgs(baseUrl, model, api) {
  const liveProbeContract = {
    pi: contract.pi,
    node: contract.node,
    mcp: {
      configPath: contract.mcp.configPath,
      serverName: contract.mcp.serverName,
      server: contract.mcp.server,
    },
    live: {
      inference: {
        baseUrl,
        provider: contract.live.inference.provider,
        api,
        model,
      },
      expected: contract.live.expected,
    },
  };

  return [
    "run",
    "--rm",
    "--read-only",
    "--network",
    contract.live.docker.network,
    "--tmpfs",
    "/tmp:rw,nosuid,nodev",
    "--env",
    `HOME=${contract.docker.home}`,
    "--env",
    `XDG_CACHE_HOME=${contract.docker.home}/.cache`,
    "--env",
    `STUFFBUCKET_PI_LIVE_CONTRACT=${JSON.stringify(liveProbeContract)}`,
    "--mount",
    `type=bind,src=${PLUGIN},dst=${contract.docker.pluginMount.target},readonly`,
    "--entrypoint",
    "node",
    IMAGE,
    "/opt/stuffbucket-pi/live-probe.mjs",
  ];
}

contract.live.docker.runArgs = createLiveDockerRunArgs(
  contract.live.inference.defaultBaseUrl,
  contract.live.inference.defaultModel,
  contract.live.inference.api,
);

function resolveLiveInference(env = process.env) {
  const api = env[contract.live.inference.apiEnv] || contract.live.inference.api;
  const explicitBaseUrl = env[contract.live.inference.baseUrlEnv];
  const baseUrl =
    explicitBaseUrl || contract.live.inference.baseUrlsByApi[api];

  if (!baseUrl) {
    throw new Error(
      `No default base URL for Pi API "${api}"; set ${contract.live.inference.baseUrlEnv}`,
    );
  }

  return {
    api,
    baseUrl,
    model:
      env[contract.live.inference.modelEnv] ||
      contract.live.inference.defaultModel,
  };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: "inherit",
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exit(result.status === null ? 1 : result.status);
  }
}

function buildImage() {
  run("docker", [
    "build",
    "--pull",
    "--build-arg",
    `PI_VERSION=${PI_VERSION}`,
    "--build-arg",
    `NODE_VERSION=${NODE_VERSION}`,
    "--build-arg",
    `NODE_IMAGE_DIGEST=${NODE_IMAGE_DIGEST}`,
    "--build-arg",
    `PNPM_VERSION=${PNPM_VERSION}`,
    ...(fs.existsSync(NPMRC) ? ["--secret", `id=${contract.installer.npmrcSecret},src=${NPMRC}`] : []),
    "--tag",
    IMAGE,
    CONTEXT,
  ]);
}

function main(argv) {
  if (argv.length === 1 && argv[0] === "--print-contract") {
    process.stdout.write(`${JSON.stringify(contract, null, 2)}\n`);
    return;
  }
  if (argv.length > 1 || (argv.length === 1 && argv[0] !== "--live")) {
    process.stderr.write(
      "Usage: node scripts/verify-pi-agent.js [--print-contract|--live]\n",
    );
    process.exit(2);
  }

  if (argv[0] === "--live") {
    let inference;
    try {
      inference = resolveLiveInference();
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exit(2);
    }
    buildImage();
    run(
      "docker",
      createLiveDockerRunArgs(
        inference.baseUrl,
        inference.model,
        inference.api,
      ),
    );
    return;
  }

  buildImage();
  run("docker", dockerRunArgs);
}

if (require.main === module) {
  main(process.argv.slice(2));
}

module.exports = { resolveLiveInference };
