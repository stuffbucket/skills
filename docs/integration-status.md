# Integration Status

Current state of each integration surface as of December 2026.

## Functional

| Artifact | Consumer | Notes |
| --- | --- | --- |
| `.claude-plugin/marketplace.json` | Claude Code, Codex CLI | Marketplace manifest — plugin/skill discovery for these hosts. |
| `.github/plugin/marketplace.json` | Copilot CLI | Marketplace manifest — discovery location for `copilot plugin marketplace` commands. |
| `plugins/stuffbucket/.claude-plugin/plugin.json` | Claude Code | Claude per-plugin manifest — metadata for the plugin. |
| `plugins/stuffbucket/plugin.json` | Copilot CLI, Codex CLI | Agent Plugins 1.0 per-plugin manifest — the same identity and version as the Claude manifest. |
| `plugins/stuffbucket/.mcp.json` | Claude Code | Claude MCP server config — runs `${CLAUDE_PLUGIN_ROOT}/runtime/stuffbucket-mcp`. |
| `plugins/stuffbucket/mcp.json` | Copilot CLI, Codex CLI | Agent Plugins 1.0 MCP server config — runs `./runtime/stuffbucket-mcp` from the plugin root. |
| `server/internal/policy/routing-policy.txt` | MCP clients, Claude Code, Copilot CLI | Shared direct-load, discovery, and explicit-trigger policy, embedded in the server binary and published by MCP initialization and both session hooks. |
| `plugins/stuffbucket/hooks/hooks.json` | Claude Code | SessionStart, UserPromptSubmit, PreToolUse and SubagentStart hooks (exec form, no shell) — run `stuffbucket-mcp hook <event>` for the routing policy and session modes. |
| `plugins/stuffbucket/com.github.copilot/hooks/hooks.json` | Copilot CLI | sessionStart, userPromptTransformed, preToolUse and subagentStart hooks — Copilot's `bash`/`powershell` pair: the sh launcher on macOS/Linux, `stuffbucket-mcp.ps1` on Windows. |
| `plugins/stuffbucket/commands/mode.md`, `com.github.copilot/commands/mode.md` | Claude Code, Copilot CLI | `/stuffbucket:mode <noodle\|poteto\|off>`; the prompt hook applies the switch from the raw text. |
| `plugins/stuffbucket/runtime/` | Plugin hosts | Committed native MCP server (Go, official MCP Go SDK) for darwin, linux, and windows on x64 and arm64, plus a POSIX launcher and a PowerShell launcher. The plugin needs no Node.js or other runtime on `PATH`. |
| `.mcp.json` (root) | Claude Code, Cursor, other MCP clients | Local-development config for this checkout — runs the committed launcher. |
| `.vscode/mcp.json` | VS Code built-in MCP support | Local-development config for this checkout — runs the committed launcher. |
| `plugins/stuffbucket/catalog/*/SKILL.md` | Pi, MCP, any agent with explicit context injection | Canonical configurable skills live outside the host-scanned native directory; Pi can load an explicit catalog path through `--skill`. |
| Pi user `mcp.json` | Pi built-in MCP client | Manual config with absolute plugin paths and `"exposure": "direct"`; the C2 probe confirms Pi leaves `${PLUGIN_ROOT}` unexpanded in MCP arguments. |
| `llms.txt` | LLM-based tools | Repo orientation for AI assistants |

## MCP Discovery

Installed plugins launch the committed native server directly: `plugins/stuffbucket/.mcp.json` (Claude) and
`plugins/stuffbucket/mcp.json` (Agent Plugins 1.0, Copilot and Codex) both run `runtime/stuffbucket-mcp`. The plugin
needs no Node.js or other runtime on `PATH`. MCP configs cannot choose a command per OS, so one extensionless path serves every platform:

