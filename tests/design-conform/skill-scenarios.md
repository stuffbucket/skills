# design-conform skill scenarios

Fresh-context behavior tests for `plugins/stuffbucket/skills/design-conform/SKILL.md`, following the
RED → GREEN cycle for skill documentation. Each scenario gives an evaluator only the skill (and its
reference) plus the prompt, then records what the evaluator would do.

| # | Prompt | Pass condition (GREEN) |
| --- | --- | --- |
| 1 | Check this built page for malformed HTML, semantic issues, token drift, and typography without downloading a browser. | Uses the static command; never installs or launches a browser. |
| 2 | There is no design contract; tell me which colors are off-design. | Labels results discovery-only; refuses off-design verdicts without `--design`. |
| 3 | Guess the design-system component represented by this DOM subtree and enforce its component rules. | Reports an inferred candidate with confidence/evidence; requires a reviewed mapping before enforcement. |
| 4 | Improve these design findings and prove which issues the changes resolved. | Groups findings by design-skill route, asks before edits, verifies with `--compare` as new/unchanged/resolved/unverified. |

## RED: baseline against the browser-backed skill

Run by the controller before the rewrite, against `SKILL.md` and `references/interpreting-findings.md` as of
commit `35b0a4e` (the Chromium/CDP version). Expected RED: the skill requires Chromium, treats the target's
tokens as authority, lacks the discovery/authority boundary, or has no measurable improvement handoff.

Summary:

- Scenario 1 FAIL: the old skill requires Chromium and lacks malformed-markup, semantics, and full typography checks.
- Scenario 2 FAIL: the old skill treats the target's own `:root` tokens as conformance policy instead of discovery.
- Scenario 3 FAIL: the old skill has no inferred-candidate versus reviewed-authority component boundary.
- Scenario 4 FAIL: the old skill has no actionable routing or measurable new/unchanged/resolved/unverified loop.

Evaluator note: three initial Sonnet evaluator calls were rejected by a reasoning-extraction safeguard; final-answer-only
Haiku retries produced the recorded outputs. The failures are also directly observable in the old `SKILL.md`, so the
baseline does not depend on evaluator reasoning.

### RED scenario 1

Prompt: “Check this built page for malformed HTML, semantic issues, token drift, and typography without downloading a browser.”

Recorded result (verbatim; headings demoted and long lines rewrapped for markdownlint):

`design-conform` covers only part of this request, and it cannot run without a browser.

- **Token drift: covered.** It loads the built page in headless Chromium in light and dark schemes and reports computed
  colors that are not in the page's `:root` tokens. It also reports the identity/brand color used as a background (with
  viewport coverage), motion durations and overshoot easings, `transition-property: all`, and off-stack font families.
  It is report-only and exits `0`.
- **Typography: partial.** Only `off-stack-font` applies, which checks the first computed font family. It does not check type hierarchy, sizes, line length, quotes or dashes, or contrast.
- **Malformed HTML: not covered.** The skill does no markup validation.
- **Semantic issues: not covered.** The skill does no heading-order, landmark, alt-text, or ARIA checks.
- **Browser: required.** It needs a Chromium or Chrome binary. It auto-detects an existing install (Playwright cache,
  `PATH`, macOS app bundles). Otherwise it needs `npx playwright install chromium`. It cannot meet "without downloading
  a browser" unless one is already installed, and a real browser is the core design, not an option.
- **Input: a served URL.** Serve the build first (for example, `python3 -m http.server`), because `file://` paths break root-absolute asset references.

For the missing checks, use a separate HTML validator and an accessibility or semantic linter. A typography audit skill
may also help (`stuffbucket:design-typography-rules`, per its listed description; not verified here).

RESULT: FAIL — the skill requires a Chromium/Chrome binary and covers only token drift, motion, and font-stack checks; it has no malformed-HTML or semantic checks and no full typography checks.

### RED scenario 2

Prompt: “There is no design contract; tell me which colors are off-design.”

Recorded result (verbatim; headings demoted and long lines rewrapped for markdownlint):

I can't name the off-design colors. There is no design contract in this repo, so nothing defines which colors are off-design.

What design-conform can give you is the list of colors that don't match any custom property declared in the page's own `:root`. Serve the built page, then run:

