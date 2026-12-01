# Mise, pnpm, and Plugin Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace npm-based development, CI, packaging, and MCP consumption with a mise-managed pnpm
12 workspace and a directly runnable plugin-owned MCP bundle, while preserving security boundaries
and migrating existing installations safely.

**Architecture:** The root and `site/` become one script-free pnpm workspace pinned by mise. The
source MCP server resolves either repository or installed-plugin layouts through a tested
containment boundary, then esbuild produces a committed dependency-free runtime bundle. Separate
Claude and Agent Plugins 1.0 plugin/MCP manifests coexist in the same source and launch that bundle
directly; workflows and documentation move to the same toolchain, and legacy npx users receive an
explicit one-time migration.

**Tech Stack:** mise, Node.js 24.22.3, pnpm 12.25.1, esbuild, CommonJS, Python `unittest`, GitHub Actions, MCP stdio JSON-RPC

**Spec:** `docs/superpowers/specs/2026-11-30-mise-pnpm-migration-design.md`

## Global Constraints

- Pin Node `24.22.3` and pnpm `12.25.1` exactly.
- Set `ignoreScripts: true`; do not approve or execute package lifecycle scripts.
- Use one root `pnpm-lock.yaml`; remove both npm lockfiles.
- The root workspace is private and has no registry package `bin`, `files`, or publish lifecycle.
- Keep `.github/workflows/publish.yml` and `.github/workflows/bump-version.yml` absent.
- Preserve the read-only validation/write-capable result split in `skill-submission.yml`.
- Preserve trusted-main script execution in `skill-pr-autogen.yml`; never execute PR-controlled package scripts in its write-token job.
- Keep action references pinned to full commit SHAs. Use `jdx/mise-action@3277a0f272901982804abc53abd93520db809be4` (`v5.4.0`).
- Installed plugins must run with Node 24+ and without pnpm, npm, a registry request, or `node_modules`.
- Keep existing marketplace name `stuffbucket-skills` and plugin name `stuffbucket`.
- Keep all pre-migration skill names except the single intentional removal of `update-skills`. Plugin updates are
  owned by the Claude and Copilot marketplaces; this repository ships no update skill, update commands, update
  checks, caches, or self-mutation logic.
- Keep Claude's `.claude-plugin/plugin.json` and Copilot's Agent Plugins 1.0 root `plugin.json`; synchronize their identity and version metadata.
- Release the migration as plugin version `0.3.0`.
- Do not rewrite npm-related educational content inside catalog skills.
- Do not rewrite historical implementation plans; add only a supersession note to the prior audit design.
- Do not push, merge, publish, or delete the worktree without explicit authorization.

## Review Focus

1. A clean pnpm install encounters dependencies with lifecycle hooks: installation must execute none, and the MCP and site builds must still pass (Task 1).
2. An installed-plugin index entry is absolute, traverses, lacks `plugins/stuffbucket/`, or escapes through path normalization: the runtime must reject it without reading outside the plugin (Task 2).
3. Claude and Copilot inspect the same plugin source: both required plugin manifests must coexist
   with synchronized identity/version metadata, and each MCP manifest must define exactly one
   equivalent `stuffbucket` server with only its documented root placeholder differing (Task 3).
4. A same-repository PR changes `package.json`, `mise.toml`, or generation scripts before
   `skill-pr-autogen` runs with a write token: the workflow must use trusted main configuration and
   invoke trusted scripts directly (Task 5).
5. A user has an existing npx MCP entry when installing plugin `0.3.0`: documentation must remove the explicit entry first, retain identifiers, and verify one working server after migration (Task 6).

---

### Task 1: Establish the script-free mise and pnpm workspace

**Files:**

- Create: `mise.toml`
- Create: `pnpm-workspace.yaml`
- Create: `pnpm-lock.yaml`
- Create: `tests/test-toolchain.js`
- Modify: `package.json`
- Modify: `site/package.json`
- Delete: `package-lock.json`
- Delete: `site/package-lock.json`

**Interfaces:**

- Consumes: existing root and site dependency manifests.
- Produces: exact tool pins; workspace-wide `ignoreScripts: true`; one frozen lockfile; pnpm-based package scripts for Tasks 2–7.

- [ ] **Step 1: Write the failing toolchain contract test**

Create `tests/test-toolchain.js` with assertions that:

