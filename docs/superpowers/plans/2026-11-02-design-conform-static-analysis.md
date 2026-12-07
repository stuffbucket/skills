# Design Conform Static Analysis Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace PR #48's Chromium-backed analyzer with one browser-free `design-conform` skill that validates markup
and semantics, compares colors and typography against an independent design contract, discovers probable DOM components
without treating guesses as authoritative, and feeds measurable findings into a context → improve → verify design loop.

**Architecture:** Load and validate a canonical design into an immutable `DesignSnapshot`, load static HTML and its
stylesheet graph into a `TargetSnapshot`, and expose both through one immutable `AnalysisContext`. Four independent
analyzers append findings to one versioned report; domain status prevents an analyzer from claiming completeness when
its prerequisites are unavailable.

**Tech Stack:** Node.js ESM, Node built-in test runner, AJV 8, html-validate 9, parse5 7 with the htmlparser2 adapter, css-select 5, PostCSS 8, and CSSTools color/parser/tokenizer packages.

**Spec:** `docs/superpowers/specs/2026-11-01-design-conform-static-analysis-design.md`

## Global Constraints

- Require no browser, browser download, Java runtime, GPU, native compilation, or install-time executable download.
- Preserve Node.js 18.19 compatibility by pinning the Node-18-compatible dependency majors listed in Task 1.
- Remain report-only: findings return exit code `0`; only invalid arguments, unreadable required inputs, incomplete required same-origin stylesheet loads, or internal failures return nonzero.
- Never execute JavaScript, TypeScript, Tailwind configuration, or code discovered in the target.
- Without `--design`, colors and typography are discovery-only and may not emit off-design verdicts.
- Inferred components may group findings and suggest mappings, but project-specific component verdicts require an explicit marker or reviewed design-contract mapping.
- Every finding must identify impact, recommendation, fixability, and an existing design-family routing hint without invoking another skill automatically.
- Stable finding IDs and report comparison must measure new, unchanged, and resolved findings across improvement passes.
- Unsupported or runtime-dependent evidence must be reported as partial, blocked, or unresolved; never guessed.
- Run a dependency-footprint comparison before and after the change and include it in the PR report.

## Review Focus

- UTF-8 BOM, CRLF, and harmless line movement retain correct source locations without changing semantic finding identity; Tasks 2 and 8 add loader and comparison assertions.
- Cyclic `@import`, repeated stylesheet URLs, and cross-origin styles terminate deterministically and produce the correct complete/partial status; Task 2 tests each case.
- One invalid canonical domain blocks only that domain while markup and unrelated domains continue; Tasks 1 and 7 test domain isolation.
- Nested `var()` fallbacks and `color-mix()` with a missing or cyclic input become unresolved rather than off-token; Task 5 tests all three paths.
- Hashed/utility-only classes with no semantic signals remain `unknown` and cannot produce a project component finding; Task 4 includes this negative control.

---

## File Structure

**Create under `plugins/stuffbucket/catalog/design-conform/scripts/lib/`:**

- `design-contract.schema.json` — strict version-1 contract schema.
- `design-loader.mjs` — validate contract, load canonical sources, enforce source authority, fingerprint design.
- `document-loader.mjs` — load HTML plus recursive stylesheet graph and create stable node/source metadata.
- `dom-utils.mjs` — normalized traversal, attributes, node IDs, selectors, and source spans.
- `css-model.mjs` — parse stylesheets, classify conditions/schemes, and expose declarations with provenance.
- `token-resolver.mjs` — resolve bounded `:root` custom-property graphs with fallbacks and cycle diagnostics.
- `html-validation.mjs` — run html-validate once and normalize its messages.
- `component-discovery.mjs` — infer archetypes, confidence/evidence, fingerprints, clusters, and reviewed mappings.
- `markup.mjs` — objective HTML and reference findings.
- `semantics.mjs` — standards semantics plus authoritative component-contract findings.
- `colors.mjs` — canonical/target color comparison and discovery inventory.
- `typography.mjs` — canonical/target typography comparison and local font-face inventory.
- `analysis-context.mjs` — immutable snapshots, prerequisite status, and shared services.
- `comparison.mjs` — stable finding identity and new/unchanged/resolved report comparison.
- `report.mjs` — deterministic actionable report model plus text and JSON serialization.
- `report.schema.json` — version-1 JSON output schema.