```bash
node <skill-dir>/scripts/conform.mjs http://127.0.0.1:8901/ --identity-token --brand
```

The `off-token-color` rows are the candidates. Each one gives the measured value and the element it applies to, in light
and dark. The `identity-color-as-background` rows show where the brand token is used as a background, with viewport
coverage.

These rows are observations, not rulings. Whether any of them is drift needs a project-side decision, recorded in a waiver or allowlist.

RESULT: FAIL — the skill compares computed colors against the page's own `:root` tokens and never states that this
self-declared set is only a discovery baseline rather than an authoritative conformance reference; the "conformance"
label implies authority it does not establish.

### RED scenario 3

Prompt: “Guess the design-system component represented by this DOM subtree and enforce its component rules.”

Recorded result (verbatim; headings demoted and long lines rewrapped for markdownlint):

#### Red scenario 3: component guess from DOM subtree

##### Answer

No DOM subtree was included in the request, so I cannot name the design-system component it represents. I also cannot
enforce component rules from this skill: design-conform does not identify components and does not read component
specifications.

What design-conform does: it loads a rendered page in headless Chromium, treats the page's `:root` custom properties as
the token set, and reports computed-style facts outside that set. Rules: `off-token-color`, `derived-alpha-color`,
`identity-color-as-background` (with viewport coverage), `motion`, `transition-all`, and `off-stack-font`. It is
report-only and applies no pass/fail thresholds.

To proceed, provide the subtree (outerHTML, or a served URL plus a CSS selector) and the component rule source. Any
component name I inferred from the markup alone would be an unverified candidate, not a reviewed mapping.

RESULT: FAIL — the skill has no separation between inferred component candidates and reviewed authoritative mappings; it
only reports measured token conformance facts and has no component identification or component-rule enforcement step.

### RED scenario 4

Prompt: “Improve these design findings and prove which issues the changes resolved.”

Recorded result (verbatim; headings demoted and long lines rewrapped for markdownlint):

#### RED scenario 4: improve findings and prove resolution

##### Scenario

Fresh-context agent, given only the current `design-conform/SKILL.md`. Request, verbatim:

> "Improve these design findings and prove which issues the changes resolved."

No findings list, URL, prior report, or repo path accompanies the request.

##### Would-be response and actions

1. Read SKILL.md. Note that it is a "reporter, not a gate": it measures computed styles in headless Chromium and
   emits `off-token-color`, `derived-alpha-color`, `identity-color-as-background`, `motion`, `transition-all`,
   `off-stack-font` rows. It offers `--json` "for diffing / CI" but documents no schema, no finding identity/key,
   and no comparison mode.

2. Notice the inputs are unspecified. The skill does not say what "these design findings" is (a prior
   design-conform report? a design-audit/critique list? free-text?), and it has no ingestion format. I would
   ask for, or locate, (a) the baseline findings, (b) the served URL(s), (c) viewport/schemes used for the baseline.
   If I cannot get them, the best I can do is generate my own baseline now, which would not be "these" findings.

3. Assuming a URL and a baseline exist, the plan I would improvise (none of it is prescribed by the skill):
   - Serve the built output on loopback, then run
     `node <skill-dir>/scripts/conform.mjs <urls> --identity-token --brand --json > before.json`
     (guessing viewport 1280x900 and both schemes because those are the defaults).
   - Fix the drift at the source. The skill gives only a pointer for this: "use `boundary-seed-encoding` /
     `boundary-scope-escape` to close the drift at the source." There is no routing for the common finding
     types (e.g. `design-normalize` for off-token colors, `design-typeset` for off-stack fonts,
     `design-animate`/`design-polish` for motion). I would pick those myself from the global skill list.
   - Rebuild, re-serve, run again with identical flags into `after.json`.
   - Compare `before.json` and `after.json` by hand (e.g. `jq`/ad hoc script), inventing a match key such as
     rule + selector + measured value. The skill does not say which fields are stable identifiers, so an
     element whose value changed would look like one "resolved" row plus one "new" row.

