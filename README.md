# Stuffbucket Skills

[![GitHub stars](https://img.shields.io/github/stars/stuffbucket/skills?style=flat-square)](https://github.com/stuffbucket/skills/stargazers)
[![License: MIT](https://img.shields.io/github/license/stuffbucket/skills?style=flat-square)](LICENSE)

**On-demand skills for AI agents.** Instead of stuffing every capability into the context window, agents discover and load only what they need — via a 2-tool MCP server that scales to any number of
skills at constant cost.

Works with Claude, Copilot, and any MCP-compatible client.

## Quick Start

Install the `stuffbucket` plugin from the GitHub-hosted plugin marketplace. No package registry is involved.

```sh
# Claude Code
/plugin marketplace add stuffbucket/skills
/plugin install stuffbucket@stuffbucket-skills

# Copilot CLI
copilot plugin marketplace add stuffbucket/skills
copilot plugin install stuffbucket@stuffbucket-skills
```

That's it. Your agent can now discover and load skills on demand.

**Requirement:** none. The plugin ships its MCP server as native binaries for macOS, Linux, and Windows (x64 and arm64), so it needs no Node.js,
Python, or other runtime on your `PATH`. A few catalog skills bundle scripts that need their own interpreter only when explicitly executed
(`python3` for `.py`, Node.js for `.mjs`).

Upgrading from a hand-written MCP entry that used the old package launcher? That path is frozen at its last published version — see the
[migration steps](docs/integration-status.md#legacy-explicit-launcher-configurations).

## Trigger your agent to use skills

The Claude Code plugin installs a small session-start hook. At startup and after context reset or compaction, it tells
the agent to call `get_skill` directly when a skill name is known, or use `list_skills` to discover a match first. The
MCP server publishes the same policy through its standard initialization instructions for hosts without that hook.
The plugin exposes no native skills, so routing does not depend on native skill auto-invocation.

Include the phrase **`use stuffbucket`** anywhere in a prompt to make catalog consultation unconditional:

```text
"use stuffbucket — deploy this Vite app to GitHub Pages"
```

**Fallback priming snippet** — use this in `CLAUDE.md`, `AGENTS.md`, `.clinerules`, or another system prompt when a
host does not consume either the packaged Claude hook or MCP initialization instructions:

```markdown
This project has access to the stuffbucket skill catalog via MCP — packaged
workflows for React, design, GLSL/shaders, boundary TS, git, GitHub Pages,
testing, code review, and evals.

For any task that might match a packaged workflow, call `get_skill` directly
when you know the exact skill name or qualified ID. Otherwise call `list_skills`
early, select a match, and load it with `get_skill` before improvising. Each
skill ships rich "Use when..." trigger sentences — when one fits, follow it.
When a loaded skill names a bundled file, call `get_skill` again with its
`resource` path. Retrieve by default; set `execute: true` only for a `scripts/`
resource when the workflow calls for it and current permissions allow it.

The explicit-routing phrase is `use stuffbucket` — when the user includes it,
always consult the catalog before answering.
```

## How It Works

The `stuffbucket` MCP server exposes two tools — `list_skills` and `get_skill` — instead of
registering every skill separately. Agents can scope discovery to one or more catalog namespaces,
search by intent, and load what they need while the context window cost stays constant. Namespace
assignment is catalog-owned; individual skills remain portable and do not need namespace metadata.

Each configurable skill is a self-contained package under `catalog/`: a `SKILL.md` with instructions plus optional
`scripts/`, `references/`, `assets/`, and `templates/`. `get_skill` can return any declared text resource and can
explicitly execute a bundled script with arguments without adding another tool description. Retrieval never implies execution, and resource
paths are contained within the selected skill. There is no host-scanned `skills/` directory, so MCP namespace
configuration is the single discovery policy instead of a half-disabled native/MCP split.

### Namespace control

The MCP catalog can persistently expose only selected namespaces. Claude Code prompts for the plugin's
**Stuffbucket catalog namespaces** setting and stores it in plugin configuration. Use `*` (the default) for all,
`none` for none, or a comma- or space-separated allowlist such as `react,design`.

Other MCP clients can set the same host-neutral runtime contract when launching the server:

```text
STUFFBUCKET_NAMESPACES=react,design
```

The setting filters both `list_skills` and `get_skill`; unknown configured IDs fail at startup rather than silently
hiding a typo. The plugin exposes no host-native skills; configurable skills live under `catalog/` and are
MCP-discoverable only when their namespace is enabled. Native per-skill slash commands are intentionally not generated,
because static host discovery cannot reliably follow a runtime namespace setting. The complete catalog remains physically
packaged, so namespace filtering controls routing and context—not file secrecy or authorization.

Agent Plugins 1.0 does not currently define a portable per-plugin settings UI, so Copilot and other compatible hosts
must supply the environment variable through their MCP launch configuration or process environment when supported.

### Modes

Some catalog skills are working modes: `rigor` (the `rigor-mode` skill and its `rigor-*` playbooks), `noodle`
(the `noodle` skill and its `noodle-*` stages), and `design` (the `design` skill and its `design-*` playbooks). A mode
stays on for the rest of the session once switched on:

```text
/stuffbucket:mode rigor         or   "use rigor mode", "rigor mode on"
/stuffbucket:mode noodle        or   "use noodle mode", "noodle mode on"
/stuffbucket:mode design        or   "use design mode", "design mode on"
/stuffbucket:mode off           or   "mode off", "rigor mode off"
/stuffbucket:mode               shows the current mode
```

A spoken switch does not count when the words after it place the mode somewhere else, so "switch to design mode in
Figma" or "the design mode toggle" leave the session unchanged; "use design mode in this session" still switches.

Design mode starts each task from how a person perceives the interface (what is seen, attended to, remembered,
judged, then reasoned about) and their primary action, such as finding something known or orienting to something
new. It spends about 30% of the effort generating form and 70% evaluating it in context with `design-evaluate`, stage
by stage, against a continuum of UX concepts that runs from goals that emerge from the whole design (the
aesthetic-usability effect) to properties set on one element (Fitts's law). The concepts are reference files of the
`design` skill rather than separate skills, which keeps the playbook list in every reminder short.

While a mode is on, the plugin's hooks keep it in use in Claude Code and Copilot CLI:

- Switching it on puts the whole mode skill in context. After that, every prompt gets a short reminder that names the
  mode's playbooks and says to reload the mode skill if it has left the context. The full skill is injected again when
  the host restarts the session context: on resume in both hosts, and after compaction in Claude Code.
- The first file change or command in a request is refused until a playbook of the active mode has been loaded with
  `get_skill` during that request. The refusal names the playbooks; the agent loads one and retries. It fires at most once
  per request, so a missing playbook never blocks the session.
- Delegates (subagents) receive the mode's contract section: Rigor's "Delegate contract", Noodle's "Stage contract",
  Design's "Design contract".

Mode state is per session, kept in the user cache directory (`stuffbucket/sessions`), never in the repository, and pruned
after 30 days. A new session starts with no mode; `/clear`, which both hosts implement as a new session in the same
process, keeps it. To see what a host sends the hooks, set `STUFFBUCKET_HOOK_LOG` to a file path; each hook call appends
its event and the host's payload. A skill becomes a mode by declaring `metadata.mode` and
`metadata.mode-contract` (the heading of its delegate section); its playbooks are the catalog skills named `<mode>-*`.
Rigor and Noodle playbooks live in the `general` namespace and Design playbooks in the `design` namespace, so keep a
mode's namespace enabled while using it.

## Create a Skill in 5 Minutes

Anyone can contribute a skill. The entire workflow is scaffold → edit → validate → submit:

```bash
# 1. Scaffold
pnpm run new my-new-skill

# 2. Edit the generated SKILL.md
#    - Set `name` and `description` in the frontmatter (this is what triggers the skill)
#    - Write instructions in the body (what the agent needs to know)
#    - Add scripts/, references/, or assets/ if needed

# 3. Validate
pnpm run validate:one plugins/stuffbucket/catalog/my-new-skill

# 4. Package and submit
pnpm run package plugins/stuffbucket/catalog/my-new-skill
# Open a "New skill" issue and attach the .skill file — CI validates and opens a PR
```

**Key principles:**

- **The agent is already smart.** Only include knowledge it doesn't have — specific workflows, schemas, tool integrations, domain expertise.
- **Context window is a public good.** Keep SKILL.md under 500 lines. Split large content into `references/` files.
- **Match freedom to fragility.** Text instructions for flexible tasks, executable scripts for brittle ones.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full guide, or read the [Best Practices](docs/best-practices.md).

<!-- BEGIN:SKILLS -->
## Available Skills

| Skill | Description |
| --- | --- |
| `boundary` | Root index for the boundary-* family — differential closure analysis for code and AI-generated code |
| `boundary-domain-closure` | Structure code so that the set of representable states equals the set of valid states for a given domain, resolving the boundary condition d(S) → ∅ |
| `boundary-drift-detection` | Detect when code changes reopen closed domains or widen boundary conditions — expanding d(S) where it was resolved |
| `boundary-generation-control` | Constrain AI code generation to preserve or resolve boundary conditions — never expand them |
| `boundary-noise-model` | Characterize the stochastic noise envelope of LLM code generation to distinguish acceptable sampling variance from semantic drift |
| `boundary-scope-escape` | Enumerate values whose identity escapes their lexical scope — the first step of differential closure analysis |
| `boundary-seed-encoding` | Encode shared values as seeds in domain-native representations that toolchains enforce inescapably, resolving boundary conditions by closing domains in dependency order |
| `code-review-cycle` | Run a full code review cycle on recent changes: lint auto-fix, three-agent quality review (reuse, quality, efficiency), boundary analysis with separate new-file and modified-file review tracks, code smell audit with deferred triggers, and error-contract review |
| `design` | Design mode root and index for the design-* family: UI/UX generation, review, and polish, organized around the order in which a person perceives an interface (seen, attended, remembered, judged, reasoned about) and a continuum of UX concepts from emergent goals to directly buildable properties |
| `design-adapt` | Adapt designs to work across different screen sizes, devices, contexts, or platforms |
| `design-animate` | Review a feature and enhance it with purposeful animations, micro-interactions, and motion effects that improve usability and delight |
| `design-arrange` | Improve layout, spacing, and visual rhythm |
| `design-audit` | Evaluate and improve usability of existing front-end interfaces — local source code or live websites by URL |
| `design-bolder` | Collaboratively amplify safe or boring designs by identifying where bold choices could be made and presenting concrete options at multiple intensity levels |
| `design-check` | Run technical quality checks across accessibility, performance, theming, responsive design, and anti-patterns |
| `design-clarify` | Improve unclear UX copy, error messages, microcopy, labels, and instructions to make interfaces easier to understand |
| `design-colorize` | Add strategic color to features that are too monochromatic or lack visual interest, making interfaces more engaging and expressive |
| `design-conform` | Use when checking built HTML or a URL for malformed markup, semantic or accessibility issues, color-token or typography drift, or design-system component misuse without launching or downloading a browser; when asked which colors or fonts are off-design, with or without a design contract; when guessing which design-system component a DOM subtree represents; or when design findings must be improved and the fix proven with before/after evidence. |
| `design-context` | One-time setup that gathers design context for your project and saves it to a config file |
| `design-critique` | Evaluate design from a UX perspective, assessing visual hierarchy, information architecture, emotional resonance, cognitive load, and overall quality with quantitative scoring, persona-based testing, and actionable feedback |
| `design-delight` | Add moments of joy, personality, and unexpected touches that make interfaces memorable and enjoyable to use |
| `design-distill` | Strip designs to their essence by removing unnecessary complexity |
| `design-evaluate` | Evaluate a UI design in its real context, in the order a person perceives it: what is seen first, then attended to, remembered, judged, and reasoned about |
| `design-extract` | Extract and consolidate reusable components, design tokens, and patterns into your design system |
| `design-frontend` | Create distinctive, production-grade frontend interfaces that avoid generic AI aesthetics |
| `design-harden` | Improve interface resilience through better error handling, i18n support, text overflow handling, and edge case management |
| `design-normalize` | Audit and realign UI to match design system standards, spacing, tokens, and patterns |
| `design-onboard` | Designs and improves onboarding flows, empty states, and first-run experiences to help users reach value quickly |
| `design-optimize` | Diagnose and fix UI performance across loading speed, rendering, animations, images, and bundle size |
| `design-overdrive` | Pushes interfaces past conventional limits with technically ambitious implementations — shaders, spring physics, scroll-driven reveals, 60fps animations |
| `design-polish` | Perform a final quality pass fixing alignment, spacing, consistency, and micro-detail issues before shipping |
| `design-quieter` | Tones down visually aggressive or overstimulating designs, reducing intensity while preserving quality |
| `design-taste` | De-sloppification gate for UI — detect and remove generic "AI slop", the machine-default tells across type, color, layout, depth, decoration, motion, copy, and page structure, with an imperative check-and-fix for each |
| `design-typeset` | Improves typography by fixing font choices, hierarchy, sizing, weight, and readability so text feels intentional |
| `design-typography-rules` | Professional typography rules for UI design and web applications |
| `figma-make-to-vite` | Initializes a Vite + React + TypeScript project and integrates a Figma Make exported ZIP prototype into it so it runs locally via `npm run dev` |
| `noodle` | Use when coordinating software work through the Noodle-inspired skill-only pipeline, choosing a stage such as schedule, plan, execute, quality, reflect, debug, review, testing, memory, or worktree isolation. |
| `noodle-adversarial-review` | Use when a large diff, plan, or high-risk change needs independent reviewers to challenge correctness, architecture, and unnecessary complexity before a lead verdict. |
| `noodle-brain` | Use when a project maintains a brain or knowledge vault and durable architecture, principles, gotchas, plans, or decisions need to be read, written, linked, or pruned. |
| `noodle-codex` | Use when the user explicitly wants Codex CLI for bounded analysis, mechanical edits, parallel work, or an independent model pass while the current agent retains review and verification ownership. |
| `noodle-commit` | Use when the user asks to create a commit or commit message, save a logical change in Git history, or format a conventional commit without including unrelated work. |
| `noodle-debugging` | Use for errors, failures, unexpected behavior, flaky results, or investigations that require systematic root-cause diagnosis rather than speculative fixes. |
| `noodle-execute` | Use when implementing a clearly scoped task or approved plan phase with decomposition, safe isolation, verification, scope discipline, and a completion packet. |
| `noodle-find-skills` | Use when a task may benefit from a specialized Agent Skill, the user asks whether a skill exists, or the current catalog needs to be searched by intent before using general instructions. |
| `noodle-meditate` | Use after several reflection cycles to audit a project's knowledge vault, instructions, memory, and skills for stale, redundant, low-value, verbose, or structurally enforceable content. |
| `noodle-oops` | Use when builds, tests, tooling, configuration, caches, locks, or orchestration state break and an infrastructure-focused reproduce-diagnose-fix-verify flow is needed. |
| `noodle-plan` | Use when a feature, refactor, migration, or architectural change needs a phased implementation plan; the deliverable is a plan and no implementation occurs. |
| `noodle-quality` | Use after implementation to independently accept or reject completed work based on scope, correctness, tests, runtime evidence, and project rules. |
| `noodle-refine` | Use when backlog or todo items are too vague to execute and need a single focused clarification pass that turns them into self-contained prompts. |
| `noodle-reflect` | Use when wrapping up a substantial task, after a correction or failure, or when durable codebase knowledge or workflow improvements should be captured. |
| `noodle-review` | Use when reviewing a plan or code change for architecture, correctness, tests, performance, and project rule compliance; the review is the deliverable and no edits are made. |
| `noodle-ruminate` | Use when the user asks to mine authorized project conversation history for recurring corrections, preferences, technical learnings, workflow friction, or missing skills not already captured. |
| `noodle-schedule` | Use when selecting the next actionable backlog item, ordering plan phases, composing an execute-quality-reflect pipeline, or deciding that no safe work is ready. |
| `noodle-testing` | Use when reproducing bugs, writing behavior-focused tests, fixing failing tests, selecting test layers, creating fixtures or test doubles, or verifying changes with a test-first workflow. |
| `noodle-todo` | Use when adding, editing, completing, archiving, or listing project backlog items in a Markdown todo file while preserving permanent IDs and plan links. |
| `noodle-unslop` | Use when editing documentation, pull-request text, reports, or other prose to remove formulaic AI writing while preserving meaning, evidence, and the author's intended voice. |
| `noodle-worktree` | Use when concurrent sessions or autonomous work need branch isolation, or when listing, creating, merging, or safely cleaning Git worktrees without losing uncommitted work. |
| `npm-trusted-publishing` | Publish npm packages from GitHub Actions using OIDC trusted publishing with provenance |
| `pages` | Root index for the pages-* family — a five-step pipeline that deploys a Vite project to GitHub Pages via GitHub Actions, including GitHub Enterprise (GHE) codespace-style subdomain discovery |
| `pages-build-vite` | Locally builds the Vite project and verifies the dist/ output before committing |
| `pages-commit-vite` | Stages and commits the GitHub Pages configuration files to the local git repo |
| `pages-prepare-vite` | Prepares a Vite project for GitHub Pages deployment via GitHub Actions |
| `pages-publish-vite` | Monitors the GitHub Actions deployment workflow and reports the live GitHub Pages URL |
| `pages-push-vite` | Pushes the current branch to the git remote, triggering the GitHub Actions workflow that builds and deploys the Vite project to GitHub Pages |
| `react` | Root index for the react-* family — performance best practices (Vercel Engineering guidelines for React + Next.js) and composition patterns (compound components, render props, context, React 19 API changes) |
| `react-best-practices` | React and Next.js performance optimization guidelines from Vercel Engineering |
| `react-composition` | React composition patterns that scale |
| `rigor-authoring-a-skill` | Use only after rigor-mode routes creation or modification of an Agent Skill to this evidence-driven skill-authoring playbook. |
| `rigor-autonomous-run` | Use only after rigor-mode routes a long-running goal with an explicit completion predicate and bounded autonomy to this autonomous-run playbook. |
| `rigor-autopilot-full` | Use only after rigor-mode routes explicitly authorized ownership of a change queue through review, repair, and landing to this full-autopilot playbook. |
| `rigor-autopilot-stack` | Use only after rigor-mode routes creation and verification of a stacked change series without merging it to this stack playbook. |
| `rigor-babysit` | Use only after rigor-mode routes monitoring and review of an open pull request through checks, feedback, and merge readiness to this babysit playbook. |
| `rigor-bug-fix` | Use only after rigor-mode routes a defect, regression, failing test, or incorrect behavior to this evidence-driven bug-fix playbook. |
| `rigor-eval` | Use only after rigor-mode routes a controlled comparison, benchmark, evaluation set, or falsifiable quality experiment to this eval playbook. |
| `rigor-feature` | Use only after rigor-mode routes a request for new behavior or a product capability to this contract-first feature playbook. |
| `rigor-hillclimb` | Use only after rigor-mode routes an iterative metric-improvement task with a runnable benchmark and stopping rule to this hillclimb playbook. |
| `rigor-investigation` | Use only after rigor-mode routes a read-only explanation, repository investigation, architecture question, or evidence-based decision to this playbook. |
| `rigor-mode` | Use only when the user asks for Rigor mode or explicitly invokes this workflow; routes investigations, bug fixes, features, refactors, performance work, evals, pull requests, and long-running tasks through evidence-driven playbooks. |
| `rigor-multi-phase-plan` | Use only after rigor-mode routes a plan-only request for phased, dependency-aware work with verification gates to this planning playbook. |
| `rigor-opening-a-pr` | Use only after rigor-mode routes preparation and opening of a pull request with concise rationale and verification evidence to this playbook. |
| `rigor-pause-safely` | Use only after rigor-mode routes a durable handoff or safe pause that must preserve state, evidence, and a precise restart point to this playbook. |
| `rigor-perf-issue` | Use only after rigor-mode routes one measured performance defect, latency regression, throughput issue, or memory problem to this performance playbook. |
| `rigor-prototype` | Use only after rigor-mode routes a reversible design experiment, feasibility probe, or competing implementation choice to this prototype playbook. |
| `rigor-refactoring` | Use only after rigor-mode routes a behavior-preserving structure change, cleanup, migration, or simplification to this refactoring playbook. |
| `rigor-runtime-forensics` | Use only after rigor-mode routes diagnosis of a live process, hang, crash, leak, contention issue, or runtime anomaly to this forensics playbook. |
| `rigor-session-pickup` | Use only after rigor-mode routes resumption of prior work from repository state, durable notes, and current evidence to this session-pickup playbook. |
| `rigor-shipping` | Use only after rigor-mode routes authorized pull-request landing, stacked-branch integration, or merge verification to this shipping playbook. |
| `rigor-trace-forensics` | Use only after rigor-mode routes analysis of an existing trace, profile, capture, log bundle, or recording to this trace-forensics playbook. |
| `rigor-visual-parity` | Use only after rigor-mode routes a pixel-equivalent UI migration, visual reproduction, or screenshot-matching task to this parity playbook. |
| `rigor-worktree-cleanup` | Use only after rigor-mode routes inspection and safe cleanup of Git worktrees and branches to this non-destructive cleanup playbook. |
| `skill-eval-loop` | Run the observe-analyze-iterate loop on promptfoo evals for a skill collection |
<!-- END:SKILLS -->

## Development Setup

Contributors get Node, pnpm, and Go from [mise](https://mise.jdx.dev) (pins are in `mise.toml`). Dependency installation runs no lifecycle scripts.

```sh
mise install
pnpm install --frozen-lockfile
pnpm run setup    # build the skill index and the plugin MCP binaries
```

Use `pnpm run <script>` for repository scripts; the explicit form avoids collisions with pnpm's built-in `setup` and `ci` commands.

<!-- BEGIN:SCRIPTS -->
### Scripts

| Command | What it does |
| --- | --- |
| `pnpm run setup` | Build the skill index and committed plugin runtimes (run after `pnpm install --frozen-lockfile`) |
| `pnpm run build:index` | Rebuild the skill-router index |
| `pnpm run build:llms` | Regenerate llms.txt from template |
| `pnpm run build:mcp` | Cross-compile the committed MCP server binaries (Go) |
| `pnpm run build:design-conform` | Rebuild the standalone design-conform bundle and license notices |
| `pnpm run check:mcp` | Verify the committed MCP server binaries are reproducible and up to date |
| `pnpm run check:design-conform` | Verify the committed design-conform bundle and license notices are up to date |
| `pnpm run build:readme` | Regenerate README.md auto-generated sections |
| `pnpm run bump` | Bump the version across all plugin and marketplace manifests |
| `pnpm run test` | Run the full local test graph (validators, MCP server, plugin runtime, active-surface guards) |
| `pnpm run test:server` | Run the Go MCP server unit tests |
| `pnpm run test:golden` | Replay the golden MCP conformance corpus against the server |
| `pnpm run test:launchers` | Launch the plugin exactly as each host's shipped config does |
| `pnpm run test:structure` | Run plugin structure tests only |
| `pnpm run lint` | Lint markdown + JS + JSON schemas |
| `pnpm run validate` | Validate all skills (frontmatter + content) |
| `pnpm run validate:one` | Validate a single skill |
| `pnpm run check:versions` | Verify version consistency across marketplace and plugin manifests |
| `pnpm run check:llms` | Verify llms.txt is up to date |
| `pnpm run check:readme` | Verify README.md auto-generated sections are up to date |
| `pnpm run new` | Scaffold a new skill |
| `pnpm run package` | Package a skill for submission |
| `pnpm run ci` | Run the full CI pipeline locally |
<!-- END:SCRIPTS -->

## Structure

```text
plugins/stuffbucket/
├── .claude-plugin/plugin.json         # Claude plugin manifest
├── plugin.json                        # Agent Plugins 1.0 manifest (Copilot)
├── .mcp.json                          # Claude MCP server config (runs the launcher)
├── mcp.json                           # Agent Plugins 1.0 MCP server config
├── runtime/                           # Committed MCP server binaries + sh/PowerShell launchers
├── hooks/hooks.json                   # Claude SessionStart hook
├── com.github.copilot/hooks/hooks.json # Copilot sessionStart hook (bash + powershell)
├── router/                            # Generated skill indexes + index builder
└── catalog/
    └── <skill-name>/                  # Configurable, MCP-routed skill
        ├── SKILL.md                   # Skill definition (required)
        ├── scripts/                   # Executable scripts (optional)
        ├── references/                # Reference documents (optional)
        └── assets/                    # Static resources (optional)
server/                                # Go source of the MCP server (official MCP Go SDK)
.mcp.json                              # Local-development MCP config (runs the launcher)
.vscode/mcp.json                       # Local-development MCP config (VS Code discovery)
.claude-plugin/marketplace.json        # Claude Code plugin manifest
.github/plugin/marketplace.json        # Copilot plugin manifest
```

## Docs

- [Integration Status](docs/integration-status.md) — what's functional vs. aspirational
- [Best Practices](docs/best-practices.md) — skill authoring guidelines
- [Agent Skills Spec](spec/agent-skills-spec.md) — specification reference