- `mise.toml` pins `node = "24.22.3"` and `pnpm = "12.25.1"`.
- `pnpm-workspace.yaml` includes `site` and `ignoreScripts: true`, and contains no `allowBuilds` or `dangerouslyAllowAllBuilds`.
- root `package.json` has `private: true`, `packageManager: "pnpm@12.25.1"`, and no `bin`, `files`, or `prepublishOnly`.
- root and site package scripts contain no npm or npx command token and define no `preinstall`,
  `install`, `postinstall`, or `prepare` lifecycle.
- neither npm lockfile exists and `pnpm-lock.yaml` does.

- [ ] **Step 2: Run the contract test and verify RED**

Run: `node tests/test-toolchain.js`

Expected: FAIL because `mise.toml`, `pnpm-workspace.yaml`, and `pnpm-lock.yaml` do not exist and the npm package fields remain.

- [ ] **Step 3: Add the toolchain and workspace configuration**

Create `mise.toml` with the exact pins. Create `pnpm-workspace.yaml` with `packages: [site]` and `ignoreScripts: true`. Do not add a build-script approval mechanism.

Convert recursive root and site package scripts from npm to explicit `pnpm run` calls. Set the root
private/package-manager fields, remove package-publication fields, move `fuse.js` to
`devDependencies`, and add `esbuild` to `devDependencies`. Keep the old package-oriented test
entries temporarily; Task 4 removes them from the test graph.

- [ ] **Step 4: Generate the single lockfile without lifecycle execution**

Run:

```bash
mise install
mise exec -- pnpm install --lockfile-only
```

Delete both npm lockfiles, then run:

```bash
mise exec -- pnpm install --frozen-lockfile
```

Expected: PASS with no lifecycle script execution. If pnpm reports ignored build scripts, leave them disabled; do not approve them.

- [ ] **Step 5: Prove dependencies operate without install hooks**

Run:

```bash
mise exec -- pnpm --filter @stuffbucket/skills-site run build
```

Expected: PASS without an ONNX CUDA download. If a dependency cannot operate from shipped package
files, replace that dependency or its feature with a script-free equivalent and regenerate the
lockfile; never enable its lifecycle hook.

- [ ] **Step 6: Run the toolchain contract test and verify GREEN**

