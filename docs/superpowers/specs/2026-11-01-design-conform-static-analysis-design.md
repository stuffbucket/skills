# Design Conform Static Analysis

## Intent

Replace PR #48's browser-backed `design-conform` implementation with a deterministic, browser-free report covering four domains:

1. markup correctness,
2. semantic correctness,
3. color-token conformance, and
4. typography conformance.

The skill remains report-only. It records facts, source locations, and evidence levels; it does not impose project policy or fail because findings exist.

## Why one skill

Keep these domains in one `design-conform` skill rather than creating four independently invoked skills.

All four domains inspect the same document, share source locations and selectors, and need one coherent report. Separate
skills would duplicate loading and parsing, create routing ambiguity, and require conversational state to pass between
agents. Instead, implement each domain as an independent analyzer module under one deterministic command.

The command is the handoff boundary. The skill instructs an agent when and how to run it; scripts produce the facts. No analyzer depends on an agent remembering another skill's prose or output.

## Goals

- Require no browser, browser download, Java runtime, GPU, or native compilation.
- Accept built HTML from a local file or an HTTP(S) URL.
- Parse markup using standards-compatible HTML parsing.
- Report definite syntax/content-model errors separately from semantic heuristics.
- Consume an independent, machine-readable design contract when making project-specific conformance claims.
- Inventory color and typography declarations from inline and linked stylesheets.
- Resolve custom-property aliases where the value can be determined statically.
- Discover probable component archetypes from DOM evidence without presenting guesses as authoritative identity.
- Evaluate light and dark `prefers-color-scheme` branches separately.
- Preserve source file, line, column, selector, and element context where available.
- Emit stable human-readable and versioned JSON reports.
- Give each finding a stable identity, impact statement, actionable recommendation, fixability classification, and design-skill routing hint.
- Compare reports across runs so an improvement pass can distinguish new, unchanged, and resolved findings.
- Make unsupported or runtime-dependent values explicit rather than approximating them.
- Keep analyzers independently testable and selectable.

## Non-goals

- Pixel geometry, viewport coverage, wrapping, clipping, overlap, or overflow measurement.
- Browser paint, compositing, opacity stacks, or final visible-color determination.
- JavaScript execution or styles inserted at runtime.
- Interaction, hover, focus, animation execution, or transition timing measurement.
- Reimplementing general CSS layout.
- Assigning pass/fail policy to design findings.
- Generative layout critique with LayoutDM or LayoutTransformer.

A client-rendered application whose initial HTML is only an application shell receives a capability warning. The command never launches a browser automatically.

## User-facing workflow

The primary command remains one report invocation:

```bash
node <skill-dir>/scripts/conform.mjs <file-or-url> [options]
```

Options:

- `--checks markup,semantics,colors,typography` selects analyzers; the default is all four.
- `--schemes light,dark` selects color-scheme branches; the default is both.
- `--json` emits the versioned report.
- `--compare <report.json>` compares the current run with a prior compatible report and classifies findings as new, unchanged, or resolved.
- `--identity-token <name>` identifies a color token whose use as a background should be reported; no viewport coverage is claimed.
- `--design <path>` supplies the canonical design contract for project-specific color, typography, and component conformance.
- `--discover-components` emits probable component archetypes, repeated structural fingerprints, and suggested contract mappings.
- `--stylesheet <path-or-url>` supplies CSS that cannot be discovered or fetched from the document; the option may be repeated.

Without `--design`, markup and standards-based semantics still run, while colors and typography operate in discovery mode and do not issue off-design verdicts.

Exit behavior:

- `0` when analysis completed, regardless of findings.
- nonzero only for operational failures such as unreadable input, failed required stylesheet loading, invalid arguments, or internal errors.

## Architecture

```text
canonical design                         target file or URL
       |                                        |
       v                                        v
 DesignLoader                            DocumentLoader
       |-- validate contract                   |-- normalized DOM
       |-- normalize token sources             |-- stylesheet graph
       `-- resolve design references           `-- source spans
       |                                        |
       v                                        v
 DesignSnapshot                         TargetSnapshot
       \                                        /
        \-------------- comparison ------------/
                         |
                  AnalysisContext
                /       |       |       \
           markup   semantics  colors  typography
                \       |       |       /
                         v
                  ReportCollector
                         |
                  text or JSON report
```

The design and target are independent inputs. Target-defined tokens never become canonical merely because they appear on `:root`.

### DesignLoader

