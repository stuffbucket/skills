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
"use stuffbucket — set up a Tauri app with a custom titlebar"
```

**Fallback priming snippet** — use this in `CLAUDE.md`, `AGENTS.md`, `.clinerules`, or another system prompt when a
host does not consume either the packaged Claude hook or MCP initialization instructions:

```markdown
This project has access to the stuffbucket skill catalog via MCP — packaged
workflows for Tauri, React, design, GLSL/shaders, boundary TS, git, GitHub
Pages, Azure, Docker, code review, and evals.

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

Some catalog skills are working modes: `poteto` (the `poteto-mode` skill and its `poteto-*` playbooks) and `noodle`
(the `noodle` skill and its `noodle-*` stages). A mode stays on for the rest of the session once switched on:

```text
/stuffbucket:mode poteto        or   "use poteto mode", "poteto mode on"
/stuffbucket:mode noodle        or   "use noodle mode", "noodle mode on"
/stuffbucket:mode off           or   "mode off", "poteto mode off"
/stuffbucket:mode               shows the current mode
```

While a mode is on, the plugin's hooks keep it in use in Claude Code and Copilot CLI:

- Switching it on puts the whole mode skill in context. After that, every prompt gets a short reminder that names the
  mode's playbooks and says to reload the mode skill if it has left the context. The full skill is injected again when
  the host restarts the session context: on resume in both hosts, and after compaction in Claude Code.
- The first file change or command in a request is refused until a playbook of the active mode has been loaded with
  `get_skill` during that request. The refusal names the playbooks; the agent loads one and retries. It fires at most once
  per request, so a missing playbook never blocks the session.
- Delegates (subagents) receive the mode's contract section: Poteto's "Delegate contract", Noodle's "Stage contract".

Mode state is per session, kept in the user cache directory (`stuffbucket/sessions`), never in the repository, and pruned
after 30 days. A new session starts with no mode; `/clear`, which both hosts implement as a new session in the same
process, keeps it. To see what a host sends the hooks, set `STUFFBUCKET_HOOK_LOG` to a file path; each hook call appends
its event and the host's payload. A skill becomes a mode by declaring `metadata.mode` and
`metadata.mode-contract` (the heading of its delegate section); its playbooks are the catalog skills named `<mode>-*`.
Mode playbooks live in the `general` namespace, so keep that namespace enabled while using a mode.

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

**Key principles** (from the [skill-creator guide](plugins/stuffbucket/catalog/skill-creator/SKILL.md)):

- **The agent is already smart.** Only include knowledge it doesn't have — specific workflows, schemas, tool integrations, domain expertise.
- **Context window is a public good.** Keep SKILL.md under 500 lines. Split large content into `references/` files.
- **Match freedom to fragility.** Text instructions for flexible tasks, executable scripts for brittle ones.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full guide, or read the [Best Practices](docs/best-practices.md).

<!-- BEGIN:SKILLS -->
## Available Skills

