# Interpreting design-conform findings

`design-conform` reports static facts and, when given a design contract,
conformance verdicts against that contract. It never decides policy on its own
and never edits source. This reference covers how to read a report honestly.

## Design authority

A verdict compares a target against an authority. There are exactly two kinds:

| Authority | Source | Can produce |
| --- | --- | --- |
| Standards | HTML parsing and content models, WAI-ARIA, the focused semantic rule set | `html/*` and `semantics/*` findings in every mode |
| Project design | `.design-conform.json` canonical sources and reviewed `components` entries | `colors/*`, `typography/*` policy findings and `component/*` findings |

Everything else is evidence, not authority:

- The target's own `:root` custom properties. A page can declare any tokens it
  likes; that it declares them proves nothing about the design system.
- Class names, repeated DOM structure, and native element archetypes used for
  component inference.
- Suggested `tokenPatterns` and suggested component mappings. They are drafts for
  a human to review into the contract.

Source roles inside a contract:

- `canonical`: defines validity for its domains and themes.
- `generated`: an output of the canonical source; recorded, not authoritative.
- `supplemental`: must cover a domain/theme no canonical source covers.
  Overlap blocks that domain.

## Dual provenance

A conformance finding cites both sides of the comparison:

- `expected`: the canonical value and the design source it came from (for
  example `design/tokens.css:18:3`).
- `actual`: the target value and where the target declared it (for example
  `dist/assets/site.css:84:3`), plus `selector` and `scheme`.

Quote both when reporting a finding. When `expected` is null, the finding is not
a comparison (an invalid value, an unresolved reference, a markup error) and
should not be described as drift.

`token-bypass` can fire even when a literal equals a canonical token value: the
literal will not follow the token when the design changes.

## Evidence levels

| Evidence | Meaning | How to report |
| --- | --- | --- |
| `source` | Observed directly in the markup or CSS. | A fact. |
| `resolved` | Derived deterministically, such as a complete `var()` chain. | A fact, naming the token chain. |
| `inferred` | Combined from several DOM signals (component discovery). | A candidate, never a verdict. |
| `unresolved` | Depends on unsupported CSS, unavailable input, runtime state, or scripts. | "Not verified." Neither pass nor fail. |

`summary.unresolved` counts unresolved findings in addition to (not instead of)
their severity counts.

## Domain status

Read `domains` before reading findings. Status is decided before analysis.

| Status | Meaning | Consequence |
| --- | --- | --- |
| `complete` | Every prerequisite is met for every selected scheme. | Absence of a finding is meaningful within static scope. |
| `partial` | Analysis ran, but a scheme lacks authority, a canonical token cannot be resolved (`canonical-unresolved`), or an input that may apply is missing (unavailable or outside-root stylesheet, unparseable stylesheet or style attribute, probable application shell, declarative shadow DOM). | Findings stand; absence is not a pass. Quote `blockedBy`. |
| `blocked` | The contract configures the domain but no selected scheme has usable authority (duplicate authority, unreadable or unparseable canonical source, or no canonical token resolves statically). | No conformance claims for the domain. Fix the contract. |
| `not-configured` | No policy: discovery mode, or the contract omits the domain. | Inventories only; no off-design verdicts. |

`blockedBy` lists each open prerequisite with a code, the scheme it affects (or
all schemes), and a message. Typical repairs: supply the missing CSS with
`--stylesheet`, fix the canonical source, add the missing theme to the
contract, or analyze prerendered HTML instead of an application shell.

`canonical-unresolved` means some canonical token has no statically known
value, for example one declared under `[data-theme="dark"]` without a contract
`themeSelectors` entry, or only inside an element-scoped rule. The palette or
scale is then incomplete, so a literal that matches no resolved canonical token
is `unresolved` rather than `off-design` or `off-scale`. Add `themeSelectors`
or move the token to `:root` to restore verdicts.

A local stylesheet outside the target's directory is never read unless supplied
with `--stylesheet`; it is listed under `unavailableStylesheets` with reason
`outside-root`, and the style domains it may affect are `partial`.

## Discovery inventories

In discovery mode the report adds `inventories`:

- `colors`: custom-property tokens by scheme and literal colors with locations.
- `typography`: declarations, font families (first choice and generic),
  tokens, local `@font-face` faces, and face requests.
- `suggestedTokenPatterns` for each domain.

Use them to show what the page uses and to draft a contract with the user. Do
not rank inventory entries as violations.

## Reviewed component mappings

Component discovery assigns `authoritative`, `strong`, `probable`, `weak`, or
`unknown` confidence with an evidence list, clusters repeated structures, and
flags structural outliers. Inference only groups and suggests.

To make a component enforceable:

1. Run with `--discover-components` and read `components.suggestions`.
2. Propose a `components` entry with a precise selector, plus the requirements
   the design system actually holds: `allowedElements` and/or
   `requires: ["accessible-name"]`.