The design loader validates `.design-conform.json`, loads its canonical sources, resolves aliases, rejects duplicate
authority and cycles, and produces an immutable `DesignSnapshot` with a content fingerprint.

Version one supports canonical CSS custom-property sources plus values declared directly in the contract. Token-name
patterns assign CSS properties to color and typography domains. JavaScript and TypeScript configuration are never
executed. DTCG JSON is a later adapter because full 2025-format support requires typed values, group extension, aliases,
JSON Pointer references, and cycle handling beyond the initial scope.

A source has one role: `canonical`, `generated`, or `supplemental`. Only canonical sources define validity. Generated
sources may be compared with their canonical origin; supplemental sources must occupy a disjoint domain or namespace.

### DocumentLoader

The loader performs all target I/O once.

For a file input, it reads the HTML and resolves relative stylesheet paths against the HTML file. For a URL input, it
fetches HTML and resolves stylesheet URLs against the document URL. Inline `<style>` blocks and `style` attributes are
retained with source context.

The initial implementation analyzes static document content only. It records scripts and signs of an application shell so the report can state that runtime DOM or styles may be absent.

Cross-origin stylesheets are not fetched implicitly. They are listed as unavailable inputs in report capabilities.
Same-origin stylesheet failure is an operational error because it makes the requested report incomplete.

### AnalysisContext

All analyzers receive one immutable context containing:

```text
design mode and design fingerprint
canonical tokens, themes, typography, and component contracts
target input identity
HTML source
normalized DOM
node IDs and source spans
stylesheet ASTs and source spans
inline declarations
selected schemes
target custom-property declarations by scheme
component candidates and structural fingerprints
per-domain prerequisite and capability status
unsupported-feature records
```

Stable node IDs are assigned for one run and used to correlate findings. The internal AST and DOM are not serialized into the public report.

### Analyzer contract

Each analyzer implements the equivalent of:

```js
analyze(context) -> Finding[]
```

Analyzers do not mutate shared context or consume one another's prose output. Shared derived facts, such as token
resolution, are services on `AnalysisContext`, not findings passed from one analyzer to another.

This avoids order-dependent results and permits each analyzer to run alone through `--checks`.

## Analyzer domains

### Markup

Markup findings are standards-based facts:

- HTML tokenizer and tree-construction parse errors,
- invalid element nesting or content models,
- duplicate IDs,
- malformed or duplicate attributes,
- invalid table, list, and form structure,
- broken local ID references,
- invalid element or attribute combinations.

Browser recovery is not treated as correctness. When source markup would be repaired into a different tree, report the source error and retain the normalized tree for later analyzers.

### Semantics

Semantic findings are classified separately from invalid markup:

- interactive behavior on non-interactive elements,
- nested interactive content,
- missing accessible names for controls,
- labels not associated with controls,
- contradictory or invalid ARIA roles and states,
- heading hierarchy gaps,
- missing document language or title,
- images without an alternative-text decision,
- empty links or buttons,
- generic containers where behavior requires a semantic element.

Semantic heuristics use `warning` or `notice`; only objective conformance errors use `error`. A generic `div` or `span` is not itself a finding.

#### Component discovery and authority

The DOM may support three different levels of component knowledge:

1. authoritative identity from custom-element names, explicit `data-ui`/`data-component` markers, or a reviewed design-contract selector;
2. strong semantic archetypes from native tags, roles, ARIA state, and structural context; and
3. probable visual/component patterns from normalized classes, repeated child shape, content roles, and stylesheet selectors.

Discovery produces candidates with a confidence band (`authoritative`, `strong`, `probable`, `weak`, or `unknown`) and
an evidence list. It also clusters repeated structural fingerprints and reports outliers within a cluster.

Inferred identity may group findings and suggest a contract mapping. It may not trigger a project-specific
component-conformance finding. Such findings require an explicit marker or a mapping accepted into the design contract.
Framework runtime internals such as React Fiber or Vue private properties are never dependencies.

### Colors

Color analysis operates on declarations and the custom-property graph rather than rendered pixels.

It will:

- inventory color-valued custom properties by scheme,
- resolve static `var()` alias chains,
- detect cycles and missing custom properties,
- normalize supported modern CSS color syntax,
- resolve `color-mix()` only when every input is statically known,
- report literal colors outside the declared token graph,
- report unresolved expressions explicitly,
- associate findings with source declarations and selectors,
- report use of the configured identity token in background declarations without geometry claims.

A declaration is not called off-token merely because it cannot be resolved. It receives an `unresolved` evidence state.