| Skill | Description |
| --- | --- |
| `azure-cli-setup` | Install and configure Azure CLI on macOS for local development |
| `boundary` | Root index for the boundary-* family — differential closure analysis for code and AI-generated code |
| `boundary-domain-closure` | Structure code so that the set of representable states equals the set of valid states for a given domain, resolving the boundary condition d(S) → ∅ |
| `boundary-drift-detection` | Detect when code changes reopen closed domains or widen boundary conditions — expanding d(S) where it was resolved |
| `boundary-generation-control` | Constrain AI code generation to preserve or resolve boundary conditions — never expand them |
| `boundary-noise-model` | Characterize the stochastic noise envelope of LLM code generation to distinguish acceptable sampling variance from semantic drift |
| `boundary-scope-escape` | Enumerate values whose identity escapes their lexical scope — the first step of differential closure analysis |
| `boundary-seed-encoding` | Encode shared values as seeds in domain-native representations that toolchains enforce inescapably, resolving boundary conditions by closing domains in dependency order |
| `code-analysis-skill` | A skill for analyzing code quality, identifying patterns, and suggesting improvements |
| `code-review-cycle` | Run a full code review cycle on recent changes: lint auto-fix, three-agent quality review (reuse, quality, efficiency), boundary analysis with separate new-file and modified-file review tracks, code smell audit with deferred triggers, and error-contract review |
| `colima-docker-setup` | Set up Docker, docker compose, and docker buildx on macOS using Colima |
| `design` | Root index for the design-* family — UI/UX design review, refinement, and production polish across foundation (project context, design system, frontend scaffolding), visual treatment (color, typography, layout, motion), UX content and flow (clarity, onboarding, adaptation), and review/quality (audit, critique, check, polish, harden) |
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
| `file-management-skill` | A skill for managing files and directories in a project |
| `ghostty-config` | Configure and optimize Ghostty terminal for any machine |
| `git-workflow-skill` | Git operations and workflows |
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
| `noodle-testing` | Use when reproducing bugs, writing behavior-focused tests, selecting test layers, creating fixtures, or verifying changes with a test-first workflow. |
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
| `poteto-authoring-a-skill` | Use only after poteto-mode routes creation or modification of an Agent Skill to this evidence-driven skill-authoring playbook. |
| `poteto-autonomous-run` | Use only after poteto-mode routes a long-running goal with an explicit completion predicate and bounded autonomy to this autonomous-run playbook. |
| `poteto-autopilot-full` | Use only after poteto-mode routes explicitly authorized ownership of a change queue through review, repair, and landing to this full-autopilot playbook. |
| `poteto-autopilot-stack` | Use only after poteto-mode routes creation and verification of a stacked change series without merging it to this stack playbook. |
| `poteto-babysit` | Use only after poteto-mode routes monitoring and review of an open pull request through checks, feedback, and merge readiness to this babysit playbook. |
| `poteto-bug-fix` | Use only after poteto-mode routes a defect, regression, failing test, or incorrect behavior to this evidence-driven bug-fix playbook. |
| `poteto-eval` | Use only after poteto-mode routes a controlled comparison, benchmark, evaluation set, or falsifiable quality experiment to this eval playbook. |
| `poteto-feature` | Use only after poteto-mode routes a request for new behavior or a product capability to this contract-first feature playbook. |
| `poteto-hillclimb` | Use only after poteto-mode routes an iterative metric-improvement task with a runnable benchmark and stopping rule to this hillclimb playbook. |
| `poteto-investigation` | Use only after poteto-mode routes a read-only explanation, repository investigation, architecture question, or evidence-based decision to this playbook. |
| `poteto-mode` | Use only when the user asks for Poteto mode, Poteto's working style, or explicitly invokes this workflow; routes investigations, bug fixes, features, refactors, performance work, evals, pull requests, and long-running tasks through evidence-driven playbooks. |
| `poteto-multi-phase-plan` | Use only after poteto-mode routes a plan-only request for phased, dependency-aware work with verification gates to this planning playbook. |
| `poteto-opening-a-pr` | Use only after poteto-mode routes preparation and opening of a pull request with concise rationale and verification evidence to this playbook. |
| `poteto-pause-safely` | Use only after poteto-mode routes a durable handoff or safe pause that must preserve state, evidence, and a precise restart point to this playbook. |
| `poteto-perf-issue` | Use only after poteto-mode routes one measured performance defect, latency regression, throughput issue, or memory problem to this performance playbook. |
| `poteto-prototype` | Use only after poteto-mode routes a reversible design experiment, feasibility probe, or competing implementation choice to this prototype playbook. |
| `poteto-refactoring` | Use only after poteto-mode routes a behavior-preserving structure change, cleanup, migration, or simplification to this refactoring playbook. |
| `poteto-runtime-forensics` | Use only after poteto-mode routes diagnosis of a live process, hang, crash, leak, contention issue, or runtime anomaly to this forensics playbook. |
| `poteto-session-pickup` | Use only after poteto-mode routes resumption of prior work from repository state, durable notes, and current evidence to this session-pickup playbook. |
| `poteto-shipping` | Use only after poteto-mode routes authorized pull-request landing, stacked-branch integration, or merge verification to this shipping playbook. |
| `poteto-trace-forensics` | Use only after poteto-mode routes analysis of an existing trace, profile, capture, log bundle, or recording to this trace-forensics playbook. |
| `poteto-visual-parity` | Use only after poteto-mode routes a pixel-equivalent UI migration, visual reproduction, or screenshot-matching task to this parity playbook. |
| `poteto-worktree-cleanup` | Use only after poteto-mode routes inspection and safe cleanup of Git worktrees and branches to this non-destructive cleanup playbook. |
| `react` | Root index for the react-* family — performance best practices (Vercel Engineering guidelines for React + Next.js) and composition patterns (compound components, render props, context, React 19 API changes) |
| `react-best-practices` | React and Next.js performance optimization guidelines from Vercel Engineering |
| `react-composition` | React composition patterns that scale |
| `skill-creator` | Guide for creating effective skills |
| `skill-eval-loop` | Run the observe-analyze-iterate loop on promptfoo evals for a skill collection |
| `tauri` | Root index for Tauri v2 (desktop + mobile apps from a Rust core and a WebView frontend) — setup, architecture, commands, events, plugins, security, bundling, sidecars, windows, tray/menu, updater, plugin authoring, debug/test |
| `tauri-architecture` | Use when reasoning about Tauri v2 internals — process boundaries (Core vs WebView), the IPC channel, binary-size tradeoffs, or deciding between commands/events/raw IPC for a given feature. |
| `tauri-architecture-ipc-internals` | Use when reasoning about how Tauri v2's `invoke()` actually crosses the process boundary — the postMessage bridge, `__TAURI_INTERNALS__`, request/response correlation, JSON vs raw-byte vs `Channel` serialization, sync-stringify cost, throughput limits (~1k JSON commands/sec/WebView), and when to bypass the JSON path with raw IPC. |
| `tauri-architecture-isolation-pattern` | Use when enabling Tauri v2's Isolation pattern — configuring `app.security.pattern: { use: "isolation", options: { dir } }`, authoring the sandboxed iframe app with `__TAURI_ISOLATION_HOOK__`, understanding the AES-GCM rewriting of IPC payloads, what XSS-class attacks it mitigates (and what Core-side bugs it does not), the one-isolation-app-per-Tauri-app constraint, and the Windows ESM-in-sandboxed-iframe caveat. |
| `tauri-architecture-size-optimization` | Use when shrinking a Tauri v2 release binary — tuning the Cargo release profile (`opt-level`, `lto`, `codegen-units`, `panic`, `strip`), enabling `build.removeUnusedCommands`, pruning default features on `tauri` and plugin crates, frontend tree-shaking via Vite `manualChunks` and dynamic imports, optional UPX compression with its platform caveats, and measuring with `cargo bloat` and `du`. |
| `tauri-bundling` | Use when packaging a Tauri v2 app for release — building per-OS installers (dmg, msi, nsis, appimage, deb, rpm), code signing (macOS notarization + Apple Developer ID, Windows Authenticode, Linux AppImage signing), store submission (App Store, MS Store, Google Play), or wiring a GitHub Actions release pipeline. |
| `tauri-bundling-github-actions` | Use when wiring a production GitHub Actions release pipeline for a Tauri v2 app — `tauri-apps/tauri-action@v0` matrix across `macos-latest` (Apple Silicon) / `macos-13` (Intel) / `windows-latest` / `ubuntu-22.04` / `ubuntu-22.04-arm`, declaring per-platform signing secrets (Apple notarization, Windows code-sign, Linux GPG, updater Ed25519, MS Store), tag-triggered vs manual `workflow_dispatch`, draft-release-then-publish, conditional updater artifact generation, and caching cargo + node_modules. |
| `tauri-bundling-linux-packaging` | Use when packaging a Tauri v2 app for Linux distribution — choosing between AppImage (portable, GPG-signed), deb (Debian/Ubuntu apt repos with postinst hooks), rpm (Fedora/RHEL with GPG signing via `TAURI_SIGNING_RPM_KEY`), Flatpak (Flathub submission), Snap (Snap Store), and an AUR PKGBUILD; picking the glibc baseline (build on Ubuntu 22.04 / Debian 12 for max compatibility); and deciding which format to ship for which audience. |
| `tauri-bundling-macos-signing` | Use when signing and notarizing a Tauri v2 macOS build for distribution outside the Mac App Store — provisioning a Developer ID Application cert, wiring `APPLE_SIGNING_IDENTITY` (or base64 `APPLE_CERTIFICATE` for CI), authoring hardened-runtime entitlements, choosing notarytool API-key vs Apple-ID auth, stapling the ticket, producing a universal-binary `.app`, and the parallel App Store Connect path (Apple Distribution cert + `.pkg` via `productbuild`). |
| `tauri-bundling-mobile-stores` | Use when submitting a Tauri v2 mobile build to the iOS App Store or Google Play — `tauri ios build --export-method app-store-connect` with Apple Distribution cert + provisioning profile, uploading via `xcrun altool` (or Transporter / TestFlight); `tauri android build -- --aab` with a `keystore.properties`-driven Gradle signingConfig, AAB vs APK choice, the first-upload-must-be-manual Play Console gotcha, and Play Integrity setup. |
| `tauri-bundling-windows-signing` | Use when signing a Tauri v2 Windows installer (MSI or NSIS) for SmartScreen reputation and trusted-installer UX — provisioning a code-signing cert (PFX, Azure Key Vault via relic, or Azure Trusted Signing), wiring `WINDOWS_CERTIFICATE` (base64 PFX) + `WINDOWS_CERTIFICATE_PASSWORD` env vars or a custom `signCommand`, choosing MSI vs NSIS, picking the right WebView2 install mode, warming up SmartScreen reputation, and submitting to the Microsoft Store. |
| `tauri-commands` | Use when wiring JavaScript→Rust calls in a Tauri v2 app — defining `#[tauri::command]` handlers, passing args, returning values/errors, async commands, accessing app state or the AppHandle, or registering commands in the invoke_handler. |
| `tauri-commands-async-patterns` | Use when writing async Tauri v2 commands — deciding when a command should be `async fn`, spawning background tasks that outlive the command via `tokio::spawn` + cloned `AppHandle`, cancellable long-running work with `tokio::select!` + `CancellationToken`, streaming progress via `Channel` instead of polling, and avoiding deadlock anti-patterns (std-mutex across `.await`, holding guards across awaits). |
| `tauri-commands-error-handling` | Use when designing production error handling for Tauri v2 commands — `thiserror` enums, manual `Serialize` impls emitting `{ kind, message }` for JS discriminated unions, `Result` returns, `?` propagation, panic safety at the IPC boundary, structured logging via `tracing`, and a typed `CommandError` union with exhaustiveness on the JS side. |
| `tauri-commands-state-injection` | Use when wiring managed state into Tauri v2 commands — registering state with `app.manage()` in `setup`, accessing it via `State`, async state with `tokio::sync::Mutex` (never std::sync::Mutex across `.await`), interior mutability (`Arc`, `RwLock`, `parking_lot`), `AppHandle::state::T()` outside commands, or composing multiple state types. |
| `tauri-debug-test` | Use when debugging or testing a Tauri v2 app — enabling devtools in production builds, attaching VS Code/RustRover/lldb to the Rust process, viewing Rust logs, running WebDriver e2e tests, or mocking `invoke()` calls in unit tests. |
| `tauri-debug-test-devtools-production` | Use when you need the WebView inspector in a shipped Tauri v2 build — `tauri build --debug` to keep the dev console enabled, the `devtools` Cargo feature on the `tauri` crate for opt-in release builds, programmatic `window.open_devtools()` behind a `#[cfg(feature = "devtools")]` shortcut, the **macOS App Store ban** (private API — strip the feature before submitting), `tauri-plugin-log` for routing logs to webview console + stdout + file, `RUST_LOG`/`RUST_BACKTRACE`, and the Chrome-DevTools-Protocol gap on macOS WKWebView vs Linux/Windows. |
| `tauri-debug-test-mock-ipc` | Use when unit-testing the frontend of a Tauri v2 app under jsdom/happy-dom — intercepting `invoke()` calls with `mockIPC`, faking multiple windows with `mockWindows`, spying on `__TAURI_INTERNALS__.invoke` for call-count assertions, simulating Rust→JS events with `shouldMockEvents` (Tauri 2.7+), wiring `clearMocks()` into `afterEach`, polyfilling `globalThis.crypto.subtle` under jsdom, and the Vitest-vs-bun-test compatibility notes. |
| `tauri-debug-test-webdriver-e2e` | Use when adding end-to-end tests to a Tauri v2 app via WebDriver — installing `tauri-driver` (cargo install), the Linux `WebKitWebDriver` + `xvfb-run` headless setup, the Windows `msedgedriver` version-must-match-Edge dance via `msedgedriver-tool`, the macOS-desktop gap (no WKWebView driver), WebdriverIO vs Selenium config (`capabilities: [{ 'tauri:options': { application } }]`, port 4444), spawning `tauri-driver` from `beforeSession`/`before` and killing it on shutdown, and the GitHub Actions matrix that runs the suite headless on `ubuntu-latest` + `windows-latest`. |
| `tauri-events` | Use when pushing data from Rust to JS in a Tauri v2 app — global events with `emit`/`listen`, targeted events with `emit_to`, streaming via `Channel`, or deciding between events and command return values for a feature. |
| `tauri-events-channels-streaming` | Use when streaming data from Rust to JS in a Tauri v2 app with `tauri::ipc::Channel` — download/upload progress, child-process tail, long-running parsers, or any single-consumer ordered stream |
| `tauri-events-targeted-emit` | Use when an event in a Tauri v2 app should reach only some windows/webviews — `emit_to` for one or many labels, `emit_filter` for predicate-based routing, and the JS-side `listen` / `listenAny` / `target` distinction |
| `tauri-plugin-dev` | Use when authoring a custom Tauri v2 plugin — scaffolding the crate (`tauri plugin new`), exposing commands, declaring permissions with auto-generated manifest, providing a JS API package, and handling mobile platform code (Swift/Kotlin) if needed. |
| `tauri-plugin-dev-guest-js` | Use when authoring the npm-package half of a Tauri v2 plugin — the `guest-js/index.ts` exporting friendly wrappers around `invoke('plugin:my-plugin/cmd_name', args)`, typed `Channel` streaming wrappers, `addPluginListener('plugin-name', 'event-name', cb)` for native-emitted events, the `package.json` `exports` map for dual ESM/CJS, bundling with `tsup` or `rollup`, lockstep versioning with the Rust crate, and the publish workflow. |
| `tauri-plugin-dev-mobile-bridges` | Use when adding iOS (Swift) or Android (Kotlin) native code to a Tauri v2 plugin — `tauri plugin android add` / `ios add` scaffolds, the `@TauriPlugin` Kotlin class with `@Command` methods, the Swift `Plugin` subclass with `@objc func cmd(_ invoke: Invoke)`, marshaling args via `@InvokeArg` / `Decodable`, calling native code from Rust with `PluginHandle::run_mobile_plugin("methodName", payload)`, the `checkPermissions` / `requestPermissions` UX, and debugging the native side in Xcode / Android Studio. |
| `tauri-plugin-dev-permissions-manifest` | Use when wiring the `permissions/` directory and autogenerated manifest of a Tauri v2 plugin — writing `build.rs` with `tauri_plugin::Builder::new(COMMANDS).build()`, the per-command `permissions/autogenerated/commands/*.toml` files, hand-written `permissions/default.toml` for the `plugin:default` set, permission sets that compose multiple `allow-*` entries, platform-specific manifest entries, and a `schemars::JsonSchema` scope struct so capability files get IDE autocomplete. |
| `tauri-plugins` | Use when adding an official Tauri v2 plugin — picking the right plugin (fs/dialog/shell/http/store/notification/clipboard/global-shortcut/logging/os/opener/process/single-instance/autostart/deep-link/sql/websocket/upload/stronghold/cli), installing it (Cargo + npm), registering it in Rust, and granting the required capability permissions. |
| `tauri-plugins-deep-link` | Use when registering custom URL schemes or universal/app links for a Tauri v2 app — schema declaration in `tauri.conf.json` under `plugins.deep-link`, iOS Associated Domains, Android ``intent-filter`` entries, `onOpenUrl` + `getCurrent` in JS, runtime `register()` on Linux/Windows, pairing with `tauri-plugin-single-instance` so a second launch routes the URL to the existing window, and dev-time testing per OS. |
| `tauri-plugins-dialog` | Use when showing native pickers or modal dialogs in a Tauri v2 app — `open()` / `save()` for files, `message()` / `ask()` / `confirm()` for prompts, multi-select, directory mode, file-type filters, the `dialog:allow-open` / `dialog:allow-save` / `dialog:allow-message` / `dialog:allow-ask` / `dialog:allow-confirm` permissions, and the `blocking_` vs async variants in Rust. |
| `tauri-plugins-fs` | Use when reading/writing files or directories from a Tauri v2 app — `@tauri-apps/plugin-fs` install, scope objects with `$HOME`/`$APPDATA`/`$RESOURCE` placeholders, the `fs:allow-*` permission identifiers (`fs:allow-read-text-file`, `fs:allow-write-binary-file`, `fs:scope`), `BaseDirectory` enum, `watch()` / `watchImmediate()` (needs `watch` feature), and the `requireLiteralLeadingDot` Unix dotfile gotcha. |
| `tauri-plugins-http` | Use when making HTTP requests from a Tauri v2 frontend — `fetch()` from `@tauri-apps/plugin-http`, the URL-pattern + method allowlist scope, why this exists (CORS bypass, no preflight, custom headers, proxy support), streaming responses, the `http:default` and per-method permissions, and when to use it instead of browser `fetch`. |
| `tauri-plugins-notification` | Use when sending native OS notifications from a Tauri v2 app — `sendNotification()`, the `isPermissionGranted()` / `requestPermission()` flow (mandatory on macOS first call), Android notification channels, mobile actions / inputs via `registerActionTypes()` + `onAction()`, attachments, custom icons/sounds, and the `notification:default` permission. |
| `tauri-plugins-shell` | Use when running an external command, spawning a sidecar, or opening a URL/file from a Tauri v2 app — `Command.create()` vs `Command.sidecar()`, `spawn`/`output`/`kill`/`write`, the `shell:allow-execute` scope with regex arg validators, `shell:allow-spawn`, `shell:allow-kill`, and the move from deprecated `shell.open()` to the modern `@tauri-apps/plugin-opener` (`openUrl` / `openPath` / `revealItemInDir`). |
| `tauri-plugins-sql` | Use when wiring a real database into a Tauri v2 app — SQLite / MySQL / Postgres via `sqlx`, `Database.load("sqlite:db.sqlite")`, `execute()` vs `select()`, the per-DB placeholder syntax (`<!-- BEGIN:SKILLS -->` for SQLite/Postgres, `?` for MySQL), migrations registered in Rust with `Builder::default().add_migrations(...)`, the `sqlite-bundled` Cargo feature, and mobile considerations. |
| `tauri-plugins-store` | Use when persisting key-value settings or small JSON state in a Tauri v2 app — `Store::load(app, "settings.json")` / `app.store(...)` in Rust, `load()`/`get()`/`set()`/`save()`/`has()`/`delete()`/`clear()` in JS, `autoSave` debounce, file location under `app_data_dir`, the JSON-only constraint, and when to reach for `tauri-plugin-sql` instead. |
| `tauri-security` | Use when configuring Tauri v2 access control — writing capability files, granting plugin permissions, scoping filesystem/shell/http access, debugging "not allowed" errors, or hardening CSP/asset protocol/http headers. |
| `tauri-security-asset-protocol` | Use when serving local files into a Tauri v2 WebView — enabling `app.security.assetProtocol`, scoping which paths it exposes, using `convertFileSrc` to produce `asset://` / `https://asset.localhost` URLs, the matching CSP `img-src`/`media-src` directives, persisting user-picked paths with `tauri-plugin-persisted-scope` (`protocol-asset` feature), and choosing the asset protocol over base64-via-command for performance. |
| `tauri-security-capabilities-authoring` | Use when hand-writing Tauri v2 capability JSON files — choosing identifiers, matching windows/webviews by label (never title), filtering by platform, distinguishing `local` vs `remote.urls`, merging multiple capability files with set-union semantics, naming platform-specific files (`-android.json`, `-ios.json`, `-desktop.json`), and understanding how `tauri build` validates them. |
| `tauri-security-csp` | Use when setting a Content-Security-Policy in a Tauri v2 app — configuring `app.security.csp` and `app.security.devCsp`, the Tauri-specific directives (`ipc:`, `http://ipc.localhost`, `asset:`, `https://asset.localhost`, `'wasm-unsafe-eval'`), automatic hash injection for inline scripts/styles, when to lift `dangerousDisableAssetCspModification`, frame-ancestors, nonces, and the dev-vs-prod delta (Vite HMR `ws://`, broader `connect-src` in dev). |
| `tauri-security-scopes` | Use when scoping Tauri v2 plugin permissions — writing object-form permissions with `allow`/`deny`, FS path scopes with `$HOME`/`$APPDATA`/`$RESOURCE` placeholders and glob rules, shell scopes that validate `name`/`command`/`args` (with regex args and `sidecar: true`), HTTP URL scopes with method filters, and the asset-protocol scope |
| `tauri-setup` | Use when scaffolding a Tauri v2 app, fixing missing system prerequisites (Rust, WebView2, webkit2gtk, Xcode CLT), integrating a JS framework (especially Vite) with Tauri, or migrating an existing Tauri v1 project to v2. |
| `tauri-setup-prerequisites` | Use when installing Tauri v2 system prerequisites on a specific OS (Linux distro, macOS, Windows, Windows Server), debugging "webkit2gtk not found" / "WebView2 missing" / "link.exe not found" / broken Xcode CLT, or preparing Android/iOS targets |
| `tauri-setup-scaffolding` | Use when standing up a new Tauri v2 project from scratch or bolting Tauri onto an existing JS app — running `bun create tauri-app` (or `npm create tauri-app@latest`), picking the framework/package-manager flags, understanding the generated `src-tauri/` layout (`Cargo.toml`, `tauri.conf.json`, `capabilities/`, `icons/`, `src/lib.rs` vs `main.rs`), or invoking `tauri init` to inject Tauri into a repo that already has a Vite/Next/SvelteKit/etc |
| `tauri-setup-v1v2` | Use when migrating an existing Tauri 1.x app to Tauri 2.0 — running `tauri migrate`, rewriting `tauri.conf.json` (allowlist → capabilities, bundle moves, devPath/distDir renames), updating Rust APIs (Window → WebviewWindow, `tauri::api::*` → plugin crates), updating JS imports (`@tauri-apps/api/tauri` → `/core`, fs/dialog/shell/http moved to plugins), and bumping Cargo deps to `tauri = "2"` / `tauri-build = "2"`. |
| `tauri-setup-vite` | Use when wiring Vite into a Tauri v2 project — writing `vite.config.ts`, setting `package.json` scripts, configuring `frontendDist`/`devUrl` in `tauri.conf.json`, exposing `TAURI_ENV_*` vars to the frontend, fixing iOS/Android HMR over `TAURI_DEV_HOST`, or diagnosing port/host mismatches between Vite and Tauri. |
| `tauri-sidecar` | Use when bundling an external binary (Go/Rust/Python/Node) with a Tauri v2 app and running it as a sidecar process — including target-triple naming, externalBin config, shell:allow-execute permissions, stdin/stdout piping, and lifecycle (kill on app exit). |
| `tauri-sidecar-lifecycle` | Use when managing the lifetime of a sidecar child in a Tauri v2 app — stashing `CommandChild` in `Mutex`Option...`` managed state, draining `CommandEvent::{Stdout,Stderr,Terminated,Error}` on a `tokio::spawn` receiver, supervised restart-on-crash with exponential backoff, killing on `RunEvent::ExitRequested` (and the Windows `taskkill /T /F /PID` escalation when grandchildren survive), choosing graceful SIGTERM vs immediate SIGKILL, and HTTP health-check polling against the sidecar's port. |
| `tauri-sidecar-node-sidecar` | Use when embedding a Node.js, Bun, or Deno program as a sidecar in a Tauri v2 app — picking the right single-binary compiler (`bun build --compile` / `@yao-pkg/pkg` / `deno compile` / `nexe`), naming the output for `externalBin`, running the dev loop without compiling each iteration (Vite UI on :1420 + `bun run dev` proxy on :4142 — the pattern this repo uses), the HTTP-server-as-sidecar model with capability-free localhost, the stdin/stdout pipe alternative, and making sure the child exits with the app. |
| `tauri-sidecar-target-triples` | Use when picking, naming, or automating per-target sidecar binaries in a Tauri v2 app — Rust target triples for macOS (incl |
| `tauri-tray-menu` | Use when building a Tauri v2 tray icon, system menu bar (macOS), window menu, or context menus — including click handlers, dynamic menu updates, and positioning a window relative to the tray. |
| `tauri-tray-menu-bar-app` | Use when building a Tauri v2 menu-bar / status-bar app — tray icon with a popover window anchored under the tray via `tauri-plugin-positioner`, left-click toggle, blur-to-hide, frameless+transparent+always-on-top window, hiding the macOS Dock icon (`LSUIElement` / `bundle.macOS.dockIcon`), and Windows tray-area differences. |
| `tauri-tray-menu-context-menus` | Use when building right-click context menus on Tauri v2 windows — `Menu::with_items(&app, &[...])`, `menu.popup(window)` / `popup_at(window, position)`, dynamic context-aware menus rebuilt per right-click, dispatching clicks via `on_menu_event` or per-item closures, accessing managed state from menu handlers, and the JS-side `oncontextmenu` bridge that triggers the popup. |
| `tauri-tray-menu-dynamic-updates` | Use when mutating Tauri v2 menus at runtime — stashing `MenuItem` / `CheckMenuItem` / `IconMenuItem` handles in managed state (`AppHandle::manage(MenuRefs { .. |
| `tauri-updater` | Use when adding auto-updates to a Tauri v2 app — generating signing keys, configuring the updater plugin, hosting the update manifest (static JSON or GitHub releases), and wiring the check/download/install flow in JS or Rust |
| `tauri-updater-github-releases` | Use when hosting Tauri v2 update artifacts and the `latest.json` manifest on GitHub Releases — wiring `tauri-apps/tauri-action` to build + sign + upload a multi-OS matrix (darwin-aarch64, darwin-x86_64, linux-x86_64, windows-x86_64), using the `latest/download/latest.json` redirect so installed apps always hit the current release, expanding the `{{target}}` / `{{arch}}` / `{{current_version}}` placeholders in `plugins.updater.endpoints`, providing fallback hosts via the endpoints array, and manually uploading + crafting `latest.json` if you're not using tauri-action |
| `tauri-updater-install-flow` | Use when wiring the Tauri v2 updater's check / download / install UX — `import { check } from '@tauri-apps/plugin-updater'`, `update.downloadAndInstall(handler)` with `Started` / `Progress` / `Finished` events, mapping those to a progress bar in the UI, calling `relaunch()` from `@tauri-apps/plugin-process` to restart, implementing skip-this-version with `version_comparator`, deferred install ("download now, install on next launch") by separating `download()` and `install()`, gating mandatory vs optional updates, and the equivalent Rust flow via `app.updater()?.check().await?` |
| `tauri-updater-signing-keys` | Use when managing the Tauri v2 updater's Ed25519 signing keypair — generating it with `bunx tauri signer generate -w ~/.tauri/myapp.key`, embedding the public key in `tauri.conf.json` `plugins.updater.pubkey`, wiring `TAURI_SIGNING_PRIVATE_KEY` + `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` into CI secrets without committing them, and understanding the rotation constraint (old clients can never validate a new public key, so a "rotation" actually means shipping a new app version first with the new key trusted, then phasing the old one out) |
| `tauri-windows` | Use when creating, customizing, or managing Tauri v2 windows — decorations, transparency, custom titlebar, multi-window, child webviews, splashscreen pattern, or mobile multi-window setups. |
| `tauri-windows-custom-titlebar` | Use when building a frameless Tauri v2 window with a custom HTML titlebar — setting `decorations: false`, wiring `data-tauri-drag-region`, implementing minimize/maximize/close traffic-light buttons via `getCurrentWindow()`, granting the `core:window:allow-*` capabilities, handling double-click-to-maximize, and bridging macOS traffic-light placement vs Windows snap-layouts (`core:window:allow-internal-toggle-maximize`). |
| `tauri-windows-multi-window` | Use when managing many Tauri v2 windows — declaring static windows in `app.windows[]`, spawning runtime windows via `WebviewWindowBuilder`, choosing between `WebviewUrl::App` (local route) and `WebviewUrl::External` (remote URL), labeling windows as identifiers, parent-child relationships, cross-window messaging via targeted emit (`emit_to`), focus management, and hiding instead of closing on the OS close button (`onCloseRequested`). |
| `tauri-windows-splashscreen` | Use when adding a splashscreen to a Tauri v2 app — declaring a visible splash window and a hidden main window in config, doing initialization work in the Rust `setup` hook with `tokio::spawn` (never `std::thread::sleep`), signaling readiness via a `splash://ready` event or directly via `get_webview_window("splash").close()` + main `.show()`, and choosing JS-driven vs pure-Rust orchestration. |
| `tauri-windows-transparency-vibrancy` | Use when building a transparent or vibrant Tauri v2 window — setting `transparent: true` in config, applying macOS NSVisualEffect via the `window-vibrancy` crate (`apply_vibrancy(window, NSVisualEffectMaterial::HudWindow, ...)`), Windows 11 `apply_mica` / `apply_acrylic`, the platform support matrix, CSS for transparent backgrounds with rounded corners, and the menubar-app combo (`alwaysOnTop` + `transparent: true` + `decorations: false`). |
| `testing-skill` | Writing and running tests |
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
