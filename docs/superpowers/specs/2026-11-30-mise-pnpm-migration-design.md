# Mise and pnpm Migration Design

**Date:** 2026-11-30
**Status:** Approved 2026-12-01

## Intent

Make this repository a mise-managed Node/pnpm workspace and remove npm as a
repository development, CI, packaging, publication, and consumption path.
Distribute the skill catalog through its Claude and Copilot plugin manifests,
and run the MCP server from a self-contained plugin-owned JavaScript bundle
instead of installing `@stuffbucket/skills` through a registry.

This change follows the decision to make a full migration rather than retain
npm/npx consumer compatibility. The npm publication workflows already removed
on this branch remain absent.

## Why

The repository currently has two npm lockfiles, mixed Node versions, repeated
package installation logic in workflows, and an MCP launch path coupled to a
package that will no longer be published. A tooling-only conversion would leave
that dead npx dependency as the documented runtime. The complete migration
makes the Git-hosted plugin the distribution unit, gives contributors and CI
one reproducible toolchain, and keeps MCP startup independent of a package
registry and `node_modules`.

## Goals

1. Pin Node `24.22.3` and pnpm `12.25.1` in `mise.toml`.
2. Manage the root project and `site/` as one pnpm workspace with one lockfile.
3. Use mise and pnpm for every first-party repository command and GitHub Actions
   job that installs or runs JavaScript tooling.
4. Keep npm publication and automated version-publication workflows absent.
5. Replace the npm package and npx MCP launch path with a committed,
   self-contained MCP server bundle inside `plugins/stuffbucket/`.
6. Support both Claude-format and Copilot Agent Plugins 1.0 plugin and MCP
   manifests from the same plugin source.
7. Preserve the existing untrusted-submission security boundaries.
8. Replace npm-package compatibility tests with plugin artifact, manifest, and
   direct-runtime tests.
9. Migrate existing marketplace installations in place and provide an explicit
   one-time transition for legacy npx configurations.
10. Update active contributor and consumer documentation to describe only the
    new path.

## Non-goals

- Rework skill search, pagination, resource delivery, or ranking.
- Add model, embedding, GLiNER, Maximal, or Cage dependencies.
- Remove or rewrite catalog skills that teach npm when npm is their subject.
- Rewrite historical implementation plans as though they originally used
  pnpm.
- Add a Python toolchain to mise; Python remains a separate existing
  prerequisite.
- Produce standalone native MCP executables. Direct plugin execution still
  requires `node` on `PATH`, as the former npx path did.
- Publish the root workspace to any package registry.

## Approaches considered

### Tooling-only migration

Use mise and pnpm for contributors and CI while retaining the public npm
package, package tarball tests, and npx MCP command. This minimizes consumer
change but preserves the publication and registry path the repository no
longer wants. Rejected.

### Full workspace and plugin-runtime migration — selected

Move development and CI to a single pnpm workspace, make the root package
private, bundle the MCP server into the plugin, and make plugin marketplaces
the distribution path. This removes both npm publication and npx consumption
while preserving the two-tool MCP behavior. The user selected this approach.

### Unbundled plugin server

Point plugin manifests at the source MCP server and require a dependency
installation inside each plugin checkout. This avoids a generated bundle but
makes plugin startup depend on pnpm, network access, and `node_modules` at the
consumer site. Rejected because installed plugins must be runnable without a
registry install.

## Toolchain and workspace

### mise

Add a root `mise.toml` with these exact tool pins:

```toml
[tools]
node = "24.22.3"
pnpm = "12.25.1"
```

Package installation runs no lifecycle scripts. In particular, no dependency
`preinstall`, `install`, `postinstall`, or `prepare` hook may download binaries,
compile code, or mutate the workspace. The previous ONNX CUDA workaround is
removed because the install hook that attempted the download no longer runs.

Contributor bootstrap becomes:

```sh
mise install
pnpm install --frozen-lockfile
pnpm run setup
```

Use `pnpm run <script>` for repository scripts. This explicit form avoids
collisions with pnpm's built-in `setup` and `ci` commands. `pnpm run setup`
builds generated repository artifacts; it does not recursively install
dependencies.

### pnpm workspace

Add `pnpm-workspace.yaml` with `site` as the workspace member. The repository
root is the workspace root automatically. A single root `pnpm-lock.yaml`
replaces both `package-lock.json` and `site/package-lock.json`.

Set `ignoreScripts: true` in `pnpm-workspace.yaml`. There is no `allowBuilds`
allowlist and no `pnpm approve-builds` step: dependency and workspace lifecycle
scripts are prohibited rather than reviewed for execution. Explicit
first-party commands such as `pnpm run build:mcp` remain available; they are
intentional repository tasks, not install-time hooks.