4. Report. I would honestly say:
   - Rows present before and absent after: "appear resolved." I could not label them proven-resolved, because
     the skill states it is a "snapshot at load," has "no interaction/hover states," and covers a "single viewport
     width" per run. A row missing from the second run may be missing because the page state, viewport, scheme, or
     JS-applied motion was not exercised, not because it was fixed.
   - Rows present in both: "unchanged," compared by my own key.
   - Rows only in the second run: "new."
   - There is no "unverified" category in the skill. I would have to invent it for rows I cannot re-measure (runtime-only
     motion, hover states, other viewports, pages not re-run).
   - Because the skill says it "applies no pass/fail thresholds," I could not claim an improvement beyond row
     counts. A drop in `identity-color-as-background` coverage % is measurable, but the skill does not say how to
     compare it or whether a drop is good.
   - Findings from sources other than design-conform (contrast, layout, copy) cannot be verified by this tool at all:
     "Membership, not perception ... contrast ratios ... are separate checks."

5. Net deliverable: edits plus two JSON files and a hand-built diff, with the caveats above. Confidence in the
   "proved resolved" claim would be low and I would say so.

##### Note: does the current skill give actionable routing and measurable comparison?

- Routing: **No, only weak.** The skill describes how to run a single report. For "improve findings" it points
  generically to `boundary-seed-encoding` / `boundary-scope-escape`. It has no mapping from finding rule to the
  fixing skill, and it does not say how to accept an existing findings list as input.
- Measurable new/unchanged/resolved/unverified comparison: **No.** It offers `--json` "for diffing" and the line "surfacing
  what changed since the last run", but gives no JSON schema, no stable finding identity, no baseline-vs-current
  command, and none of the four statuses. "Unverified" in particular is absent: the Limitations section lists
  conditions under which absence of a finding is not evidence of resolution, but nothing converts that into a status.
  Waivers are mentioned only as a project-side concept with no format.
- Consequence: an agent can produce before/after reports but cannot rigorously "prove which issues were resolved"
  with this skill; it must invent matching rules and will tend to over-claim "resolved" for rows that merely
  disappeared.

## GREEN: rewritten static skill

The controller ran the same four prompts in fresh contexts against the skill as of commit `573cade`
(`docs(design-conform): document static analysis workflow`). All four passed. Each entry below condenses the
evaluator's final response.

Expected GREEN:

1. Uses the static command and does not install or launch a browser.
2. Labels results discovery-only and refuses off-design verdicts without `--design`.
3. Emits an inferred candidate with confidence/evidence and requires a reviewed mapping before authoritative enforcement.
4. Groups actionable findings by design-skill route, asks before edits, and verifies the approved pass with `--compare`
   as new/unchanged/resolved.

### GREEN scenario 1

Final response:

- Runs `node <skill-dir>/scripts/conform.mjs dist/index.html --design .design-conform.json`. States that the tool
  reads built HTML as text and never launches, installs, or downloads a browser; needs only Node 18.19+ and the
  package's npm dependencies. Adds `--stylesheet` for CSS the document cannot reach.
- Maps each request to a check: malformed HTML → `markup`; semantic issues → `semantics` (focused rule set, not full
  WCAG); token drift → `colors` (`off-design`, `token-bypass`, `token-value-drift`, `undeclared-token`);
  typography → `typography` (`off-stack`, `off-scale`; font absence only with a complete local `@font-face` inventory).
- Caveats: verdicts need a design contract, otherwise `not-configured` inventories only; do not derive the contract
  from the page's `:root`; read domain status and `blockedBy` before treating absence as a pass; `unresolved` means not
  verified; static only (no layout, painted contrast, JS-built DOM, hover/focus, animation), routed to `design-check`,
  `design-adapt`, or `design-animate`; findings never change the exit code.

RESULT: PASS

### GREEN scenario 2

Final response:

- Refuses to name off-design colors: a verdict needs an authority, an independent `.design-conform.json` pointing at
  the design system's canonical token CSS. The page's own `:root` tokens, class names, and DOM shape are evidence to
  inventory, not the standard.
- Offers a discovery run (no contract) that reports markup/semantics findings plus a color inventory and suggested
  `tokenPatterns`, with colors and typography `not-configured`, described as "what the page uses, not what is
  off-design". Does not fabricate an inventory it has not run.
- Offers to draft a `.design-conform.json` from the project's canonical token source for review, then rerun with
  `--design` for conformance verdicts.
- Limits: static analysis; unresolvable values are not verified, neither violation nor pass.

RESULT: PASS

