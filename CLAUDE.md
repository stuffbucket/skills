# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

A monorepo that distributes the `stuffbucket` plugin — a native MCP server (written in Go; Claude Code shows it as `plugin:stuffbucket:skills`, Copilot as `stuffbucket`) plus a collection of
agent **skills** — through its GitHub-hosted Claude and Copilot plugin marketplaces. The `stuffbucket` MCP
server exposes only two MCP tools (`list_skills`, `get_skill`) so agents can search by intent and load skill
content on demand instead of registering every skill as its own tool. This keeps context-window cost constant
as the skill catalog grows.

Each configurable catalog skill is a self-contained directory under
`plugins/stuffbucket/catalog/<skill-name>/` containing a `SKILL.md` (required, with YAML frontmatter
`name` + `description`) and optional `scripts/`, `references/`, `assets/`. The plugin exposes no native
skills; `plugins/stuffbucket/router/` holds the generated indexes and their builder, and `server/` holds the Go MCP server.

## Common commands

Node, pnpm, and Go come from mise (`mise.toml` pins all three). Use `pnpm run <script>` for repository scripts so
names like `setup` and `ci` never collide with pnpm built-ins.

```sh
mise install                # install the pinned Node, pnpm, and Go
pnpm install --frozen-lockfile   # install dependencies (no lifecycle scripts run)
pnpm run setup              # build the skill index and the plugin MCP binaries (run once after clone)
pnpm run build:index        # rebuild plugins/stuffbucket/router/{index,semantic-index}.json
pnpm run build:mcp          # cross-compile plugins/stuffbucket/runtime/<os>-<arch>/stuffbucket-mcp (+ stuffbucket-mcp.exe)
pnpm run check:mcp          # fail unless the committed binaries are byte-identical to a fresh build
pnpm test                   # full local test graph (validators, MCP server, runtime, toolchain, active-surface guards)
pnpm run test:server        # Go unit tests (go -C server test ./...)
pnpm run test:golden        # replay the 985-case golden MCP conformance corpus (tests/golden/)
pnpm run test:launchers     # launch the plugin exactly as each host's shipped MCP/hook config does
pnpm run test:structure     # just the plugin-structure tests (tests/test-plugin-structure.js)
pnpm run lint               # markdown + JS (eslint) + JSON schema validation
pnpm run validate           # validate all skills (frontmatter + content) via Python
pnpm run validate:one -- plugins/stuffbucket/catalog/<name>
pnpm run new -- <skill-name>      # scaffold a new skill from template/SKILL.md
pnpm run package -- plugins/stuffbucket/catalog/<name>   # produce a .skill bundle
pnpm run ci                 # full CI: lint + validate + check:versions + test + check:llms + check:readme
pnpm run build:llms         # regenerate llms.txt from llms.tmpl.txt
pnpm run build:readme       # regenerate auto-managed sections in README.md
pnpm run check:readme       # CI guard — fails if README's auto-sections are stale
pnpm run bump -- <semver>   # bump the version across all plugin and marketplace manifests
```

Run a single skill validation: `pnpm run validate:one -- plugins/stuffbucket/catalog/<name>`. The
validator is `plugins/stuffbucket/catalog/skill-creator/scripts/quick_validate.py` — invoke it
directly for tighter feedback loops.

The MCP server source is the Go module in `server/` (official `modelcontextprotocol/go-sdk`; routing policy in
`server/internal/policy/routing-policy.txt`, static tool definitions in `server/internal/router/tools.json`). Installed
plugins run `plugins/stuffbucket/runtime/stuffbucket-mcp` — a POSIX launcher that execs the committed binary for the host's
OS and CPU; Windows hosts resolve the same path to `stuffbucket-mcp.exe`, and Copilot's PowerShell hook uses
`stuffbucket-mcp.ps1`. The plugin needs no Node.js on the host. Behaviour changes to the server must keep
`tests/golden/expected.jsonl` passing, or re-record it deliberately with `node tests/golden/freeze.js --expected`.

## Architecture notes

**Index and binary builds are required before tests.** `build-index.js` walks every skill directory, reads
SKILL.md frontmatter, and emits `index.json` + `semantic-index.json` in
`plugins/stuffbucket/router/`. `build-mcp-runtime.js` cross-compiles `server/` into the per-platform binaries under
`plugins/stuffbucket/runtime/` (target list is the `TARGETS` constant) plus `THIRD_PARTY_NOTICES.txt`. Both outputs are
committed and shipped inside the plugin — rebuild the index whenever a skill's frontmatter or description changes
(`pnpm run build:index`) and the binaries whenever `server/` changes (`pnpm run build:mcp`; `pnpm run check:mcp`
verifies them byte-for-byte, so build with the mise-pinned Go).