A dependency that cannot install and operate under this policy must be replaced
or reconfigured to consume artifacts shipped as package files. Its lifecycle
script must not be approved as a workaround. A clean install followed by the
MCP bundle build and site build proves that `esbuild`, `onnxruntime-node`,
`sharp`, and their transitive dependencies function without lifecycle
execution.

The root `package.json` remains the workspace and version seed, but becomes
private and declares:

```json
{
  "private": true,
  "packageManager": "pnpm@12.25.1"
}
```

Remove npm-package-only fields and behavior:

- `bin`
- `files`
- `prepublishOnly`
- the npm package dry-run test

Keep `name`, `version`, repository metadata, and the version consistency
scripts because plugin manifests still have synchronized versions. Move
`fuse.js` to development dependencies because it is compiled into the runtime
bundle rather than installed by consumers. Add `esbuild` as a development
dependency.

All recursive package scripts use pnpm. Site scripts likewise use pnpm, and
root scripts address the site with a workspace filter instead of changing
directories and installing a second dependency graph.

## Plugin-owned MCP runtime

### Bundle

Build the existing CommonJS MCP server with esbuild into:

```text
plugins/stuffbucket/runtime/stuffbucket-mcp.cjs
```

The committed bundle contains `fuse.js` and all local JavaScript modules needed
by the server. It does not contain skill content or generated indexes; those
remain normal files in the plugin and are read at runtime. It has no source map
and no runtime dependency on the workspace's `node_modules`.

Add two commands:

- `pnpm run build:mcp` regenerates the committed bundle.
- `pnpm run check:mcp` builds into a temporary location and byte-compares the
  result with the committed bundle, failing on drift without modifying tracked
  files.

`pnpm run setup`, `pnpm test`, and `pnpm run ci` build or check the runtime in
a defined order. The generated bundle is treated like the committed skill
indexes: source is edited, generated output is reviewed, and CI verifies
freshness.

### Runtime root resolution

The bundle cannot rely on its source `__dirname`, and installed plugins do not
have the repository's outer `plugins/stuffbucket` directory. Refactor MCP path
resolution around an explicit catalog root argument:

- A repository root is accepted when it contains
  `plugins/stuffbucket/skills/skill-router/index.json`.
- An installed plugin root is accepted when it contains
  `skills/skill-router/index.json`.
- Any other root fails at startup with a concise diagnostic.

Generated index entries remain repository-relative in this migration to avoid
changing unrelated index consumers. When running against an installed plugin
root, the server accepts only index paths beginning with
`plugins/stuffbucket/`, strips that prefix, resolves the remainder beneath the
plugin root, and verifies containment before reading `SKILL.md`. When running
against a repository root, it resolves the existing path beneath that root.
The runtime never guesses from the current working directory in an installed
plugin.

Local source commands pass the repository root explicitly. Installed plugin
manifests pass the plugin root placeholder explicitly.

The package-specific background freshness check is removed from MCP request
handling. Plugin marketplaces own installation and updates, and an installed
plugin need not contain a Git checkout or root package manifest. Server identity
and version come from `plugins/stuffbucket/.claude-plugin/plugin.json`. This
also prevents a plugin request from accidentally running `git ls-remote`
against a containing consumer repository.

The `update-skills` catalog skill is removed entirely (its directory, scripts, and runtime-cache
ignore entry). Plugin updates are owned by the Claude and Copilot marketplaces, so the repository
carries no update skill, host update commands, network probes, caches, Git-tag checks, or logic that
mutates plugin files. `get_skill("update-skills")` returns the ordinary not-found result. This is the
migration's only intentional change to the public skill names.

### Host manifests

Keep one runtime bundle and host-specific thin manifests:

- `plugins/stuffbucket/.claude-plugin/plugin.json` remains the Claude plugin
  manifest.
- `plugins/stuffbucket/plugin.json` is the Agent Plugins 1.0 manifest for
  Copilot. It uses
  `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json` and duplicates
  the same name, version, description, author, license, homepage, repository,
  and keywords because Agent Plugins 1.0 requires `plugin.json` at the plugin
  root.
- `plugins/stuffbucket/.mcp.json` is the Claude-format MCP manifest and launches
  `node ${CLAUDE_PLUGIN_ROOT}/runtime/stuffbucket-mcp.cjs
  ${CLAUDE_PLUGIN_ROOT}`.
- `plugins/stuffbucket/mcp.json` is the Agent Plugins 1.0/Copilot MCP manifest.
  It uses `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json` and launches
  `node ${PLUGIN_ROOT}/runtime/stuffbucket-mcp.cjs ${PLUGIN_ROOT}`.

The Claude and Copilot plugin manifests intentionally coexist. Each host
consumes the root paths required by its plugin format; the runtime and server
name are identical. Tests parse both plugin manifests and both MCP manifests,
assert synchronized identity/version metadata, assert only the MCP root
placeholder differs, and assert each referenced bundle path is inside the
plugin.