Run: `mise exec -- node tests/test-toolchain.js`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add mise.toml pnpm-workspace.yaml pnpm-lock.yaml package.json site/package.json tests/test-toolchain.js package-lock.json site/package-lock.json
git commit -m "build: migrate workspace to mise and pnpm"
```

### Task 2: Make MCP runtime paths layout-aware and contained

**Files:**

- Create: `tests/test-router-paths.js`
- Create: `plugins/stuffbucket/skills/skill-router/scripts/runtime-paths.js`
- Modify: `plugins/stuffbucket/skills/skill-router/scripts/mcp-server.js`
- Modify: `plugins/stuffbucket/skills/skill-router/tests/test-mcp-server.js`
- Delete: `plugins/stuffbucket/skills/skill-router/scripts/version-check.js`
- Delete: `plugins/stuffbucket/skills/update-skills/` (entire directory)
- Modify: `.gitignore` (remove the `update-skills` runtime-cache entry)
- Modify: `package.json`, `plugins/stuffbucket/skills/skill-router/SKILL.md` (explicit root argument for the local server command)
- Regenerate: skill index, semantic index, `README.md`, `llms.txt` so no generated artifact lists the deleted skill

**Interfaces:**

- Consumes: index entries whose paths remain repository-relative, such as `plugins/stuffbucket/skills/<name>`.
- Produces: `resolveCatalogLayout(rootArg)` and
  `resolveSkillManifestPath(layout, indexEntryPath)` used by the source server and bundled runtime.

- [ ] **Step 1: Write failing path-boundary tests**

In `tests/test-router-paths.js`, specify:

- `resolveCatalogLayout(repoRoot)` returns repository layout with the index under `plugins/stuffbucket/skills/skill-router/`.
- `resolveCatalogLayout(pluginRoot)` returns plugin layout with the index under `skills/skill-router/`.
- a root matching neither layout, or ambiguously matching both layouts, throws a concise startup error.
- repository layout resolves a valid repository-relative entry to its canonical `SKILL.md`.
- plugin layout strips exactly one `plugins/stuffbucket/` prefix and resolves the same manifest.
- absolute paths, `..`, empty segments, backslashes, wrong prefixes, normalized escapes, NUL bytes,
  symlinked skill directories, and a symlinked `SKILL.md` that escapes the catalog are rejected.
- layout marker files that resolve outside the selected root are rejected.

Use temporary fixtures with real directories and symlink cases where the platform permits symlinks.

- [ ] **Step 2: Run the path tests and verify RED**

Run: `mise exec -- node tests/test-router-paths.js`

Expected: FAIL because `runtime-paths.js` does not exist.

- [ ] **Step 3: Implement the path boundary**

Export from `runtime-paths.js`:

```js
resolveCatalogLayout(rootArg) // -> { kind, root, pluginRoot, indexPath, semanticPath, pluginManifestPath }
resolveSkillManifestPath(layout, indexEntryPath) // -> canonical, contained absolute SKILL.md
```

Canonicalize roots and marker files with `fs.realpathSync`, reject malformed or unexpected index
paths before joining, and verify both the skill directory and final `SKILL.md` remain below the
selected catalog root.

- [ ] **Step 4: Refactor the source MCP server**

Require an explicit root argument, load indexes and plugin version through the returned layout, and
read only the path returned by `resolveSkillManifestPath`. Remove the package-root/cwd guessing, package
freshness import, update banner, virtual `update-skills` special case, and all background `git
ls-remote` behavior. `get_skill("update-skills")` must now return the ordinary not-found result.

Update `test-mcp-server.js` to pass the repository root and assert initialize reports the version from `.claude-plugin/plugin.json`.

- [ ] **Step 5: Remove the update skill**

Plugin installation and updates are owned by the host marketplaces. This repository carries no update
skill, no host update commands, no network probes, no caches, no Git-tag checks, and no plugin-file
mutation. Delete the entire `plugins/stuffbucket/skills/update-skills/` directory (including its
`version-check.js`), delete `skill-router/scripts/version-check.js`, and remove the `update-skills`
runtime-cache entry from `.gitignore`. Replace the router test for `get_skill("update-skills")` with
an assertion that it yields the ordinary not-found result. Regenerate the skill index, semantic
index, README, and `llms.txt` so none lists the deleted skill.

- [ ] **Step 6: Verify GREEN**

Run:

```bash
mise exec -- node tests/test-router-paths.js
mise exec -- node plugins/stuffbucket/skills/skill-router/tests/test-mcp-server.js
mise exec -- node tests/test-plugin-structure.js
mise exec -- pnpm run check:readme
mise exec -- pnpm run check:llms
```

Expected: all PASS; no test invokes Git or a registry.

- [ ] **Step 7: Commit**

```bash
git add tests/test-router-paths.js plugins/stuffbucket/skills/skill-router plugins/stuffbucket/skills/update-skills .gitignore package.json README.md llms.txt
git commit -m "refactor(mcp): resolve plugin runtime paths safely"
```

### Task 3: Build and launch the self-contained plugin runtime

**Files:**

- Create: `scripts/build-mcp-runtime.js`
- Create: `plugins/stuffbucket/runtime/stuffbucket-mcp.cjs`
- Create: `plugins/stuffbucket/runtime/LICENSE.fusejs.txt`
- Create: `plugins/stuffbucket/plugin.json`
- Create: `plugins/stuffbucket/mcp.json`
- Create: `tests/test-plugin-runtime.js`
- Create: `tests/fixtures/skill-names.json`
- Modify: `plugins/stuffbucket/.mcp.json`
- Modify: `.mcp.json`
- Modify: `.vscode/mcp.json`
- Modify: `package.json`
- Modify: `tests/test-plugin-structure.js`
- Delete: `scripts/setup-links.js`

**Interfaces:**

- Consumes: Task 2's explicit root argument and path boundary.
- Produces: `pnpm run build:mcp`, `pnpm run check:mcp`, the committed CommonJS bundle, coexisting Claude/Agent Plugins 1.0 plugin manifests, and equivalent host MCP manifests.

- [ ] **Step 1: Write the failing plugin runtime test**

Create `tests/test-plugin-runtime.js` to assert:

- the committed runtime exists, retains Fuse.js's legal comment, and ships
  `runtime/LICENSE.fusejs.txt` with the full Apache-2.0 license.
- `plugins/stuffbucket/.claude-plugin/plugin.json` and `plugins/stuffbucket/plugin.json`
  both identify `stuffbucket` and have matching version, description, author, license, homepage,
  repository, and keywords fields.
- the root `plugin.json` declares
  `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`.
- `plugins/stuffbucket/.mcp.json` launches `node`, references `${CLAUDE_PLUGIN_ROOT}`, and stays below that root.
- `plugins/stuffbucket/mcp.json` declares
  `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json` and is semantically identical except for
  `${PLUGIN_ROOT}`.
- each MCP manifest defines exactly one server named `stuffbucket`.
- the sorted current index names equal `tests/fixtures/skill-names.json`, which preserves every pre-migration skill name except the single intentional removal of `update-skills`.
- root `.mcp.json` and `.vscode/mcp.json` are regular files launching `mise exec -- node`, not symlinks and not registry commands.
- a staged copy of `plugins/stuffbucket/` with no `node_modules` answers MCP `initialize`, `tools/list`, `list_skills`, and `get_skill` over stdio.

- [ ] **Step 2: Run the plugin runtime test and verify RED**

Run: `mise exec -- node tests/test-plugin-runtime.js`

Expected: FAIL because the bundle and Copilot plugin/MCP manifests do not exist and current configs use npx/symlinks.

- [ ] **Step 3: Implement deterministic runtime bundling**

Create `scripts/build-mcp-runtime.js` using the esbuild JavaScript API with `bundle: true`,
`platform: "node"`, `format: "cjs"`, `target: "node24"`, and `legalComments: "eof"`. Default mode
writes `plugins/stuffbucket/runtime/stuffbucket-mcp.cjs` and copies Fuse.js's installed `LICENSE` to
`plugins/stuffbucket/runtime/LICENSE.fusejs.txt`; `--check` builds both into a temporary directory,
byte-compares them against the committed outputs, and cleans its own temporary directory.

Add `build:mcp` and `check:mcp` scripts. Make `setup` run `build:index` then `build:mcp` without
installing dependencies, and add `check:mcp` to `ci` after the test suite.

- [ ] **Step 4: Add host plugin manifests and replace MCP manifests**

Create `plugins/stuffbucket/plugin.json` for Agent Plugins 1.0 with
`$schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"`, name `stuffbucket`, and the
same current version, description, author, license, homepage, repository, and keywords as
`plugins/stuffbucket/.claude-plugin/plugin.json`. Keep the Claude manifest in its host-specific
location.