### Typography

Typography analysis covers authored and statically resolved declarations for:

- `font-family`,
- `font-size`,
- `font-weight`,
- `font-style`,
- `line-height`,
- `letter-spacing`,
- `font-stretch`,
- `font-variation-settings`, and
- relevant `@font-face` descriptors.

It will report:

- first-choice families outside declared project stacks,
- literal scale values that bypass declared typography tokens,
- unavailable custom-property references,
- requested weights or styles absent from local `@font-face` declarations,
- contradictory or malformed variation-axis declarations,
- unresolved runtime-dependent values.

The initial implementation analyzes declaration and token conformance. It does not claim that a particular font actually loaded, won browser fallback, or produced specific line geometry.

## Evidence model

Every finding includes one evidence level:

- `source`: observed directly in source.
- `resolved`: derived deterministically from source, such as a complete custom-property chain.
- `inferred`: a discovery candidate derived from several DOM signals; never an authoritative project verdict.
- `unresolved`: the value depends on unsupported syntax, unavailable CSS, runtime state, or JavaScript.

`rendered` is reserved for a future optional adapter and is not emitted by this design.

## Report contract

JSON output uses a stable top-level schema:

```json
{
  "schemaVersion": 1,
  "mode": "conformance",
  "design": {
    "name": "Stuffbucket Site",
    "source": ".design-conform.json",
    "fingerprint": "sha256:<content-hash>"
  },
  "input": {
    "kind": "file",
    "value": "dist/index.html"
  },
  "options": {
    "checks": ["markup", "semantics", "colors", "typography"],
    "schemes": ["light", "dark"]
  },
  "domains": {
    "markup": { "status": "complete", "blockedBy": [] },
    "semantics": { "status": "complete", "blockedBy": [] },
    "colors": { "status": "complete", "blockedBy": [] },
    "typography": { "status": "complete", "blockedBy": [] }
  },
  "capabilities": {
    "staticDocument": true,
    "runtimeDom": false,
    "layout": false,
    "htmlValidator": "<package>@<version>",
    "ariaBaseline": "<version>",
    "unavailableStylesheets": [],
    "unsupportedFeatures": []
  },
  "summary": {
    "error": 0,
    "warning": 0,
    "notice": 0,
    "unresolved": 0
  },
  "findings": []
}
```

`mode` is `conformance` only when a valid design contract is supplied. Otherwise it is `discovery`. Domain status is
`complete`, `partial`, `blocked`, or `not-configured`; later domains never claim completeness when a prerequisite is
open.

Each finding contains:

```json
{
  "findingId": "sha256:<stable-semantic-key>",
  "domain": "colors",
  "rule": "token-value-drift",
  "severity": "warning",
  "evidence": "resolved",
  "change": "new",
  "message": "Target token differs from the canonical design",
  "impact": "Primary actions no longer match the canonical color treatment",
  "recommendation": "Restore the canonical value or reference --color-action-primary",
  "fixability": "deterministic",
  "suggestedSkill": "design-normalize",
  "token": "--color-action-primary",
  "expected": {
    "value": "oklch(58% 0.18 255)",
    "source": { "file": "design/tokens.css", "line": 18, "column": 3 }
  },
  "actual": {
    "value": "#287cff",
    "source": { "file": "styles/site.css", "line": 84, "column": 3 }
  },
  "scheme": "light",
  "selector": ".promo",
  "nodeId": null,
  "component": null
}
```

Text output is a projection of this schema. The JSON report is the durable handoff format for CI, future adapters, or a
later child skill. It contains findings and capabilities, not the full parsed document.

### Stable identity and comparison

`findingId` is derived from semantic identity rather than line number: schema version, domain, rule, normalized source
path, selector or node fingerprint, property/token, and scheme. Moving a declaration within the same source must not
manufacture a new finding. When `--compare` is supplied, compatible current findings are marked `new` or `unchanged`,
and prior findings absent from the current run are emitted in a separate `resolvedFindings` collection. Reports with
different schema versions or design fingerprints are rejected as incompatible comparisons.

### Actionability and design-skill routing

Findings state why they matter and the next appropriate action without modifying source. `fixability` is
`deterministic`, `judgment`, or `manual`. `suggestedSkill` is selected from the existing design family:

