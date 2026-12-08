---
name: design-conform
description: Use when checking built HTML or a URL for malformed markup, semantic or accessibility issues, color-token or typography drift, or design-system component misuse without launching or downloading a browser; when asked which colors or fonts are off-design, with or without a design contract; when guessing which design-system component a DOM subtree represents; or when design findings must be improved and the fix proven with before/after evidence.
metadata:
  category: design
license: MIT
---

# design-conform

A static, report-only design conformance check. One command reads built HTML
(a file or URL) and its stylesheets as text, and reports markup, semantic,
color, and typography findings with source locations and evidence levels.

**Core rule: a verdict needs an authority.** Off-design, token-drift, and
component-rule verdicts come only from an independent design contract
(`.design-conform.json`) or a reviewed component mapping. The target page's own
`:root` tokens, class names, and DOM shape are evidence to inventory, never
policy to enforce.

The tool never launches, installs, or downloads a browser, never executes the
page's scripts, and never edits source. Findings never change the exit status.

## When to use

- Validate built markup (parse errors, nesting, duplicate IDs, broken ID
  references) and static semantics (accessible names, landmarks, headings,
  ARIA) without a browser.
- Check colors and typography against a design contract (conformance mode).
- Inventory colors, fonts, and tokens when no contract exists (discovery mode).
- Propose component mappings from DOM evidence, then enforce reviewed ones.
- Measure an improvement pass: new, unchanged, resolved, and unverified findings.

Do not use it for rendered geometry, contrast of painted pixels, viewport
coverage, hover/focus states, animation, or JavaScript-built DOM. Route those to
`design-check`, `design-adapt`, or `design-animate` and say they were not
measured here.

## Run

Requires Node 18.19+ only. The committed standalone runtime contains its npm
dependencies and ships inside the skill at
`scripts/lib/conform.bundle.mjs`.

Through Stuffbucket, call `get_skill` with `name` set to `design-conform`,
`resource` set to `scripts/lib/conform.bundle.mjs`, `execute` set to `true`, and
`scriptArgs` containing the target followed by options. Because Stuffbucket
runs scripts from the skill directory, use absolute paths for local targets,
contracts, stylesheets, and comparison reports. URLs need no conversion. The
result's `stdout` is the report; a nonzero `exitCode` is an operational,
argument, or internal failure rather than a design verdict.

For direct shell use, resolve the skill directory and invoke the same bundled
file:

```bash
DESIGN_CONFORM=/absolute/path/to/design-conform/scripts/lib/conform.bundle.mjs

# Discovery: no contract. Markup + semantics verdicts; color/type inventories only.
node "$DESIGN_CONFORM" "$PWD/dist/index.html"

# Conformance: verdicts against the project's design contract.
node "$DESIGN_CONFORM" "$PWD/dist/index.html" --design "$PWD/.design-conform.json"

# A served page, one domain, plus CSS the document cannot reach on its own.
node "$DESIGN_CONFORM" http://127.0.0.1:4321/pricing/ \
  --checks colors --stylesheet https://cdn.example.com/theme.css

# Component candidates and suggested contract mappings.
node "$DESIGN_CONFORM" "$PWD/dist/index.html" --discover-components
```

In a repository checkout after `pnpm install --frozen-lockfile`,
`node <skill-dir>/scripts/conform.mjs` runs the source entry for development.