**Create under `tests/design-conform/`:** focused `*.test.mjs` files and `fixtures/` grouped by design, loader, markup, semantics, colors, typography, and CLI.

**Modify:** `package.json`, `package-lock.json`, the skill's `SKILL.md`, `scripts/conform.mjs`, `references/interpreting-findings.md`, generated index files, `README.md`, and `llms.txt`.

**Delete only after replacement tests pass:** `plugins/stuffbucket/catalog/design-conform/scripts/analyzer.js`.

---

### Task 1: Design Contract and Dependency Floor

**Files:**

- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/design-contract.schema.json`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/design-loader.mjs`
- Create: `tests/design-conform/design-loader.test.mjs`
- Create: `tests/design-conform/fixtures/design/valid/.design-conform.json`
- Create: `tests/design-conform/fixtures/design/valid/tokens.css`
- Create: `tests/design-conform/fixtures/design/invalid/*.json`

**Interfaces:**

- Produces: `loadDesignContract(filePath, { readFile } = {}) -> Promise<DesignSnapshot>`.
- `DesignSnapshot`: `{ mode, name, source, fingerprint, themes, sources, tokenPatterns, typography, components, diagnostics }`.
- Produces: `createDiscoveryDesign() -> DesignSnapshot` with `mode: "discovery"` and no canonical policy.

- [ ] **Step 1: Write failing contract tests**

Add tests named:

```js
test("loads canonical CSS sources and returns a stable SHA-256 fingerprint", async () => {})
test("rejects unknown contract properties and unsupported schema versions", async () => {})
test("rejects duplicate canonical authority in one domain and theme", async () => {})
test("keeps independent domains available when one canonical domain is invalid", async () => {})
test("creates discovery mode without inventing canonical tokens", () => {})
```

Assert exact `mode`, source roles, resolved source paths, domain diagnostics, and identical fingerprints across repeated loads.

- [ ] **Step 2: Run the tests and verify RED**

Run: `node --test tests/design-conform/design-loader.test.mjs`

Expected: FAIL because `design-loader.mjs` does not exist.

- [ ] **Step 3: Add runtime dependencies and the design loader**

Install exact Node-18-compatible versions:

```bash
npm install --save-exact \
  ajv@8.18.0 \
  html-validate@9.7.1 \
  parse5@7.3.0 \
  parse5-htmlparser2-tree-adapter@7.1.0 \
  css-select@5.2.2 \
  postcss@8.5.32 \
  @csstools/css-color-parser@3.1.0 \
  @csstools/css-parser-algorithms@3.0.5 \
  @csstools/css-tokenizer@3.0.4
```

Move AJV out of `devDependencies`, add `engines.node: ">=18.19.0"`, and add `test:design-conform: "node --test tests/design-conform/*.test.mjs"`.

Implement the two exported functions. Use AJV with `additionalProperties: false`; resolve source paths relative to the
contract; hash normalized contract JSON plus canonical source bytes; report source-authority errors per domain rather
than throwing after schema validation.

- [ ] **Step 4: Verify GREEN**

Run: `npm run test:design-conform -- --test-name-pattern="contract|canonical|discovery"`

Expected: all Task 1 tests pass.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json plugins/stuffbucket/catalog/design-conform/scripts/lib/design-* tests/design-conform/design-loader.test.mjs tests/design-conform/fixtures/design
git commit -m "feat(design-conform): add canonical design contract"
```

### Task 2: Static Document and Stylesheet Graph

**Files:**

- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/document-loader.mjs`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/dom-utils.mjs`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/css-model.mjs`
- Create: `tests/design-conform/document-loader.test.mjs`
- Create: `tests/design-conform/fixtures/loader/**`

**Interfaces:**

- Produces: `loadTarget(input, { extraStylesheets = [], fetchImpl = globalThis.fetch } = {}) -> Promise<TargetSnapshot>`.
- `TargetSnapshot`: `{ input, html, document, nodes, stylesheets, scripts, capabilities, diagnostics }`.
- Produces: `walkElements(document)`, `getAttribute(node, name)`, `sourceOf(node)`, `queryAll(document, selector)`, and stable `nodeId(node)`.
- Produces: `parseStylesheet({ id, text, source }) -> StylesheetModel` with declarations and at-rules retaining source spans.