3. Have the user review it into `.design-conform.json`.
4. Rerun with `--design`. Matching nodes are now checked:
   `component/disallowed-element`, `component/missing-accessible-name`, and
   `component/unresolved-selector` (the contract selector cannot be evaluated
   statically; rewrite it with standard CSS selectors).

A `data-ui`/`data-component` marker or a custom element name gives a candidate
an authoritative identity, but rules still come only from a reviewed mapping.

## Before/after comparison

`--compare <before.json>` pairs findings by `findingId`. The ID is built from
the domain, rule, public source path, selector (or node fingerprint), property,
token, and scheme. It excludes line numbers and prose, so moving a declaration
keeps its ID, while changing what it targets yields a new one. Element paths
generated for markup, semantics, and `style` attributes drop sibling ordinals
(`:nth-child(n)`), so inserting an unrelated sibling does not change an
element's ID; same-path findings are paired by their facts, then by order.

| Change | Meaning | Claim |
| --- | --- | --- |
| `new` | Present now, absent from the baseline. | A regression or newly exposed issue. |
| `unchanged` | Present in both. | Not fixed. |
| `resolved` | In the baseline, absent now, with no evidence regression in its domain. | Fixed, within static scope. |
| `unverified` | In the baseline, absent now, but its domain's evidence regressed. | Not proven. Restore the input and rerun. |

`comparisonSummary` also lists `domainStatusChanges` and `evidenceRegressions`.
Quote them; they explain every unverified finding.

Comparison is refused (exit `2`) when the baseline differs in schema version,
mode, design fingerprint, checks, schemes, identity token, target, working
directory, or supplied stylesheets. The fingerprint includes canonical source
bytes, so a design edit requires a fresh baseline.

A finding whose selector or file changed during a refactor shows as one
`resolved` plus one `new`. Say so rather than counting it as a net fix.

## Project waivers

The tool reads no waiver file. Keep rulings as project data that a wrapper or
CI step applies to the JSON report, keyed by stable `findingId` and always
carrying a human reason:

```json
{
  "waivers": [
    { "findingId": "v1-479994e04d751bf4", "reason": "Third-party checkout embed; outside our token scope", "until": "2027-01-31" }
  ]
}
```

Waive specific findings, not whole rules. Revisit waivers when the design
fingerprint changes. The waiver file and the contract together are the project's
policy; the tool's job is to keep the facts stable enough to rule on.

## Rule guide

| Rule | Read it as | Default route |
| --- | --- | --- |
| `html/*` | Standards markup error or recovered nonconformance. | `design-harden` |
| `semantics/*` accessible name, ARIA, title, language | Static accessibility fact. | `design-check` |
| `semantics/*` landmarks, headings, native elements, nesting | Structural robustness. | `design-harden` |
| `colors/off-design` | Literal color not in the canonical palette. | `design-normalize` |
| `colors/token-bypass` | Literal duplicates a canonical token. | `design-normalize` |
| `colors/token-value-drift` | Target redefines a canonical token with another value. | `design-normalize` |
| `colors/undeclared-token` | Target token matching a color pattern is absent from the contract. | `design-normalize` |
| `colors/identity-background` | Background declaration uses the identity token. A notice for review, not a defect; no coverage is measured. | `design-check` |
| `typography/off-stack` | First-choice family outside approved stacks. | `design-typeset` |
| `typography/off-scale`, `token-bypass`, `token-value-drift` | Scale value outside or bypassing canonical tokens. | `design-typeset` |
| `typography/missing-font-weight`, `missing-font-style` | Requested face absent from a complete local `@font-face` inventory. | `design-typeset` |
| `*/missing-reference`, `reference-cycle`, `malformed-reference` | Broken `var()` graph. | Domain skill |
| `colors/invalid-color`, `typography/invalid-value`, `invalid-font-face` | Value browsers drop as invalid. | Domain skill |
| `*/unresolved-value`, `typography/font-face-unresolved` | Not statically determinable. | Needs input, not a fix |
| `component/*` | Reviewed mapping violated or unmatchable. | `design-normalize` or `design-check` |

Identity-color backgrounds route only through `design-check` review or
`design-normalize` token alignment. A large brand surface can be intentional.
Ask whether that surface is a sanctioned identity moment before changing it.

## Static boundary

Report these as outside the analysis, not as passes:

- JavaScript-built DOM, runtime class or theme switches, adopted stylesheets.
- Layout, paint, final visible color, contrast, wrapping, and overflow.
- Hover, focus, interaction, animation, and transition timing.
- Cascade beyond the bounded resolver: specificity, inheritance,
  element-scoped custom properties, layers, container queries, non-color media
  conditions, and `@supports` branches.
- Which font actually loaded.
- Validator edge cases around optional end tags, such as tables nested inside
  table cells with omitted end tags.