| Platform | What the host runs |
| --- | --- |
| macOS, Linux | `runtime/stuffbucket-mcp`, a POSIX `#!/bin/sh` launcher that execs `runtime/<os>-<arch>/stuffbucket-mcp` (`darwin`/`linux`, `x64`/`arm64`) |
| Windows | The host resolves the extensionless path to the sibling `runtime/stuffbucket-mcp.exe` (x64; Windows on Arm runs it emulated) |

Session hooks follow Copilot CLI's cross-platform convention: a `bash` command for macOS/Linux and a `powershell` command for
Windows, which runs `runtime/stuffbucket-mcp.ps1` to pick `stuffbucket-mcp.exe` or `windows-arm64/stuffbucket-mcp.exe`. Claude
Code's hook uses exec form (`command` plus `args`, no shell) on the same extensionless path as the MCP server.
`pnpm run test:launchers` runs every shipped config the way its host does, and CI runs it on Windows, macOS, and Linux arm64 under
both Node (Copilot CLI's process spawning) and Bun (Claude Code's).

Two regular files in this checkout provide discovery for editors that look in standard locations. Both run the same committed launcher:

```text
.mcp.json                  (root — Claude Code, Cursor)
.vscode/mcp.json           (VS Code built-in MCP)
```

In a fresh checkout, `pnpm run setup` builds the skill index and the binaries.
Rebuild the binaries after changing `server/` with `pnpm run build:mcp` (Go from mise; reproducible `-trimpath` builds);
`pnpm run check:mcp` rebuilds into a temporary directory and fails unless every committed binary is byte-identical.

## Skill Router (Context Window Optimization)

The MCP server exposes a skill-router instead of registering each skill as a separate tool. This keeps context window cost constant regardless of how many skills exist.

Claude Code labels plugin servers `plugin:<plugin>:<server>`, so `.mcp.json` names the server `skills` and tool calls show as
`plugin:stuffbucket:skills` (tool IDs `mcp__plugin_stuffbucket_skills__list_skills` and `..._get_skill`). Copilot CLI shows the
bare server name, so `mcp.json` keeps `stuffbucket`.

**Without router:** N skills × ~100 token description each = N×100 tokens in context on every turn.
**With router:** 2 tool descriptions (~80 tokens total) + on-demand skill loading only when needed.

The MCP server (`server/`, built on the official MCP Go SDK) exposes two tools:

| Tool | Description | Context cost |
| --- | --- | --- |
| `list_skills` | Searches the compact index, optionally scoped to a union of catalog namespaces | Only when called |
| `get_skill` | Returns SKILL.md, retrieves a contained bundled resource, or explicitly executes a `scripts/` resource by unique name or qualified `namespace/name` | Only when called, only for the skill requested |

Namespace assignment is host-owned policy in `router/namespaces.json`; individual skills do not declare or depend on it. The generated index stores
both the portable skill `name` and a qualified `namespace/name` ID. Bare names remain compatible while names are globally unique, and the build rejects
duplicate leaf names until collision-aware storage is introduced.

The runtime reads `STUFFBUCKET_NAMESPACES` once at startup. Unset, empty, `*`, or `all` enables every namespace;
`none` enables none; otherwise a comma- or space-separated allowlist enables only those IDs. Both tools enforce the
allowlist, their schemas advertise only enabled IDs, and an unknown configured ID fails startup with the valid choices.

Claude Code exposes this as the persistent `userConfig.namespaces` plugin setting and maps it into the server environment
through `.mcp.json`. Agent Plugins 1.0 has no standard per-plugin user-setting equivalent, so Copilot, Pi, Codex, and
manual MCP clients must provide the environment variable through their MCP launch configuration or inherited environment
when the host supports it. The complete catalog remains physically packaged, but configurable skills live under
`catalog/` rather than the reserved host-scanned `skills/` directory. Namespace filtering therefore controls normal
catalog discovery and retrieval without leaving the same payload independently host-native-discoverable.

### Session bootstrap