Write the Claude and Copilot MCP manifests with their host-specific placeholders and the same server
name/arguments. Give the Copilot MCP manifest
`$schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json"`. Before replacing local configs,
run `git status --short` and inspect both with `readlink`; then unlink only `.mcp.json` and
`.vscode/mcp.json`, leaving their shared target untouched. Write regular JSON files that launch the
bundle through mise and pass `.` as repository root. Delete `scripts/setup-links.js`.

- [ ] **Step 5: Generate the bundle and extend structure validation**

Run: `mise exec -- pnpm run build:mcp`

Create `tests/fixtures/skill-names.json` from the sorted pre-migration index names minus the single
intentionally removed `update-skills` (record that exception in the fixture's test comment). Add structure
assertions for both plugin manifests and both MCP manifests, unchanged marketplace/plugin names,
unchanged skill names (apart from that one removal), and bundle presence to `tests/test-plugin-structure.js`.

- [ ] **Step 6: Verify GREEN and bundle freshness**

Run:

```bash
mise exec -- node tests/test-plugin-runtime.js
mise exec -- node tests/test-plugin-structure.js
mise exec -- pnpm run check:mcp
```

Expected: all PASS; staged runtime has no `node_modules`.

- [ ] **Step 7: Commit**

```bash
git add \
  scripts/build-mcp-runtime.js scripts/setup-links.js package.json \
  plugins/stuffbucket/runtime plugins/stuffbucket/.mcp.json \
  plugins/stuffbucket/plugin.json plugins/stuffbucket/mcp.json \
  .mcp.json .vscode/mcp.json \
  tests/test-plugin-runtime.js tests/test-plugin-structure.js \
  tests/fixtures/skill-names.json
git commit -m "feat(mcp): ship a bundled plugin runtime"
```

### Task 4: Remove registry compatibility machinery and enforce the active surface

**Files:**

- Create: `tests/test-active-tooling.js`
- Modify: `package.json`
- Modify: `tests/test-safe-extract-skill.py`
- Delete: `tests/test-package-contents.js`
- Delete: `tests/test-mcp-launch-command.js`
- Delete: `tests/runners/README.md`
- Delete: `tests/runners/run.sh`
- Delete: `tests/runners/lib.sh`
- Delete: `tests/runners/mcp-smoke.mjs`
- Delete: `tests/runners/claude-runner.sh`
- Delete: `tests/runners/copilot-runner.sh`
- Delete: `tests/runners/codex-runner.sh`
- Delete: `.github/workflows/cli-runners.yml`

**Interfaces:**

- Consumes: Task 3's direct runtime smoke coverage.
- Produces: a test graph with no npm tarball/npx compatibility path and an active-source exclusion guard used by final CI.

- [ ] **Step 1: Write the failing package-compatibility guard**

Create `tests/test-active-tooling.js` with assertions limited to the boundary this task can close:

- neither npm lockfile, package tarball test, npx resolver test, package runner directory, nor `cli-runners.yml` exists;
- root `package.json` has no package-compatibility test scripts or references to the deleted tests/runners;
- local and installed-plugin MCP manifests contain no registry launch command;
- publication workflows remain absent.

Encode forbidden command tokens without placing those literal command forms in the test's own
scanned corpus. Task 6 extends this same file to scan the wider active documentation/tooling surface
after Tasks 5–6 migrate it.

- [ ] **Step 2: Run the guard and verify RED**

Run: `mise exec -- node tests/test-active-tooling.js`

Expected: FAIL on the existing runner workflow/files and old package tests.

- [ ] **Step 3: Remove package compatibility paths**

Delete the npm package contents test, npx resolver test, runner directory, and `cli-runners.yml`.
Remove their scripts and invocations from `package.json`. Add `test:toolchain`, `test:paths`, and
`test:runtime`; make the root `test` command run the retained validator/extractor/router/structure
tests, all three migration tests, and `check:mcp`.

Update `test-safe-extract-skill.py` names/assertions so it no longer expects npm commands or an ONNX install flag; workflow-specific pnpm assertions move to Task 5's dedicated workflow test.

- [ ] **Step 4: Verify GREEN**

Run:

```bash
mise exec -- node tests/test-active-tooling.js
mise exec -- node tests/test-toolchain.js
mise exec -- node tests/test-plugin-runtime.js
mise exec -- python3 -m unittest -v tests/test-safe-extract-skill.py
```

Expected: all PASS. The guard covers removed package compatibility machinery only at this stage; Task 6 expands it after workflow and documentation migration.

- [ ] **Step 5: Commit**

```bash
git add package.json tests .github/workflows/cli-runners.yml
git commit -m "test: replace registry compatibility coverage"
```

### Task 5: Convert workflows without weakening trust boundaries

**Files:**

- Create: `tests/test-workflow-tooling.py`
- Modify: `.github/workflows/lint.yml`
- Modify: `.github/workflows/deploy-pages.yml`
- Modify: `.github/workflows/skill-submission.yml`
- Modify: `.github/workflows/skill-pr.yml`
- Modify: `.github/workflows/skill-pr-autogen.yml`
- Modify: `tests/test-safe-extract-skill.py`

**Interfaces:**

- Consumes: Task 1's mise/pnpm contract and Task 3's runtime checks.
- Produces: fully SHA-pinned mise/pnpm workflows and regression assertions for privilege separation and trusted script provenance.

- [ ] **Step 1: Write failing workflow security/tooling tests**

Create `tests/test-workflow-tooling.py` asserting every active JavaScript workflow:

- uses `jdx/mise-action@3277a0f272901982804abc53abd93520db809be4` where Node is needed.
- contains no `actions/setup-node`, npm/npx invocation, nested site install, or CUDA install flag.
- uses `pnpm install --frozen-lockfile` only in jobs that need dependencies.

Also assert:

- `skill-submission` validation remains read-only with `persist-credentials: false`, installs before extraction, and runs `pnpm run validate:one`; its write-capable job does not run validation.
- archive SHA-256 handoff checks remain present.
- `skill-pr-autogen` restores trusted `mise.toml` and generation scripts from `origin/main` before
  mise activation, invokes those scripts by direct `node`/`python3` paths rather than PR-controlled
  package aliases, and performs no dependency install.

- [ ] **Step 2: Run workflow tests and verify RED**

Run: `mise exec -- python3 -m unittest -v tests/test-workflow-tooling.py`

Expected: FAIL on setup-node and npm commands.

- [ ] **Step 3: Convert lint, Pages, and read-only PR workflows**

Use the pinned mise action and root frozen install. Run package scripts with `pnpm run`; build the
site from root with `pnpm --filter @stuffbucket/skills-site run build`. Preserve Python setup,
permissions, action pins, and existing output capture.

- [ ] **Step 4: Convert submission jobs**

Install trusted dependencies before archive extraction in the read-only validation job. Convert
validation/generation commands and generated issue guidance to pnpm. In the write-capable result
job, invoke deterministic generation scripts directly where dependencies are unnecessary and
preserve archive identity verification.

- [ ] **Step 5: Harden and convert privileged PR autogeneration**

Before mise activation, restore `mise.toml` and the three generation scripts from `origin/main`.
Invoke those trusted files directly, without `pnpm run` or dependency installation. Restore the PR
branch versions before staging generated outputs. Preserve same-repository-only gating and existing
permissions.

- [ ] **Step 6: Verify GREEN and workflow syntax**

Run:

```bash
mise exec -- python3 -m unittest -v tests/test-workflow-tooling.py tests/test-safe-extract-skill.py
actionlint .github/workflows/*.yml
```

Expected: Python tests PASS. `actionlint` has no new errors; if the pre-existing SC2129 warning
remains in `skill-pr.yml`, record it as pre-existing unless the touched command can be simplified
without changing behavior.

- [ ] **Step 7: Commit**

```bash
git add .github/workflows tests/test-workflow-tooling.py tests/test-safe-extract-skill.py
git commit -m "ci: run workflows with mise and pnpm"
```

### Task 6: Version the migration and update active documentation

**Files:**

- Modify: `scripts/bump-version.js`
- Modify: `scripts/build-readme.js`
- Modify: `scripts/check-versions.js`
- Modify: `package.json`
- Modify: `.claude-plugin/marketplace.json`
- Modify: `.github/plugin/marketplace.json`
- Modify: `plugins/stuffbucket/.claude-plugin/plugin.json`
- Modify: `plugins/stuffbucket/plugin.json`
- Modify: `README.md`
- Modify: `CONTRIBUTING.md`
- Modify: `CLAUDE.md`
- Modify: `docs/contributing.md`
- Modify: `docs/integration-status.md`
- Modify: `docs/superpowers/specs/2026-11-23-skills-audit-remediation-design.md`
- Modify: `.github/ISSUE_TEMPLATE/new-skill.yml`
- Modify: `.github/pull_request_template.md`
- Modify: `site/src/pages/index.astro`
- Modify: `llms.txt`
- Modify: `plugins/stuffbucket/skills/skill-router/index.json`
- Modify: `plugins/stuffbucket/skills/skill-router/semantic-index.json` only if its generator changes it
- Modify: `tests/test-active-tooling.js`

**Interfaces:**

- Consumes: Tasks 1–5's final commands, manifests, tests, and runtime.
- Produces: synchronized `0.3.0` manifests, exact marketplace/npx migration guidance, and a fully green active-source exclusion guard.

- [ ] **Step 1: Extend the active-surface test with documentation/version assertions**

Require:

- active contributor commands use mise and `pnpm run`.
- consumer installation uses plugin marketplaces, not a package registry.
- integration status includes the three-step legacy npx migration in the safe order.
- site install copy no longer advertises a registry package.
- all version seeds equal `0.3.0`, both plugin manifests have synchronized identity/version
  metadata, and identifiers remain `stuffbucket-skills`/`stuffbucket`.
- both Agent Plugins 1.0 manifests retain their exact 1.0.0 schema URLs.
- the prior audit design contains a supersession note linking the new design.

- [ ] **Step 2: Run the active-surface test and verify RED**

Run: `mise exec -- node tests/test-active-tooling.js`

Expected: FAIL on current docs, generators, version `0.2.18`, and active npm instructions.

- [ ] **Step 3: Convert generators and version tooling**

Make `build-readme.js` emit `pnpm run <script>` command rows. Make `bump-version.js` use direct pnpm
commands, remove npm-lock regeneration, rebuild index/llms/README/MCP output, and retain version
verification. Make both `bump-version.js` and `check-versions.js` include
`plugins/stuffbucket/plugin.json` alongside the existing Claude plugin and marketplace manifests.
Update comments and seed handling to describe plugin manifests rather than a published package.

- [ ] **Step 4: Apply version `0.3.0`**

Run the converted bump command once:

```bash
mise exec -- pnpm run bump -- 0.3.0
```

Expected: all five version-bearing files (`package.json`, both marketplace manifests, and both plugin manifests) report `0.3.0`; generated files rebuild; and no tag, release, push, or publication occurs.

- [ ] **Step 5: Update consumer, contributor, and migration documentation**

Document marketplace installation for Claude and Copilot, Node 24+ runtime, mise/pnpm contributor
bootstrap, script-free installs, and `.skill` packaging through `pnpm run package`. Remove npm
badge/install/npx/offline-cache/package-bin claims.

In `docs/integration-status.md`, state that the last registry package remains frozen and give the
ordered removal/install/verification migration. Preserve npm references generated from educational
skill descriptions.

Add the historical supersession note without rewriting the 2026-11-23 plan or its original Phase 1 record.

- [ ] **Step 6: Regenerate and verify derived files**

Run:

```bash
mise exec -- pnpm run build:index
mise exec -- pnpm run build:llms
mise exec -- pnpm run build:readme
mise exec -- pnpm run build:mcp
mise exec -- pnpm run check:versions
mise exec -- pnpm run check:llms
mise exec -- pnpm run check:readme
```

Expected: all PASS.

- [ ] **Step 7: Verify the complete active surface is GREEN**

Run:

```bash
mise exec -- node tests/test-active-tooling.js
mise exec -- node tests/test-plugin-structure.js
```

Expected: all PASS, while catalog skills whose subject is npm remain unchanged.

- [ ] **Step 8: Commit**

```bash
git add \
  scripts package.json .claude-plugin/marketplace.json \
  .github/plugin/marketplace.json \
  plugins/stuffbucket/.claude-plugin/plugin.json plugins/stuffbucket/plugin.json \
  README.md CONTRIBUTING.md CLAUDE.md docs \
  .github/ISSUE_TEMPLATE/new-skill.yml .github/pull_request_template.md \
  site/src/pages/index.astro llms.txt \
  plugins/stuffbucket/skills/skill-router/index.json \
  plugins/stuffbucket/skills/skill-router/semantic-index.json \
  tests/test-active-tooling.js \
  plugins/stuffbucket/runtime/stuffbucket-mcp.cjs
git commit -m "docs: migrate users to plugin distribution"
```

### Task 7: Run clean verification and whole-branch review

**Files:**

- Modify only if verification or review exposes a confirmed defect.

**Interfaces:**

- Consumes: all prior task outputs.
- Produces: a fully verified local branch ready for an explicit integration decision.

- [ ] **Step 1: Verify frozen, script-free installation**

Run:

```bash
mise install
mise exec -- pnpm install --frozen-lockfile
```

Expected: PASS under `ignoreScripts: true`, with no lifecycle execution or lockfile change.

- [ ] **Step 2: Run the complete repository checks**

Run:

```bash
mise exec -- pnpm run ci
mise exec -- pnpm --filter @stuffbucket/skills-site run build
mise exec -- pnpm run check:mcp
mise exec -- node tests/test-plugin-runtime.js
mise exec -- python3 -m unittest -v tests/test-workflow-tooling.py tests/test-safe-extract-skill.py
actionlint .github/workflows/*.yml
git diff --check
```

Expected: all repository checks PASS. Report any pre-existing actionlint warning separately and do not conceal it.

- [ ] **Step 3: Verify no generated or install drift**

Run: `git status --short`

Expected: clean after committing any intentional generated changes. `pnpm install`, checks, and builds must not modify tracked files.

- [ ] **Step 4: Request a whole-branch review**

Review from `git merge-base origin/main HEAD` through `HEAD`, with focus on:

- script-free dependency viability;
- path containment in both layouts;
- self-contained bundle, required host plugin manifests, and MCP manifest equivalence;
- workflow trust boundaries;
- existing-install migration accuracy.

- [ ] **Step 5: Apply one Critical/Important fix pass with TDD**

For each confirmed Critical or Important finding, add a reproducing test, observe RED, implement the smallest fix, observe GREEN, and rerun `pnpm run ci`. Defer Minor findings explicitly.

- [ ] **Step 6: Commit verified fixes, if any**

Use one conventional commit scoped to the confirmed findings. Do not create an empty commit.

- [ ] **Step 7: Finish the branch without external side effects**

Use `superpowers:finishing-a-development-branch` and present the integration choices. Preserve the worktree. Do not push or open a pull request until explicitly authorized.