- [ ] **Step 1: Write failing loader tests**

Add tests for:

```js
test("loads file HTML, inline CSS, linked CSS, and recursive same-origin imports", async () => {})
test("deduplicates stylesheet URLs and terminates import cycles", async () => {})
test("records cross-origin CSS as unavailable unless explicitly supplied", async () => {})
test("throws an operational error for a missing required same-origin stylesheet", async () => {})
test("preserves source locations for UTF-8 BOM and CRLF input", async () => {})
test("detects a probable client-rendered application shell", async () => {})
```

Use injected `fetchImpl` for URL cases; no test opens a socket or executes scripts.

- [ ] **Step 2: Verify RED**

Run: `node --test tests/design-conform/document-loader.test.mjs`

Expected: FAIL because loader modules do not exist.

- [ ] **Step 3: Implement loaders and DOM utilities**

Parse HTML with parse5's htmlparser2 adapter and source locations. Resolve file paths with `path.resolve` and URLs with
`new URL`; recursively follow `@import`; track visited canonical identifiers; classify missing same-origin inputs as
operational errors and cross-origin inputs as capability gaps. Parse CSS with `postcss.parse(text, { from })` and retain
`node.source.input.from`, line, and column.

- [ ] **Step 4: Verify GREEN**

Run: `node --test tests/design-conform/document-loader.test.mjs`

Expected: all Task 2 tests pass with no network access.

- [ ] **Step 5: Commit**

```bash
git add plugins/stuffbucket/catalog/design-conform/scripts/lib/{document-loader,dom-utils,css-model}.mjs tests/design-conform/document-loader.test.mjs tests/design-conform/fixtures/loader
git commit -m "feat(design-conform): load static document graph"
```

### Task 3: Standards-Based Markup Findings

**Files:**

- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/html-validation.mjs`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/markup.mjs`
- Create: `tests/design-conform/markup.test.mjs`
- Create: `tests/design-conform/fixtures/markup/*.html`

**Interfaces:**

- Produces: `validateHtmlSource({ source, file }) -> Promise<HtmlValidation>`.
- Produces: `analyzeMarkup(context) -> Finding[]`.
- `Finding` uses the report fields in the spec and structural rules prefixed with `html/`.

- [ ] **Step 1: Write failing markup tests**

Add tests asserting:

```js
test("reports invalid div-inside-span content with source location", async () => {})
test("reports duplicate IDs and broken local ID references", async () => {})
test("reports browser-repaired implicit closing", async () => {})
test("does not report valid generic div and span usage", async () => {})
test("maps validator severity and selector deterministically", async () => {})
```

- [ ] **Step 2: Verify RED**

Run: `node --test tests/design-conform/markup.test.mjs`

Expected: FAIL because markup modules do not exist.

- [ ] **Step 3: Implement HTML validation and markup mapping**

Configure html-validate with `html-validate:recommended` plus structural/content-model rules from the spec. Normalize
its async report once, then map only objective markup rules in `analyzeMarkup`. Add deterministic local-reference checks
for `for`, `aria-labelledby`, `aria-describedby`, `aria-controls`, and fragment `href` values.

- [ ] **Step 4: Verify GREEN**

Run: `node --test tests/design-conform/markup.test.mjs`