The plugin publishes a small routing policy when the MCP session initializes. If the agent knows an exact skill name or
qualified ID, it calls `get_skill` directly. Otherwise it calls `list_skills` with a task description, selects a match,
and then calls `get_skill`. A loaded skill can request a bundled file through the same tool's `resource` parameter.
Script execution requires a `scripts/` resource plus explicit `execute: true`; retrieval never executes content. The
explicit phrase `use stuffbucket` makes catalog consultation unconditional. The policy is regular MCP initialization
metadata rather than a native bootstrap skill.

Claude Code also runs a thin hook at `startup`, `resume`, `clear`, and `compact`, which injects the same shared policy and restores it
(and any active session mode) after context replacement. The prompt, tool and subagent hooks only act while a mode is on; see
the README's "Modes" section. Copilot CLI runs the equivalent `sessionStart` hook from `com.github.copilot/hooks/hooks.json`,
and also includes initialization instructions from allowlisted MCP servers up front and can
fetch other server instructions when needed; `--allow-all-mcp-server-instructions` includes every configured server's
instructions up front. The plugin exposes no host-native skills or native per-skill commands; its one command is `/stuffbucket:mode`. Hosts that consume neither
mechanism can use the documented priming snippet. Bootstrap behavior should be acceptance-tested on each target harness
rather than inferred from files merely being present.

This removes the earlier overlapping surface in which Copilot could natively load a skill before following MCP routing.
Keeping every skill under `catalog/` makes `STUFFBUCKET_NAMESPACES` authoritative for normal discovery and retrieval.

The index is generated by `pnpm run build:index` and stored at `router/index.json`.

## Consumption Paths

### How an AI assistant uses a skill

1. If the exact skill is known, the agent calls `get_skill` with its unique name or qualified ID.
2. Otherwise the agent calls `list_skills`, optionally selecting namespaces, and chooses a match by ID, description, and tags.
3. The agent calls `get_skill` for the selected match to load only the relevant SKILL.md.
4. If the skill references a bundled file, the agent calls `get_skill` with the same name and a relative `resource`
   under `references/`, `scripts/`, `assets/`, or `templates/`.
5. The server validates every path segment, rejects symlinks and traversal, and returns UTF-8 text resources up to 1 MiB.
6. To run a helper, the agent sets `execute: true` for a `scripts/` resource and supplies `scriptArgs`; the server
   invokes a known interpreter without shell interpolation, with a 30-second timeout and 1 MiB output limit. `.sh` runs with `sh`,
   `.py` with `python3`, and `.js`/`.mjs`/`.cjs` with `node` from `PATH`; when that interpreter is missing the call returns an error
   naming it. The server itself needs none of them.
7. The agent follows the returned instructions subject to host permissions and user or repository rules.

### How MCP connects tools to editors

1. Editor reads `.mcp.json` (or `.vscode/mcp.json`)
2. Editor launches the `stuffbucket` MCP server from the plugin's committed `runtime/stuffbucket-mcp` launcher
3. Server exposes `list_skills` and `get_skill` — two small tool descriptions
4. The model queries the index and loads skills dynamically, keeping context lean

The plugin physically packages the complete catalog, the pre-built index, and the native MCP server, so it
runs entirely from the installed plugin with no registry access. Catalog enablement is routing policy, not a security
boundary or physical omission mechanism.

For local development, you can also run the server from source, passing the repository root:

```sh
mise exec -- go -C server run ./cmd/stuffbucket-mcp ..
```

### Claude Code plugin installation

```sh
/plugin marketplace add stuffbucket/skills
/plugin install stuffbucket@stuffbucket-skills
```

### Copilot CLI plugin installation

Register the repository as a marketplace, then install the plugin:

```sh
copilot plugin marketplace add stuffbucket/skills
copilot plugin marketplace browse stuffbucket-skills
copilot plugin install stuffbucket@stuffbucket-skills
```

Copilot CLI deprecates direct repository installs. For one-off compatibility,
the path-qualified form is:

```sh
copilot plugin install stuffbucket/skills:plugins/stuffbucket
```