| Finding domain | Default improvement route |
| --- | --- |
| Token or component drift | `design-normalize` |
| Repeated unstructured components | `design-extract` |
| Typography conformance | `design-typeset` |
| Markup and semantic resilience | `design-harden` |
| Accessibility and technical quality | `design-check` |
| Layout and visual hierarchy outside analyzer scope | `design-arrange` |
| Responsive behavior outside analyzer scope | `design-adapt` |
| Broader design quality | `design-critique` |
| Final refinement | `design-polish` |

Routing hints are handoff metadata, not automatic tool invocation. The skill asks before applying source changes and reruns the report after an approved improvement pass.

### Improvement loop

```text
establish .design-context.md + .design-conform.json
                         |
                         v
                  run design-conform
                         |
                         v
             group findings by domain
                         |
                         v
       route to the appropriate design skill
                         |
                         v
               apply approved changes
                         |
                         v
          rerun with --compare prior.json
                         |
                         v
          report new / unchanged / resolved
```

`.design-conform.json` carries deterministic machine policy. `.design-context.md` carries audience, brand personality,
product intent, and other judgment context for transformation skills. Neither substitutes for the other.

## Skill organization

Keep one catalog skill:

```text
plugins/stuffbucket/catalog/design-conform/
├── SKILL.md
├── scripts/
│   ├── conform.mjs
│   └── lib/
│       ├── design-loader.mjs
│       ├── design-contract.schema.json
│       ├── document-loader.mjs
│       ├── analysis-context.mjs
│       ├── component-discovery.mjs
│       ├── comparison.mjs
│       ├── report.mjs
│       ├── markup.mjs
│       ├── semantics.mjs
│       ├── colors.mjs
│       └── typography.mjs
├── references/
│   └── interpreting-findings.md
└── tests/
    └── fixtures/
```

The exact number of modules may be reduced during implementation if neighboring responsibilities remain clearer
together. Public behavior and analyzer boundaries take precedence over mirroring this tree literally.

Do not create four child skills initially. If future usage shows that a domain needs an independent trigger, the child
skill should invoke this same command with `--checks <domain>` and consume the same report schema rather than
reimplementing analysis or passing conversational summaries.

## Dependency constraints

Use pure JavaScript dependencies only. Before choosing final packages, measure their packed size and transitive dependency count.

The implementation needs four capabilities:

1. standards-compatible HTML parsing with source locations and parse errors,
2. semantic/content-model validation,
3. CSS parsing with source locations, and
4. modern CSS color parsing.

Selector matching is included only where a rule genuinely needs element context. Do not implement an unrestricted
browser cascade. Shared resolution is limited to custom properties and the typography/color properties named above.

No dependency may download executables during installation or runtime.

## Resolved implementation boundaries

### Design, token, and stack authority

Project-specific conformance requires an independent design contract:

- Canonical CSS sources and explicit contract values define valid color and typography tokens.
- Token-name patterns assign CSS custom properties to typed domains; the analyzer does not treat every target `:root` property as canonical.
- A literal used to define a canonical token seed is not itself a finding.
- A target token absent from the canonical graph is an undeclared-token finding.
- A target redefinition that differs from its canonical value is token-value drift.
- A direct target literal may be reported as a token bypass even when its value happens to equal a canonical token.
- Generic CSS families are recognized, but approved project stacks come only from the design contract.

Without a design contract, colors and typography produce inventories, malformed-value findings, unresolved references,
and suggested configuration. They do not issue off-design, off-stack, or token-drift findings.

A canonical source may not contain duplicate authority or unresolved cycles. If the design graph is open for one domain, that domain is blocked while independent domains continue.

### Static resolution boundary

Version 1 does not implement a general browser cascade. It resolves custom-property graphs within these explicit bounds:

- `:root` declarations,
- selected light/dark `prefers-color-scheme` branches,
- source order and `!important` among competing declarations in the same supported scope, and
- nested `var()` references with fallbacks.

Selector specificity, element-scoped custom properties, inheritance, cascade layers, container queries, non-color media
conditions, and `@supports` branches are retained as source evidence but marked unresolved whenever they affect a
conclusion. An analyzer may still report an authored declaration without claiming its final computed value.

### Standards boundary

Markup parsing and objective markup findings use the current standards coverage of the selected HTML conformance
dependency, whose package version is recorded in JSON capabilities. Semantic checks are a focused, named rule set
covering the cases enumerated in this design, with the supported WAI-ARIA baseline also recorded in capabilities.

The implementation does not claim exhaustive accessible-name or accessibility conformance. Rules that cannot be
established from static evidence are omitted or unresolved rather than inferred from event-handler names or class-name
conventions.

### Stylesheet dependency graph