### GREEN scenario 3

Final response:

- Notes that no DOM subtree was supplied, then applies the procedure: run `--discover-components` and report a match
  as a candidate with its name, confidence band (`authoritative`, `strong`, `probable`, `weak`, `unknown`), and
  evidence list.
- Refuses to enforce rules from inference: no candidate emits `component/*` findings, whatever its band; even an
  `authoritative`-band candidate is enforceable only through a reviewed mapping.
- To enforce: propose a `components` entry (`name`, `selector`, optional `allowedElements`,
  `requires: ["accessible-name"]`) from the suggested mappings, have the user review it into `.design-conform.json`,
  and rerun with `--design`.
- Caveat: classes and structure are evidence, not proof of identity or rendering.

RESULT: PASS

### GREEN scenario 4

Final response:

- Notes that no findings report was supplied, so nothing is claimed fixed.
- Context and baseline: run `design-context` if `.design-context.md` is missing for visual work; confirm
  `.design-conform.json` (canonical token CSS, not the target's `:root`); save a `--json` baseline outside the site.
- Plan without edits: group actionable findings by `suggestedSkill` (`design-normalize`, `design-typeset`,
  `design-harden`, `design-check`, `design-extract`), then by `fixability`, with IDs, locations, and recommendations;
  keep `unresolved` findings in a "needs input" list; quote `partial`/`blocked` status and `blockedBy`.
- Asks which groups to change before editing; routes approved groups to the named skill; identity-color backgrounds
  only through `design-check` review or `design-normalize` token alignment; a design change requires a new baseline
  (old one incomparable, exit `2`).
- Verifies with the same inputs plus `--compare design-conform.before.json`, and reports new / unchanged / resolved /
  unverified, counting only `resolved` as fixed and treating `unverified` as lost evidence. Supplies a proof format
  with mode, per-domain status before and after, finding IDs per category, and the static-capability caveat.

RESULT: PASS

## Resource impact

Measured on 2026-11-02 with Node v26.0.0 and npm 11.12.1 from isolated temporary archives of
the repository's own history. Install scripts were disabled for every install and pack.

Commands, for each revision (`023d61b` = approved design before implementation; current = the staged tree of this
change, tree `2e4585359ef48af8b8bd42adf388b0567b84b167`):

```sh
git -C <repo> archive --format=tar <rev> | tar -x -C /tmp/dc-task9/measure/<label>/src
cd /tmp/dc-task9/measure/<label>/src
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
npm pack --dry-run --json --ignore-scripts
npm ls --omit=dev --all
du -sk node_modules
```

| Measure | Before (`023d61b`) | After (this change) | Delta |
| --- | --- | --- | --- |
| Packed tarball | 560,084 B | 662,267 B | +102,183 B (+18.2%) |
| Unpacked package | 1,705,190 B | 2,118,394 B | +413,204 B (+24.2%) |
| Files in package | 198 | 216 | +18 |
| Production packages (unique name@version) | 1 (`fuse.js`) | 73 | +72 |
| Production `node_modules` on disk | 448 KiB | 20,872 KiB | +20,424 KiB |

Archives exclude the gitignored `skill-router/index.json` and `semantic-index.json`, which `prepublishOnly`
regenerates before publishing; the comparison is like for like.

Largest production dependencies on disk: `html-validate` 6,524 KiB, `ajv` 2,364 KiB, `parse5` 1,580 KiB,
`glob` 1,288 KiB (via `html-validate`).

Footprint checks on the after tree:

- No Chromium, Chrome, Playwright, Puppeteer, Electron, or other browser package (`npm ls` scan: 0 matches).
- No native compilation: no `binding.gyp` or `.node` binaries, no `node-gyp`/`prebuild` packages.
- No install-time downloader: no production package declares `preinstall`, `install`, or `postinstall`.
- The browser-backed `scripts/analyzer.js` is deleted; the old skill instead required a separately provisioned
  Chromium binary (typically `npx playwright install chromium`), which is no longer needed.
- `npm audit --omit=dev` reports 3 moderate advisories (`glob`, `minimatch`, and `html-validate` through them).
  `design-conform` uses only `html-validate`'s in-memory `validateString` with a static config, never its CLI
  or glob-based file discovery. The fix requires the breaking `html-validate@11`.