Repository-local development uses regular tracked `.mcp.json` and
`.vscode/mcp.json` files rather than symlinks to an installed-plugin manifest.
They launch the bundle with `mise exec -- node ...` and pass the repository
root. This separates local tool activation from host plugin placeholders.
`scripts/setup-links.js` and its symlink/copy behavior are removed.

## Tests and compatibility

Delete the npm-package-specific test and npx resolver test:

- `tests/test-package-contents.js`
- `tests/test-mcp-launch-command.js`

Replace them with direct plugin tests that verify:

1. The committed bundle exists and is fresh.
2. The bundle starts with an empty temporary `node_modules` environment and
   answers MCP `initialize`, `tools/list`, `list_skills`, and `get_skill`
   requests.
3. Both plugin manifests coexist with synchronized identity/version metadata;
   both MCP manifests point inside the plugin root and differ only in their
   documented root placeholder.
4. Every generated index entry resolves to an existing `SKILL.md` in both the
   repository-root and staged installed-plugin layouts, with traversal and
   unexpected-prefix cases rejected.
5. Local MCP configs launch through mise and do not contain npm or npx.
6. Publication workflows remain absent.

The current container runner suite exists to prove npm tarball installation and
npx registration. Remove that package-oriented workflow and runner machinery
rather than preserving registry behavior under another name. Cross-host
coverage moves to manifest validation plus the same direct stdio smoke test
used for both manifests. A future host end-to-end plugin installer test may be
added independently if it can run without package-registry setup.

Skill archive packaging (`pnpm run package -- <skill-path>`) remains supported. It
creates the repository's `.skill` submission format and is unrelated to npm
package publication.

## Existing installation migration

### Marketplace installations

Release the migration as plugin version `0.3.0` in every synchronized manifest.
The plugin and marketplace identifiers remain unchanged. Claude and Copilot
therefore update an existing marketplace installation in place: the host
replaces the cached plugin copy, discovers the new direct MCP manifest, and
starts the bundled server on the next session. Users with auto-update disabled
use the host's own mechanism for refreshing installed plugins; the repository documents no host commands for it.

Migration tests assert that marketplace and plugin identifiers are unchanged,
that each host-format manifest exposes exactly one `stuffbucket` MCP server,
and that the skill-name fixture preserves every pre-migration skill name except the single intentional removal of `update-skills`. The repository never deletes
user-authored skill data or settings.

### Legacy npx configurations

A manually configured MCP entry that runs
`npx -y -p @stuffbucket/skills stuffbucket-skills` is outside marketplace
control and cannot be rewritten safely by this repository. The already
published package is not unpublished, so such entries continue to run their
last published version, but they no longer receive repository updates.

Document a one-time migration for each supported host:

1. Remove or disable the explicit npx-based `stuffbucket` MCP entry.
2. Add the Stuffbucket marketplace and install the existing `stuffbucket`
   plugin identifier.
3. Start a new session and verify `list_skills` and `get_skill`.

The order prevents duplicate server registrations. Documentation must label the
old package path as frozen rather than broken or automatically migrated. The
repository does not execute a cleanup command or edit user-level host settings.

### Existing repository checkouts

Changing the tracked root MCP symlinks to regular local-development configs is
a normal Git file-type update. After pulling, contributors run `mise install`,
`pnpm install --frozen-lockfile`, and `pnpm run setup`. No destructive cleanup
of an existing checkout or global package cache is required.

## GitHub Actions

The conversion covers `lint.yml`, `deploy-pages.yml`, `skill-submission.yml`,
`skill-pr.yml`, and `skill-pr-autogen.yml`. The package-oriented
`cli-runners.yml` is removed with its npx runner machinery, while the already
removed publication/version-push workflows remain absent.

All remaining JavaScript jobs use a full-SHA-pinned `jdx/mise-action`, the
committed `mise.toml`, and:

```sh
pnpm install --frozen-lockfile
```

Remove `actions/setup-node`, npm caching, nested site installs, and all `npm`
or `npx` command invocations from active workflows. CI cache behavior, if
enabled, caches pnpm's content-addressed store and never substitutes for the
frozen lockfile check.

The workflow conversion preserves these trust boundaries:

- `skill-submission` installs dependencies from trusted repository files before
  extracting the submitted archive.
- Its validation job remains `contents: read`, uses
  `persist-credentials: false`, and runs validation only there.
- Its write-capable publication/result job does not run validation or any code
  from the extracted archive.
- Archive SHA-256 handoff verification remains unchanged.
- `skill-pr-autogen` continues to run generation scripts checked out from
  trusted `main`, not scripts from the pull request.
- Action pins and existing least-privilege permissions remain intact.