The CLI discovers the plugin through the marketplace `source` field and reads the Agent Plugins 1.0 manifest and MCP config at the plugin root.
Claude Code reads `.claude-plugin/plugin.json` and `.mcp.json` from the same root.
The marketplace and plugin identifiers (`stuffbucket-skills`, `stuffbucket`) are unchanged, so an existing marketplace installation needs no reconfiguration.

### Pi coding agent compatibility

Pi is a documented manual compatibility target, not a Stuffbucket plugin-package target.
The Docker C2 probe for Pi `1.7.0` verifies two independent surfaces without credentials or a model.
A separate live probe verifies model-driven MCP tool use through host inference over the Docker bridge:

| Surface | Status | Integration path |
| --- | --- | --- |
| Native Agent Skills | Verified | Pass an explicit Stuffbucket catalog `SKILL.md` path with `--skill`. Pi reports it as a `/skill:<name>` command. Directory discovery was not tested. |
| Built-in stdio MCP | Verified | Add an absolute-path entry to Pi's user `~/.pi/agent/mcp.json` and set `"exposure": "direct"`. |
| Live model → MCP tool invocation | Verified | Dockerized Pi reached host inference on port `4141`, invoked `mcp__stuffbucket__get_skill`, and completed with the expected marker. |
| Agent Plugins 1.0 | Not probed | Stuffbucket ships no Pi adapter or installation path through its root `plugin.json` and `mcp.json`. |
| Claude/Copilot marketplaces | Not probed | Stuffbucket ships no Pi installation path through either marketplace manifest. |

A minimal Pi MCP entry for a local checkout is:

```json
{
  "$schema": "https://pi.dev/schemas/mcp.schema.json",
  "mcpServers": {
    "stuffbucket": {
      "command": "/absolute/path/to/plugins/stuffbucket/runtime/stuffbucket-mcp",
      "args": ["/absolute/path/to/plugins/stuffbucket"],
      "exposure": "direct"
    }
  }
}
```

The C2 probe confirms that Pi leaves the Agent Plugins `${PLUGIN_ROOT}` variable unexpanded in MCP arguments
and that its default MCP exposure is `codemode`. Use absolute paths (or a future Pi-specific adapter)
and explicit direct exposure when the two Stuffbucket tools must be declared directly.
The 2026-12-03 evidence predates the native server and used the earlier Node launch command; rerun `verify:pi` to refresh it.

Run the offline probe with `mise exec -- pnpm run verify:pi` and the optional host-inference probe with
`mise exec -- pnpm run verify:pi:live`. The dated environment, exact commands, limitations, and results are in the
[2026-12-03 Pi compatibility evidence](compat/evidence/pi/2026-12-03/README.md).

### Copilot Chat (GitHub.com / VS Code extension)

Copilot Chat extensions are a separate system — GitHub Apps registered via GitHub, backed by HTTP endpoints. The repo-level `marketplace.json` and `plugin.json` files are **not** part of that flow.

## Legacy explicit launcher configurations

An MCP entry that was written by hand to run `npx -y -p @stuffbucket/skills stuffbucket-skills` is outside marketplace control, and this repository does not
rewrite it. The last registry package remains frozen at its final published version: it still runs, but it no longer receives repository changes.
The repository runs no cleanup command and edits no user-level host settings.

Migrate once per host, in this order so the server is never registered twice:

1. Remove or disable the explicit `stuffbucket` MCP entry that runs the old package launcher.
2. Add the Stuffbucket marketplace and install the existing `stuffbucket` plugin identifier.

   ```sh
   # Claude Code
   /plugin marketplace add stuffbucket/skills
   /plugin install stuffbucket@stuffbucket-skills

   # Copilot CLI
   copilot plugin marketplace add stuffbucket/skills
   copilot plugin install stuffbucket@stuffbucket-skills
   ```

3. Start a new session and verify that `list_skills` and `get_skill` respond from the installed plugin.
