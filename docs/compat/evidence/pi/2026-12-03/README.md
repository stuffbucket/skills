# Pi Compatibility Evidence — 2026-12-03

## Verdict

**Pass (C2 offline and live model acceptance)** for Pi `1.7.0` on Node `24.22.3`, Linux ARM64.

- Native Agent Skills: Pi discovered one explicit `SKILL.md` from the read-only Stuffbucket plugin as the RPC command `skill:git-workflow-skill` with source `skill`.
- Built-in stdio MCP: `pi mcp list --json` connected to `stuffbucket` and reported exactly `get_skill` and `list_skills`.
- MCP configuration boundaries: the default exposure was `codemode`, and a literal `${PLUGIN_ROOT}` argument remained unexpanded and failed to connect.
- Live model acceptance: Pi used host inference over the Docker bridge, invoked `mcp__stuffbucket__get_skill` for `git-workflow-skill`, and returned the expected completion marker.

Evidence expires on **2027-03-03** under the 90-day compatibility policy, or earlier if the Pi minor version or Stuffbucket packaging changes.

## Environment

| Item | Value |
| --- | --- |
| Pi package | `@earendil-works/pi-coding-agent@1.7.0` |
| Node | `v24.22.3` |
| Container OS | Debian GNU/Linux 12 (bookworm) |
| Container architecture | `arm64` |
| Docker client / server | `29.4.0` / `29.7.2` |
| Base image | `node:24.22.3-bookworm-slim` |
| Base image index digest | `sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530` |
| ARM64 base manifest | `sha256:221646a62126710eec41d5acdb3e220ce1f16fa0a5ae223ebe339853a78b4824` |
| Probe image platform manifest | `sha256:6e732240a30b488a00f31aeea39d3a4fb5b7b65d3a76a86bc7cd0c82bffe0be7` |
| Probe image index digest | `sha256:c6865744f493944958a597b8c2ac19651ab4f90967594703a469e9310d5fc00d` |
| Stuffbucket | `0.3.0` at `296ac9a500b3a1e5b447b81b905e788b2cc77df0` |
| Additional Pi packages | None |
| Offline model | None (C2 offline) |
| Live model | `gpt-5.6-sol-fast` through `openai-responses` |
| Live endpoint | `http://host.docker.internal:4141/v1` |

Machine-readable records: [`environment.json`](environment.json), [`probe.json`](probe.json), and [`live-probe.json`](live-probe.json).

## Offline command

```sh
mise exec -- pnpm run verify:pi
```

The launcher performs these operations:

```sh
docker build --pull \
  --build-arg PI_VERSION=1.7.0 \
  --build-arg NODE_VERSION=24.22.3 \
  --build-arg NODE_IMAGE_DIGEST=sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 \
  --tag stuffbucket-pi-verification:1.7.0-node-24.22.3 \
  tests/compat/pi-agent

docker run --rm --read-only --network none \
  --tmpfs /tmp:rw,nosuid,nodev \
  --env HOME=/tmp/pi-home \
  --env XDG_CACHE_HOME=/tmp/pi-home/.cache \
  --mount type=bind,src=<checkout>/plugins/stuffbucket,dst=/plugin,readonly \
  stuffbucket-pi-verification:1.7.0-node-24.22.3
```

The image build is the only networked phase and installs the pinned Pi package.
The Node base-image index digest is pinned; Pi's package version is pinned, but its npm transitive dependency graph is not lockfile-pinned.
The verification container itself has no network, receives no host home or credentials,
uses a disposable Pi home, and mounts only `plugins/stuffbucket` read-only.

## Live model command

```sh
mise exec -- pnpm run verify:pi:live
```

The live probe uses Docker bridge networking. It selects `http://host.docker.internal:4141/v1` for `openai-responses`
and `http://host.docker.internal:4141` for `anthropic-messages`.
Set `STUFFBUCKET_PI_LIVE_API` or `STUFFBUCKET_PI_LIVE_MODEL` to choose the compatibility API or model.
`STUFFBUCKET_PI_LIVE_BASE_URL` remains available as an explicit endpoint override.
It still uses a read-only container root, a disposable Pi home, and the single read-only plugin mount;
it does not mount host credentials or the host home.

The probe configures Pi's `openai-responses` compatibility API, limits Pi to the
`mcp__stuffbucket__get_skill` tool, requests `git-workflow-skill`, verifies that the tool completed,
and requires the final response `STUFFBUCKET_PI_LIVE_OK`.

## Native skill check

The probe launches the real Pi CLI without a model or MCP:

```sh
pi --mode rpc --offline --no-mcp \
  --skill /plugin/catalog/git-workflow-skill/SKILL.md
```

It sends `{"type":"get_commands"}` over RPC and requires a command whose name is `skill:git-workflow-skill`, source is `skill`, and source path is the mounted `SKILL.md`.

## MCP check

The probe writes an isolated `/tmp/pi-home/.pi/agent/mcp.json`:

```json
{
  "$schema": "https://pi.dev/schemas/mcp.schema.json",
  "mcpServers": {
    "stuffbucket": {
      "command": "node",
      "args": [
        "/plugin/runtime/stuffbucket-mcp.cjs",
        "/plugin"
      ],
      "exposure": "direct"
    }
  }
}
```

It then runs `pi mcp list --json`, requires the server to be connected, and requires exactly the router tools `get_skill` and `list_skills`.
The probe also runs two boundary configurations: omitting `exposure` must report `codemode`, and using literal `${PLUGIN_ROOT}` arguments must preserve the literal value and fail to connect.

## Compatibility boundaries

- This probe verified one explicit `--skill <SKILL.md>` path; it did not test configured skill directories or recursive discovery.
- Agent Plugins 1.0 and marketplace installation were not probed. Stuffbucket ships no Pi adapter, package, or marketplace installation path.
- Pi leaves the plugin-host `${PLUGIN_ROOT}` variable unexpanded in MCP arguments.
  A Pi config must use an absolute path (as in this probe) or a future Pi-specific adapter.
- Pi defaults MCP servers to `codemode`; use `"exposure": "direct"` when the two Stuffbucket tools must be declared directly.
- The Stuffbucket bundle requires Node 24 or newer.
- The live probe used an unauthenticated host-local inference endpoint; it does not establish credential forwarding or authenticated remote model routing.
- This evidence does not establish installation, update, directory-based skill discovery, or Agent Plugins compatibility.