The Pages job installs the root workspace once and invokes the filtered site
build. With lifecycle scripts disabled, no ONNX CUDA downloader runs and
workflows no longer carry install-command-specific flags.

## Versioning and generated files

`package.json#version` remains the version seed for plugin manifests even
though the root is private. `scripts/bump-version.js` uses pnpm commands and
updates both marketplace manifests, the Claude plugin manifest, and the
Agent Plugins 1.0 root plugin manifest. It then rebuilds indexes, `llms.txt`,
README output, and the MCP bundle before running the existing version check.
It does not generate or publish a registry package and does not create tags or
releases.

The old audit remediation design is retained as a historical record, with a
short note that its npm distribution exit criterion was later superseded by
this design. Historical implementation plans are not mass-edited. Active docs,
workflow-generated comments, issue templates, the site landing page, README,
CONTRIBUTING files, and `CLAUDE.md` move to mise/pnpm and plugin-marketplace
installation guidance.

Generated README skill descriptions may legitimately mention npm when a skill
teaches npm. Such catalog content is not a repository tooling or distribution
path and must not be rewritten merely to eliminate the word.

## Documentation and user experience

The primary installation path becomes the existing GitHub-hosted marketplace:

- Claude Code: add `stuffbucket/skills` as a marketplace and install the
  `stuffbucket` plugin.
- Copilot CLI: install from the repository/marketplace using the existing
  plugin manifest.

Remove the npm badge, `npm install @stuffbucket/skills`, npx MCP snippets, npm
cache/offline claims, and package-bin descriptions. State the runtime
requirement plainly: plugin installation is registry-free, but the bundled MCP
server requires Node 24 or newer on `PATH`. Repository contributors get that
runtime through mise.

Contributor commands use `mise install`, `pnpm install --frozen-lockfile`, and
`pnpm run <script>` (or an unambiguous pnpm shorthand such as `pnpm test`).
Submission instructions continue to produce `.skill` archives with
`pnpm run package -- <skill-path>`.

## Active-source npm exclusion rule

After migration, no active first-party repository tooling, workflow, local MCP
configuration, contributor instruction, or consumer instruction may invoke
`npm` or `npx`, or depend on an npm lockfile/tarball. A regression test scans
that active surface.

The scan explicitly excludes:

- canonical skill bodies, templates, references, and assets whose subject may
  legitimately be npm;
- generated catalog descriptions copied from those skills;
- historical plans and specifications;
- the regression assertion that npm publication workflows are absent.

This rule prevents accidental restoration of the removed path without
corrupting educational catalog content.

## Migration sequence

1. Establish mise, the pnpm workspace, lifecycle-script policy, and one frozen
   lockfile; prove a clean install and site build.
2. Convert package scripts and version tooling while tests still exercise the
   source server.
3. Add path-resolution tests, build the plugin-owned runtime, and replace host
   and local MCP manifests.
4. Replace npm package/npx tests and runners with plugin runtime tests.
5. Convert workflows one at a time while preserving each job's permissions and
   trust source.
6. Update active docs, templates, site copy, and generated files.
7. Run a clean mise/pnpm bootstrap, full CI, site build, direct MCP smoke tests,
   workflow lint, generated-file checks, and the active-source npm exclusion
   scan.

## Acceptance criteria

- `mise install` selects Node `24.22.3` and pnpm `12.25.1`.
- A clean `pnpm install --frozen-lockfile` at the root installs both workspace
  projects with `ignoreScripts: true` and executes no lifecycle scripts.
- Only `pnpm-lock.yaml` exists; neither npm lockfile remains.
- `pnpm run ci` and the filtered site build pass.
- Install runs no package lifecycle scripts, including the former ONNX CUDA
  download hook.
- No active workflow uses `actions/setup-node`, npm, or npx.
- The root workspace is private and has no npm package `bin`, `files`, or
  publish lifecycle.
- The npm publication workflows remain absent.
- Claude and Copilot plugin manifests coexist with synchronized identity and
  version metadata; their MCP manifests both launch the committed bundle
  directly.
- The Copilot root `plugin.json` and `mcp.json` use the Agent Plugins 1.0.0
  schema URLs.
- Version `0.3.0` retains the existing marketplace/plugin identifiers so
  marketplace installations update in place.
- Legacy npx users receive a one-time, duplicate-safe marketplace migration
  procedure; their last published package remains available but frozen.
- The bundle runs from a staged plugin directory with no `node_modules` and
  serves real skill content.
- Local MCP configs run through mise without registry access.
- Active consumer and contributor docs describe plugin distribution and
  mise/pnpm commands only.
- Existing safe archive extraction and privilege-separation tests still pass.

## Builder calls left open

The implementation plan may choose exact test file boundaries, helper module
names, and the pinned SHA of the current `jdx/mise-action` release. These
choices do not change the migration's behavior or compatibility contract.