The loader recursively follows same-origin `@import` rules, resolves relative paths or URLs, detects import cycles, and
applies supported media conditions. A failed same-origin import is an operational error when it belongs to a selected
scheme. Cross-origin styles and imports are not fetched implicitly; callers provide them with repeatable `--stylesheet`
options. Unavailable conditional branches that cannot affect a selected scheme are recorded but do not fail the run.

### JSON counting and optional fields

The version 1 JSON objects shown in this design define required fields. Inapplicable finding fields are present as
`null` so consumers do not need domain-specific shape checks. General unsupported features appear in
`capabilities.unsupportedFeatures`, each with a feature name, source location when available, and impact statement.

Severity counts are mutually exclusive across `error`, `warning`, and `notice`. `summary.unresolved` is an additional
evidence count and may overlap any severity count. The report schema documents this explicitly.

### Font-face completeness

A missing-weight or missing-style finding is emitted only when the requested family has a locally available `@font-face`
inventory sufficient to prove absence. System families, cross-origin font CSS, families with no local face declarations,
and incomplete conditional inventories produce unresolved capability records rather than absence findings.

## Handling unsupported inputs

Unsupported features are reported through capabilities and `unresolved` findings. Examples include:

- JavaScript-created DOM,
- adopted stylesheets,
- cross-origin CSS not supplied to the command,
- runtime class or theme changes,
- unsupported selectors or color functions,
- shadow roots absent from static HTML,
- layout-dependent typography.

The command must not silently skip an input that could materially change a conclusion.

## Migration from PR #48

Replace the current Chromium/CDP implementation rather than retaining it as the default.

- Rewrite `scripts/conform.mjs` as the static orchestrator.
- Remove the in-page `scripts/analyzer.js` once equivalent scoped findings are covered.
- Remove Chromium setup and browser-resolution instructions from `SKILL.md`.
- Remove viewport coverage and rendered-computation claims.
- Remove motion findings from this scope.
- Retain the report-only philosophy and waiver guidance where still applicable.
- Rewrite `references/interpreting-findings.md` around evidence levels and static limitations.
- Regenerate the skill index, README, and `llms.txt` after frontmatter changes.

## Testing strategy

Implementation follows test-driven development. Add failing tests before replacing browser behavior.

Fixtures cover at least:

- valid and invalid design contracts, duplicate authority, aliases, and cycles,
- discovery mode versus conformance mode,
- malformed nesting that browser recovery would hide,
- duplicate IDs and broken ID references,
- nested or non-semantic interactive controls,
- labels and accessible names,
- valid generic `div` and `span` negative controls,
- authoritative component markers, strong semantic archetypes, repeated fingerprints, and unknown negative controls,
- inferred candidates that never trigger authoritative component verdicts,
- light/dark canonical and target token overrides,
- nested and cyclic `var()` chains,
- modern color formats and statically resolvable `color-mix()`,
- off-token literals and unresolved runtime values,
- typography stack, scale, weight, and `@font-face` findings,
- missing and cross-origin stylesheets,
- a client-rendered application shell,
- deterministic text and JSON ordering,
- stable finding identity across line movement,
- new, unchanged, and resolved comparison results,
- rejection of incompatible schema versions or design fingerprints,
- actionable recommendation and design-skill routing metadata,
- report schema compatibility,
- exit-code behavior.

Each analyzer receives focused unit fixtures. End-to-end tests run the CLI against representative built HTML. Existing
repository validation, lint, structure tests, and full `npm test` remain required.

## Success criteria

The redesign is complete when:

- installing or running the skill never requires Chromium,
- all four domains run in one command or independently through `--checks`,
- project-specific verdicts compare against an independent, fingerprinted design contract,
- discovery mode never presents target-derived policy as canonical,
- component inference reports confidence and evidence but cannot trigger an authoritative component verdict without a reviewed mapping,
- every conclusion identifies its evidence level,
- unsupported/runtime-dependent cases are visible,
- findings include actionable source locations where source data permits,
- analyzers share one parsed context without order dependence,
- JSON output can be consumed without reading skill prose,
- every finding identifies impact, recommendation, fixability, and an appropriate design-skill route,
- a before/after run reports new, unchanged, and resolved findings with stable identities,
- the skill connects static conformance to the broader context → improve → verify design workflow without auto-editing,
- valid `div` and `span` usage produces no generic-container false positives,
- test fixtures prove each rule can detect its intended failure,
- repository CI passes with regenerated derived files.