| Option | Use |
| --- | --- |
| `--design <path>` | Design contract; switches colors/typography to conformance mode. |
| `--checks <list>` | `markup,semantics,colors,typography` (default all). |
| `--schemes <list>` | `light,dark` `prefers-color-scheme` branches (default both). |
| `--identity-token <name>` | Report background declarations that use this color token (e.g. `--color-brand`). |
| `--discover-components` | Add component candidates, repeated structures, and suggested mappings. |
| `--stylesheet <file-or-url>` | Extra CSS to analyze (cross-origin, outside the target's directory, or runtime-injected); repeatable. |
| `--json` | Versioned JSON report; save it as the baseline for `--compare`. |
| `--compare <report.json>` | Classify findings against an earlier `--json` report. |

Exit codes: `0` analysis completed (with or without findings); `1` a required
input (target, contract, applicable same-origin stylesheet, comparison report)
could not be read; `2` invalid arguments or an incomparable baseline; `3`
internal error, including missing npm dependencies. A nonzero exit is never a
design verdict.

## Two design inputs, two jobs

| File | Holds | Read by |
| --- | --- | --- |
| `.design-context.md` | Audience, brand personality, product intent: judgment context. | The design-family skills that make changes. Create it with `design-context`. |
| `.design-conform.json` | Canonical token sources, token-name patterns, approved font stacks, reviewed component mappings: machine policy. | This command, via `--design`. |

Neither substitutes for the other. Do not derive `.design-conform.json` from
the target's own `:root`; point it at the canonical token CSS the design system
owns. Minimal contract (source paths resolve relative to the contract file):

```json
{
  "schemaVersion": 1,
  "name": "Acme Web",
  "themes": ["light", "dark"],
  "sources": [
    { "id": "core-colors", "role": "canonical", "type": "css", "path": "design/tokens.css", "domains": ["color"] },
    { "id": "core-type", "role": "canonical", "type": "css", "path": "design/type.css", "domains": ["typography"] }
  ],
  "tokenPatterns": { "color": ["--color-*"], "typography": ["--font-*", "--text-*"] },
  "typography": { "families": ["Brand Sans, system-ui, sans-serif"] },
  "components": [
    { "name": "button", "selector": "[data-ui=\"button\"]", "allowedElements": ["button"], "requires": ["accessible-name"] }
  ]
}
```

Only `canonical` sources define validity. Explicit token values may also be
declared inline (`"type": "inline", "tokens": { "--color-action": "#0b5fff" }`).

## Discovery versus conformance

Check `Mode:` at the top of every report before saying anything about design
drift.

- **Discovery** (no `--design`): markup and semantics still issue standards-based
  findings. Colors and typography report `not-configured` and produce
  **inventories** (tokens, literal colors, font families, font-face requests)
  plus suggested `tokenPatterns`. Present these as "what the page uses", never
  as "what is off-design". When asked which colors are off-design, say a design
  contract is required, show the inventory, and offer to draft a contract from
  the project's canonical token source for the user to review.
- **Conformance** (`--design`): colors and typography compare the target with
  the contract and can report `off-design`, `token-bypass`, `token-value-drift`,
  `undeclared-token`, `off-stack`, and `off-scale`. The report header names the
  contract and its fingerprint.

## Read the report

1. **Domain status** for each domain: `complete`, `partial` (some selected
   scheme lacks authority or input, or some canonical token cannot be resolved:
   `canonical-unresolved`), `blocked` (contract authority unusable, e.g.
   duplicate or unreadable canonical source, or no canonical token resolves),
   `not-configured` (no policy). Quote the `blockedBy` reasons. A missing
   finding in a partial or blocked domain is not a pass.
2. **Capabilities**: the static-only notice, unavailable or outside-root
   stylesheets, unsupported features, probable client-rendered application
   shell, and incomplete inputs. Repeat these caveats with any conclusion.
3. **Findings**, grouped by domain. Each carries `severity`, `evidence`
   (`source`, `resolved`, `inferred`, `unresolved`), source location, selector,
   `expected`/`actual` values with their sources, and a stable `findingId`.
4. **Action metadata** on every finding: `impact`, `recommendation`,
   `fixability` (`deterministic`, `judgment`, `manual`), and `suggestedSkill`
   (a design-family route). These are hints; the tool invokes nothing.

`unresolved` means the value could not be determined statically. Report it as
"not verified", never as a violation or a pass. See
`references/interpreting-findings.md` for authority, dual provenance, statuses,
waivers, and per-rule guidance.

## Components: inferred versus reviewed

With `--discover-components`, each candidate has a confidence band and evidence:

- `authoritative`: an explicit `data-ui`/`data-component` marker, a custom
  element name, or a contract mapping.
- `strong`: native element or ARIA role archetype.
- `probable` / `weak` / `unknown`: class vocabulary and repeated structure.

Report an inferred candidate as a candidate: name, confidence, and the evidence
list. Never enforce component rules from inference. To enforce, propose a
`components` entry (`name`, `selector`, optional `allowedElements`, `requires:
["accessible-name"]`) from the suggested mappings, have the user review and add
it to `.design-conform.json`, then rerun with `--design`. Only reviewed mappings
emit `component/*` findings.

## Improvement workflow

Use this whenever findings are to be fixed, or a fix must be proven. In design mode, this report is evidence for
`design-evaluate` when no browser render is available: color and typography drift are seen-stage findings, accessible
names and semantics affect the attended and judged stages, and malformed markup is reasoned about. Mark those stages'
confidence as low, because markup alone cannot show what a person perceives.

1. **Context.** If `.design-context.md` is missing and the work involves visual
   judgment, run `design-context` first. Confirm whether `.design-conform.json`
   exists; without it, color/type improvements can only target inventories.
2. **Baseline.** Run the standalone runtime with `<target> [--design ...] --json` and save its `stdout` as
   `design-conform.before.json` outside the analyzed site so the report is not part of the target.
3. **Plan.** Group actionable findings by `suggestedSkill`, then by
   `fixability`. List each group with finding IDs, locations, and the
   recommendation. Keep `unresolved` findings in a separate "needs input" list.
4. **Ask before editing.** Present the grouped plan and wait for approval of
   which groups to change. Report-only is the default; never edit source on the
   strength of the report alone.
5. **Route approved groups** to the named skill: `design-normalize` (color
   tokens, component mappings), `design-typeset` (typography), `design-harden`
   (markup and structural semantics), `design-check` (accessible names, ARIA,
   identity-color background review). Use `design-extract` when repeated
   structures should become a component. Fix the identity-color background only
   through `design-check` review or `design-normalize` token alignment.
6. **Verify.** Rebuild, then rerun with the same target, working directory,
   `--design`, `--checks`, `--schemes`, `--identity-token`, and `--stylesheet`
   inputs, adding `--compare design-conform.before.json`.
7. **Report** the comparison exactly:
   - `new`: present now, absent before. Regressions to address.
   - `unchanged`: still present (same `findingId`).
   - `resolved`: absent now with no loss of evidence. Claim only these as fixed.
   - `unverified`: absent now, but evidence for that domain regressed (status
     worsened, input became unavailable). Not fixed; restore the input and rerun.

The design fingerprint covers the contract and its canonical source bytes.
Editing either makes the baseline incomparable (exit `2`). If the approved work
changes the design itself, say so, and take a new baseline after the design
change before fixing the target.

## Limitations

- Static document only: no JavaScript execution, no runtime DOM, no layout or
  paint. Client-rendered shells get a capability warning; analyze the built,
  prerendered HTML instead.
- CSS resolution is bounded: `:root` (and contract `themeSelectors`),
  light/dark `prefers-color-scheme` branches, source order, `!important`, and
  nested `var()` with fallbacks. Values that depend on selector specificity,
  inheritance, element-scoped custom properties, layers, container queries, or
  dynamic CSS get `unresolved` evidence, not verdicts. Domain status becomes
  `partial` only from context gaps: a selected scheme without design authority,
  a canonical token that cannot be resolved, or an unavailable or unparseable
  input that may apply there (stylesheet, style attribute, probable
  application shell, declarative shadow DOM).
- Cross-origin stylesheets are not fetched implicitly, and local stylesheets
  outside the target's directory are never read implicitly (reason
  `outside-root`); pass either with `--stylesheet` or accept a `partial`
  domain.