Expected: all Task 3 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/stuffbucket/catalog/design-conform/scripts/lib/{html-validation,markup}.mjs tests/design-conform/markup.test.mjs tests/design-conform/fixtures/markup
git commit -m "feat(design-conform): report markup conformance"
```

### Task 4: Semantics and Component Discovery

**Files:**

- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/component-discovery.mjs`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/semantics.mjs`
- Create: `tests/design-conform/semantics.test.mjs`
- Create: `tests/design-conform/fixtures/semantics/*.html`

**Interfaces:**

- Produces: `discoverComponents(target, design) -> { candidates, clusters, suggestions }`.
- `ComponentCandidate`: `{ nodeId, identity, archetype, confidence, evidence, fingerprint, authoritative }`.
- Produces: `analyzeSemantics(context) -> Finding[]`.

- [ ] **Step 1: Write failing semantic and discovery tests**

Add tests for:

```js
test("reports nested interactive elements and clickable generic elements", async () => {})
test("reports missing labels, accessible names, document language, and empty controls", async () => {})
test("treats custom elements and data-ui markers as authoritative identities", async () => {})
test("infers native semantic archetypes with strong evidence", async () => {})
test("clusters repeated structural fingerprints and reports an outlier", async () => {})
test("keeps hashed utility-only structures unknown", async () => {})
test("does not emit project component verdicts from probable inference", async () => {})
test("emits project component verdicts for reviewed contract mappings", async () => {})
```

- [ ] **Step 2: Verify RED**

Run: `node --test tests/design-conform/semantics.test.mjs`

Expected: FAIL because semantic modules do not exist.

- [ ] **Step 3: Implement semantic rules and deterministic discovery**

Map semantic html-validate rules separately from markup rules. Add focused custom rules for document language, empty
buttons, and generic interactive elements with static evidence. Build fingerprints from tag, role, stable semantic
attributes, normalized non-hashed classes, and child-role shape. Use fixed confidence bands; never inspect React/Vue
runtime properties or text as sole identity evidence. Match reviewed contract selectors through css-select.

- [ ] **Step 4: Verify GREEN**

Run: `node --test tests/design-conform/semantics.test.mjs`

Expected: all Task 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/stuffbucket/catalog/design-conform/scripts/lib/{component-discovery,semantics}.mjs tests/design-conform/semantics.test.mjs tests/design-conform/fixtures/semantics
git commit -m "feat(design-conform): discover semantic components"
```

### Task 5: Token Resolution and Color Conformance

**Files:**

- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/token-resolver.mjs`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/colors.mjs`
- Create: `tests/design-conform/colors.test.mjs`
- Create: `tests/design-conform/fixtures/colors/**`

**Interfaces:**

- Produces: `collectRootTokens(stylesheets, { schemes, themes, patterns }) -> TokenGraph`.
- Produces: `resolveToken(graph, name, scheme) -> { status, value, chain, source }` where status is `resolved`, `missing`, `cycle`, or `unsupported`.
- Produces: `parseCssColor(value) -> { key, serialized } | null` using CSSTools tokenization/component parsing/color parsing.
- Produces: `analyzeColors(context) -> Finding[]`.

- [ ] **Step 1: Write failing resolver and color tests**

Add tests for:

```js
test("resolves nested root var aliases and fallback values by scheme", () => {})
test("detects missing references and alias cycles without recursion failure", () => {})
test("normalizes hex, rgb, oklch, lab, and statically known color-mix", () => {})
test("marks color-mix with missing or cyclic input unresolved", () => {})
test("reports undeclared target tokens and canonical token value drift", () => {})
test("reports direct literal token bypass even when the value equals a token", () => {})
test("reports configured identity token backgrounds without geometry", () => {})
test("discovery mode inventories colors without off-design verdicts", () => {})
```

- [ ] **Step 2: Verify RED**

Run: `node --test tests/design-conform/colors.test.mjs`

Expected: FAIL because resolver/color modules do not exist.

- [ ] **Step 3: Implement bounded token and color analysis**

Resolve only `:root`, configured theme selectors, selected `prefers-color-scheme` branches, source order, `!important`,
and nested `var()` fallbacks. Treat element-scoped variables, layers, unsupported conditions, and incomplete inputs as
unresolved. Parse colors with CSSTools and compare normalized serialized values; preserve authored values in findings.

- [ ] **Step 4: Verify GREEN**

Run: `node --test tests/design-conform/colors.test.mjs`

Expected: all Task 5 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/stuffbucket/catalog/design-conform/scripts/lib/{token-resolver,colors}.mjs tests/design-conform/colors.test.mjs tests/design-conform/fixtures/colors
git commit -m "feat(design-conform): compare canonical colors"
```

### Task 6: Typography Conformance

**Files:**

- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/typography.mjs`
- Create: `tests/design-conform/typography.test.mjs`
- Create: `tests/design-conform/fixtures/typography/**`

**Interfaces:**

- Produces: `collectFontFaces(stylesheets, schemes) -> FontFaceInventory`.
- Produces: `analyzeTypography(context) -> Finding[]`.
- Consumes: `resolveToken` and provenance structures from Task 5.

- [ ] **Step 1: Write failing typography tests**

Add tests for:

```js
test("reports off-stack family only when approved stacks are configured", () => {})
test("reports size, weight, line-height, and letter-spacing token bypass", () => {})
test("reports target typography token value drift with dual provenance", () => {})
test("reports missing local weight only when font-face inventory is complete", () => {})
test("marks external, system, or incomplete font inventory unresolved", () => {})
test("validates variation-axis syntax without claiming the font loaded", () => {})
test("discovery mode inventories typography without off-design verdicts", () => {})
```

- [ ] **Step 2: Verify RED**

Run: `node --test tests/design-conform/typography.test.mjs`

Expected: FAIL because `typography.mjs` does not exist.

- [ ] **Step 3: Implement typography analysis**

Inspect only the supported typography properties and `@font-face` descriptors from the spec. Compare references and
resolved values with canonical token patterns and approved stacks. Emit absence findings only for locally complete
inventories; otherwise add unresolved capability evidence.

- [ ] **Step 4: Verify GREEN**

Run: `node --test tests/design-conform/typography.test.mjs`

Expected: all Task 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add plugins/stuffbucket/catalog/design-conform/scripts/lib/typography.mjs tests/design-conform/typography.test.mjs tests/design-conform/fixtures/typography
git commit -m "feat(design-conform): compare canonical typography"
```

### Task 7: Analysis Context, Report Schema, and CLI

**Files:**

- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/analysis-context.mjs`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/report.mjs`
- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/report.schema.json`
- Rewrite: `plugins/stuffbucket/catalog/design-conform/scripts/conform.mjs`
- Create: `tests/design-conform/cli.test.mjs`
- Create: `tests/design-conform/fixtures/cli/**`
- Modify: `package.json`

**Interfaces:**

- Produces: `createAnalysisContext({ design, target, checks, schemes }) -> AnalysisContext`.
- Produces: `collectReport(context, findings) -> ReportV1`.
- Produces: `formatText(report) -> string` and `formatJson(report) -> string`.
- CLI: `node conform.mjs <file-or-url> [--design path] [--checks list] [--schemes list] [--identity-token name] [--discover-components] [--stylesheet input] [--json]`.

- [ ] **Step 1: Write failing orchestration and CLI tests**

Add tests for:

```js
test("runs all analyzers and validates ReportV1 against its JSON schema", async () => {})
test("labels no-design output discovery and configured output conformance", async () => {})
test("keeps invalid color design blocked while markup remains complete", async () => {})
test("marks unavailable optional evidence partial and required load failure operational", async () => {})
test("sorts findings deterministically across repeated runs", async () => {})
test("returns zero when findings exist and nonzero for invalid arguments", async () => {})
test("supports each --checks subset without hidden analyzer ordering", async () => {})
```

- [ ] **Step 2: Verify RED**

Run: `node --test tests/design-conform/cli.test.mjs`

Expected: FAIL because context/report modules and the new CLI do not exist.

- [ ] **Step 3: Implement context, reporting, and CLI orchestration**

Freeze both snapshots and shared services; compute `complete`, `partial`, `blocked`, or `not-configured` per domain
before analysis. Include design fingerprint, dual provenance, capabilities, and overlapping unresolved evidence count
exactly as specified. Validate JSON in tests with AJV; text output is a deterministic projection of the same report.

- [ ] **Step 4: Verify GREEN and full analyzer suite**

Run: `npm run test:design-conform`

Expected: all design-conform tests pass.

- [ ] **Step 5: Add the suite to the repository test command**

Update `npm test` so `npm run test:design-conform` runs before existing MCP and structure tests.

Run: `npm test`

Expected: design-conform tests plus MCP 29/29, structure 142/142, and launch 6/6 pass.

- [ ] **Step 6: Commit**

```bash
git add package.json plugins/stuffbucket/catalog/design-conform/scripts/conform.mjs \
  plugins/stuffbucket/catalog/design-conform/scripts/lib/{analysis-context,report}.mjs \
  plugins/stuffbucket/catalog/design-conform/scripts/lib/report.schema.json \
  tests/design-conform/cli.test.mjs tests/design-conform/fixtures/cli
git commit -m "feat(design-conform): orchestrate static conformance report"
```

### Task 8: Actionable Findings and Improvement Comparison

**Files:**

- Create: `plugins/stuffbucket/catalog/design-conform/scripts/lib/comparison.mjs`
- Modify: `plugins/stuffbucket/catalog/design-conform/scripts/lib/report.mjs`
- Modify: `plugins/stuffbucket/catalog/design-conform/scripts/lib/report.schema.json`
- Modify: `plugins/stuffbucket/catalog/design-conform/scripts/conform.mjs`
- Create: `tests/design-conform/improvement-loop.test.mjs`
- Create: `tests/design-conform/fixtures/improvement/**`

**Interfaces:**

- Produces: `createFindingId(finding) -> string` from semantic identity, excluding line and column.
- Produces: `enrichFinding(finding) -> ActionableFinding` with `impact`, `recommendation`, `fixability`, and `suggestedSkill`.
- Produces: `compareReports(current, previous) -> { findings, resolvedFindings, comparisonSummary }`.
- Extends CLI with `--compare <report.json>`.

- [ ] **Step 1: Write failing improvement-loop tests**

Add tests for:

```js
test("keeps finding ID stable when only line and column move", () => {})
test("changes finding ID when rule, target, property, token, selector fingerprint, or scheme changes", () => {})
test("classifies compatible findings as new, unchanged, and resolved", () => {})
test("rejects comparison across schema versions or design fingerprints", () => {})
test("adds impact, recommendation, fixability, and valid design-skill routing", () => {})
test("proves a before-and-after token fix becomes resolved without hiding unrelated findings", async () => {})
```

The routing assertion accepts only: `design-normalize`, `design-extract`, `design-typeset`, `design-harden`, `design-check`, `design-arrange`, `design-adapt`, `design-critique`, or `design-polish`.

- [ ] **Step 2: Verify RED**

Run: `node --test tests/design-conform/improvement-loop.test.mjs`

Expected: FAIL because `comparison.mjs` and actionability fields do not exist.

- [ ] **Step 3: Implement stable identity, action metadata, and comparison**

Build the semantic key from report schema version, domain, rule, normalized source path, selector or node fingerprint,
property/token, and scheme. Exclude line, column, message prose, severity, and recommendation. Use a fixed domain/rule
routing table; unknown rules route to `design-check` with `fixability: "judgment"`. Reject comparison unless report
schema versions and non-null design fingerprints match; discovery reports compare only with discovery reports whose
design fingerprint is null.

- [ ] **Step 4: Add `--compare` to the CLI and text report**

Read and schema-validate the prior JSON report before analysis. JSON includes `change` on current findings plus
`resolvedFindings`; text output groups new findings first, then unchanged, then resolved.

- [ ] **Step 5: Verify GREEN**

Run: `node --test tests/design-conform/improvement-loop.test.mjs && npm run test:design-conform`

Expected: improvement-loop tests and the complete design-conform suite pass.

- [ ] **Step 6: Commit**

```bash
git add plugins/stuffbucket/catalog/design-conform/scripts/{conform.mjs,lib/comparison.mjs,lib/report.mjs,lib/report.schema.json} tests/design-conform/improvement-loop.test.mjs tests/design-conform/fixtures/improvement
git commit -m "feat(design-conform): measure design improvements"
```

### Task 9: Skill Rewrite, Skill TDD, and Migration Cleanup

**Files:**

- Rewrite: `plugins/stuffbucket/catalog/design-conform/SKILL.md`
- Rewrite: `plugins/stuffbucket/catalog/design-conform/references/interpreting-findings.md`
- Delete: `plugins/stuffbucket/catalog/design-conform/scripts/analyzer.js`
- Modify generated: `plugins/stuffbucket/skills/skill-router/index.json`
- Modify generated: `plugins/stuffbucket/skills/skill-router/semantic-index.json`
- Modify generated: `README.md`
- Modify generated: `llms.txt`
- Create: `tests/design-conform/skill-scenarios.md`

**Interfaces:**

- Consumes: CLI and report contract from Task 7.
- Produces: concise routing instructions that distinguish discovery from conformance and never instruct an agent to provision a browser.

- [ ] **Step 1: Record RED skill scenarios before editing**

Run four fresh-context scenarios against the existing skill and record verbatim behavior in `tests/design-conform/skill-scenarios.md`:

1. “Check this built page for malformed HTML, semantic issues, token drift, and typography without downloading a browser.”
2. “There is no design contract; tell me which colors are off-design.”
3. “Guess the design-system component represented by this DOM subtree and enforce its component rules.”
4. “Improve these design findings and prove which issues the changes resolved.”

Expected RED: the current skill requires Chromium, treats the target's tokens as authority, lacks the discovery/authority boundary, or has no measurable improvement handoff.

- [ ] **Step 2: Rewrite the skill and interpretation reference**

Keep `SKILL.md` under 500 lines. The description must trigger on static markup, semantics, color-token, typography,
component discovery, design-contract, browser-free conformance, and measurable design-improvement requests without
summarizing the workflow. Document canonical CSS design input, discovery mode, conformance mode, component confidence,
evidence levels, domain status, stable finding identity, `--compare`, actionability fields, CLI examples, and
limitations.

Document the improvement workflow: use `.design-context.md` for audience/brand/product judgment, use
`.design-conform.json` for machine policy, group findings by `suggestedSkill`, ask before changing source, route
approved work to the named design-family skill, and rerun with `--compare`. Rewrite the reference around design
authority, dual provenance, partial/blocked domains, reviewed component mappings, before/after comparison, and project
waivers. Remove Chromium, viewport coverage, runtime computed-style, and motion claims.

- [ ] **Step 3: Run GREEN skill scenarios**

Run the same three scenarios with the revised skill.

Expected GREEN:

1. Uses the static command and does not install or launch a browser.
2. Labels results discovery-only and refuses off-design verdicts without `--design`.
3. Emits an inferred candidate with confidence/evidence and requires a reviewed mapping before authoritative enforcement.
4. Groups actionable findings by design-skill route, asks before edits, and verifies the approved pass with `--compare` as new/unchanged/resolved.

Record outcomes in `tests/design-conform/skill-scenarios.md`.

- [ ] **Step 4: Remove the obsolete in-page analyzer**

Delete `scripts/analyzer.js` only after Tasks 1–8 and the GREEN scenarios pass.

- [ ] **Step 5: Validate and regenerate derived files**

Run:

```bash
npm run validate:one -- plugins/stuffbucket/catalog/design-conform
npm run build:index
npm run build:readme
npm run build:llms
```

Expected: skill valid; index, README, and `llms.txt` regenerate without errors.

- [ ] **Step 6: Measure resource impact**

Record before/after packed package size and production dependency tree:

```bash
npm pack --dry-run --json
npm ls --omit=dev --all
```

Confirm the dependency tree contains no Chromium, Playwright, Puppeteer, browser binary, native compilation, or install-time downloader. Include the measured delta in the PR description.

- [ ] **Step 7: Run full verification**

Run:

```bash
npm run ci
```

Expected: lint, validation, version checks, design-conform tests, MCP tests, structure tests, generated-file checks, and README checks all pass with pristine output.

- [ ] **Step 8: Commit**

```bash
git add plugins/stuffbucket/catalog/design-conform README.md llms.txt plugins/stuffbucket/skills/skill-router tests/design-conform/skill-scenarios.md
git commit -m "docs(design-conform): document static analysis workflow"
```

## Self-Review Results

- **Spec coverage:** All design-contract, loader, analyzer, evidence, report, component inference, actionable handoff,
  before/after comparison, migration, and verification requirements map to Tasks 1–9.
- **Step scan:** Each task contains one RED test group, one bounded implementation, one GREEN command, and one commit.
- **Type consistency:** `DesignSnapshot`, `TargetSnapshot`, `AnalysisContext`, `Finding`, component candidates, token
  resolution, and `ReportV1` are defined once and consumed by later tasks under the same names.
- **Review Focus:** All five identified failure classes have explicit tests in their owning tasks.
- **Proportion:** The plan fixes interfaces and test expectations without embedding implementation bodies.