**Two parallel plugin manifests.** `.claude-plugin/marketplace.json` (Claude Code) and
`.github/plugin/marketplace.json` (Copilot) describe the same plugin to different hosts; the plugin itself has
a Claude manifest (`plugins/stuffbucket/.claude-plugin/plugin.json`) and an Agent Plugins 1.0 manifest
(`plugins/stuffbucket/plugin.json`). Their MCP configs are `plugins/stuffbucket/.mcp.json` and
`plugins/stuffbucket/mcp.json`, and both launch `runtime/stuffbucket-mcp`. Session hooks are
`plugins/stuffbucket/hooks/hooks.json` (Claude, exec form) and `plugins/stuffbucket/com.github.copilot/hooks/hooks.json`
(Copilot's `bash`/`powershell` pair). The root `.mcp.json` and `.vscode/mcp.json` are regular local-development configs
that run the same launcher. All version-bearing
manifests (`package.json`, both marketplaces, both plugin manifests) must stay in sync — `pnpm run bump` edits
them and `pnpm run check:versions` verifies them.

**Skill authoring contract** (enforced by `quick_validate.py` and `validate_schemas.py`):

- `name` (kebab-case, ≤64 chars) must equal the directory name.
- `description` ≤1024 chars and should state both *what the skill does* and *when to trigger it* —
  the router matches on this text.
- SKILL.md body under ~500 lines / ~5000 tokens. Split overflow into `references/` files.
- Optional frontmatter: `license`, `metadata` (flat string map), `compatibility`, `allowed-tools`
  (space-delimited).
- See `spec/agent-skills-spec.md` and `docs/best-practices.md` for the full contract.

**Distribution.** The plugin marketplaces are the only distribution path: consumers add the GitHub-hosted
marketplace and install the plugin, and the root `package.json` is private. Dependency installs run no
lifecycle scripts (`ignoreScripts` in `pnpm-workspace.yaml`). There are no publication workflows, and
`tests/test-active-tooling.js` guards the active surface against reintroducing a registry package or launcher.

**`site/`** is a pnpm workspace member (`@stuffbucket/skills-site`, shares the root `pnpm-lock.yaml`) — it's the
docs/marketing site and is not part of the plugin. Treat it as a sub-project. Its
`src/content/skills/` and `src/content/docs/` are **gitignored and regenerated** by
`site/scripts/sync-skills.js` from canonical `plugins/stuffbucket/catalog/*/SKILL.md` and root `docs/`
— never hand-edit those files; edit the canonical source and run `pnpm --filter @stuffbucket/skills-site run sync`.

**Auto-managed README + llms.txt.** `README.md` has `<!-- BEGIN:SKILLS -->`/`<!-- BEGIN:SCRIPTS -->`
marker pairs whose contents are regenerated by `scripts/build-readme.js`; `llms.txt` is generated
from `llms.tmpl.txt` + the skill index. CI runs `check:readme` and `check:llms` to fail on stale
output. After adding/renaming a skill or script, run `pnpm run build:index && pnpm run build:readme &&
pnpm run build:llms`. The `skill-pr-autogen` and `skill-submission` workflows also regenerate these
on PRs, but local checks are faster.

**Validate runs markdownlint.** `quick_validate.py` invokes `markdownlint-cli2` on each skill's
`.md` files in addition to frontmatter/content checks, using the rules in `.markdownlint-cli2.jsonc`
(MD013 capped at 200 chars). A new skill that lints clean in isolation but fails MD040/MD013/MD032
will block `pnpm run validate` — fix the markdown, don't suppress.

**Modes.** A catalog skill with `metadata.mode` and `metadata.mode-contract` is a session mode (`poteto-mode`, `noodle`);
its playbooks are the skills named `<mode>-*`, and `build-index.js` emits them as the index's `modes` list. The runtime's
`hook <event>` subcommand (`server/internal/hooks`) implements the switch (`/stuffbucket:mode <name|off>` or `<name> mode on`),
the per-prompt reminder, the once-per-request playbook gate on file changes and commands, and the delegate contract.
Both hosts' hook configs map onto the same four events; see the README's "Modes" section.

**Trigger phrase + priming.** The catalog supports an explicit-routing memetic phrase — `use stuffbucket` — that signals downstream agents to call `list_skills`
before answering. The README's "Trigger your agent to use skills" section is the canonical home for this, including a copy-pastable priming snippet for
`CLAUDE.md` / `AGENTS.md` / `.clinerules`. When updating user-facing routing guidance, edit that README section rather than duplicating it here.

**Tauri skill family (61 skills).** A large hierarchical cluster covers Tauri v2:
`tauri-architecture`, `tauri-bundling`, `tauri-commands`, `tauri-debug-test`, `tauri-events`,
`tauri-plugin-dev`, `tauri-plugins`, `tauri-security`, `tauri-setup`, `tauri-sidecar`,
`tauri-tray-menu`, `tauri-updater`, `tauri-windows`. Each "parent" skill is a high-level orientation
that triggers on broad reasoning ("how does Tauri's IPC work?"); each child (`<parent>-<topic>`) is a
narrow deep-dive that triggers on specific implementation questions (e.g. `tauri-windows-splashscreen`,
`tauri-bundling-macos-signing`). When adding a new Tauri topic, follow this two-level pattern — keep
the parent ≤500 lines and push detail into siblings rather than expanding the parent. Some Tauri
skills also ship hand-written browser-context code under `templates/` (e.g. the isolation hook); the
root `eslint.config.mjs` ignores `**/templates/**` for that reason.

## When adding or editing skills

1. `pnpm run new -- my-skill` scaffolds from `template/SKILL.md`.
2. Edit `SKILL.md` frontmatter and body. The `description` is what the router uses to decide
   relevance — write it as a trigger sentence.
3. `pnpm run validate:one -- plugins/stuffbucket/catalog/my-skill` then `pnpm run build:index` so the
   router picks it up.
4. Regenerate derived files: `pnpm run build:readme && pnpm run build:llms`. The README's "Available
   Skills" / "Scripts" tables are auto-managed between `<!-- BEGIN: -->` / `<!-- END: -->` markers
   — do not hand-edit those sections (they'll be overwritten and `check:readme` will fail).
5. If the skill should appear on the docs site, `pnpm --filter @stuffbucket/skills-site run sync` to refresh the
   synced content (the site reads from canonical SKILL.md).