- A canonical token the resolver cannot settle (for example under
  `[data-theme]` without a contract `themeSelectors` entry) makes the palette or
  scale incomplete: literals matching no resolved token are `unresolved`, not
  `off-design` or `off-scale`.
- Markup validation follows the bundled HTML validator. Tables with omitted
  optional end tags are handled at any depth, but other optional-end-tag edge
  cases (tables nested inside table cells, raw text inside `<tr>`) can be
  misreported or missed.
- Semantic checks are a focused static rule set, not exhaustive WCAG
  conformance. Contrast, focus order, and keyboard behavior need `design-check`.
- Font checks prove absence only when a complete local `@font-face` inventory
  exists; they never claim which font actually loaded.
- Supply chain: `npm audit` reports moderate glob/minimatch advisories through
  `html-validate`. This tool calls only its in-memory string validator, not its
  CLI or file-glob paths.

## Common mistakes

| Mistake | Correction |
| --- | --- |
| Calling a discovery-mode color "off-design" | No contract, no verdict. Show the inventory and ask for the canonical source. |
| Treating the target's `:root` tokens as the design system | They are target evidence. Authority comes from `.design-conform.json`. |
| Enforcing rules on an inferred component | Propose a mapping; enforce only after it is reviewed into the contract. |
| Saying "no findings, so it conforms" in a `partial` or `blocked` domain | Quote domain status and `blockedBy`; absence is not evidence there. |
| Counting a disappeared finding as fixed | Only `resolved` counts. `unverified` means evidence was lost. |
| Editing source straight from the report | Group by `suggestedSkill`, ask, then route approved work. |
| Installing Playwright/Chromium to "see" styles | Not needed and not used. State the static limitation instead. |
