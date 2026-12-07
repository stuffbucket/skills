import { createHash } from "node:crypto";
import path from "node:path";

/**
 * Actionable findings and report comparison.
 *
 * - `routeOf` / `enrichFinding`: a fixed domain/rule routing table decides
 *   `fixability` and `suggestedSkill`; analyzer prose (`impact`,
 *   `recommendation`) is kept and only filled in when missing. Rules the table
 *   does not know route to `design-check` with `judgment`. Routes are metadata
 *   for the reader: nothing here invokes a skill or edits source.
 * - `createFindingId` / `assignFindingIds`: stable semantic identity built from
 *   the report schema version, domain, rule, normalized public source path,
 *   selector (or node fingerprint when there is no selector; generated DOM
 *   paths drop sibling ordinals), property, token, and scheme. Line, column, message prose, severity, evidence, values,
 *   impact, and recommendation are excluded, so moving a declaration keeps its
 *   ID while changing what it targets changes the ID. Findings that share a
 *   semantic key get ordinal suffixes (`-2`, `-3`) in report order.
 * - `compareReports`: after checking that the reports are comparable (schema
 *   version, mode, design fingerprint, analysis options, target, and supplied
 *   stylesheets), pairs same-key occurrences by their facts (then by order),
 *   classifies current findings as `new` or `unchanged`, and lists absent
 *   previous findings as `resolvedFindings`, or as `unverifiedFindings` when
 *   evidence for their domain regressed (status, open prerequisites, or new
 *   incomplete inputs). Lost evidence never counts as a fix.
 *
 * Source paths in IDs are the report's public paths (relative to the run's
 * working directory), so compared runs must use the same working directory;
 * the target check enforces it.
 */

/** Report schema version; finding IDs are namespaced by it. `report.mjs` re-exports it. */
export const REPORT_SCHEMA_VERSION = 1;

/** The only skills a finding may be routed to. */
export const SUGGESTED_SKILLS = Object.freeze([
  "design-normalize",
  "design-extract",
  "design-typeset",
  "design-harden",
  "design-check",
  "design-arrange",
  "design-adapt",
  "design-critique",
  "design-polish",
]);

export const FIXABILITY = Object.freeze(["deterministic", "judgment", "manual"]);

/** Comparison could not be performed. `kind` is "incompatible" (usage) or "unreadable" (operational). */
export class ComparisonError extends Error {
  constructor(message, kind = "incompatible") {
    super(message);
    this.name = "ComparisonError";
    this.kind = kind;
  }
}

// ---- Routing ------------------------------------------------------------------

const UNKNOWN_ROUTE = Object.freeze({ suggestedSkill: "design-check", fixability: "judgment" });
const UNKNOWN_IMPACT = "This version of design-conform does not classify this rule, so its effect has not been assessed.";
const UNKNOWN_RECOMMENDATION = "Review the finding against the design contract and decide whether and how to change the source.";

/** `[domain, skill, fixability, rules]` rows; each rule id is a full finding `rule`. */
const ROUTE_ROWS = [
  // Markup: validator syntax, content-model, and attribute errors need a structural decision.
  [
    "markup",
    "design-harden",
    "judgment",
    [
      "parser-error",
      "close-attr",
      "close-order",
      "void-content",
      "no-self-closing",
      "script-element",
      "attr-delimiter",
      "attr-spacing",
      "no-dup-attr",
      "missing-doctype",
      "element-permitted-content",
      "element-permitted-occurrences",
      "element-permitted-order",
      "element-permitted-parent",
      "element-required-ancestor",
      "element-required-content",
      "element-name",
      "no-dup-id",
      "valid-id",
      "element-required-attributes",
      "attribute-allowed-values",
      "attribute-misuse",
      "input-attributes",
      "valid-autocomplete",
      "map-id-name",
      "map-dup-name",
      "broken-label-for",
      "broken-output-for",
      "broken-aria-labelledby",
      "broken-aria-describedby",
      "broken-aria-controls",
      "broken-fragment-href",
      "fragment-references-unresolved",
    ].map((rule) => `html/${rule}`),
  ],
  // Markup: nonconforming but predictably recovered; the conforming form is mechanical.
  [
    "markup",
    "design-harden",
    "deterministic",
    ["no-raw-characters", "unrecognized-char-ref", "no-dup-class", "no-deprecated-attr", "deprecated", "doctype-html"].map((rule) => `html/${rule}`),
  ],
  // Semantics: accessible names and ARIA correctness are checked, then fixed with judgment.
  [
    "semantics",
    "design-check",
    "judgment",
    [
      "text-content",
      "wcag/h30",
      "wcag/h36",
      "wcag/h37",
      "area-alt",
      "empty-heading",
      "empty-title",
      "wcag/h67",
      "multiple-labeled-controls",
      "no-abstract-role",
      "aria-label-misuse",
      "aria-hidden-body",
      "hidden-focusable",
      "missing-accessible-name",
      "document-language",
      "invalid-role",
    ].map((rule) => `semantics/${rule}`),
  ],
  // Semantics: landmarks, native elements, behavior, and interaction robustness.
  [
    "semantics",
    "design-harden",
    "judgment",
    [
      "unique-landmark",
      "no-multiple-main",
      "prefer-native-element",
      "meta-refresh",
      "no-autoplay",
      "heading-level-skip",
      "nested-interactive",
      "clickable-generic",
      "interactive-role-not-focusable",
    ].map((rule) => `semantics/${rule}`),
  ],
  // Semantics: advisory validator suggestions with a mechanical fix.
  [
    "semantics",
    "design-harden",
    "deterministic",
    [
      "prefer-button",
      "no-redundant-role",
      "no-redundant-for",
      "no-redundant-aria-label",
      "no-implicit-button-type",
      "no-implicit-input-type",
      "wcag/h32",
      "wcag/h63",
      "wcag/h71",
      "long-title",
    ].map((rule) => `semantics/${rule}`),
  ],
  // Reviewed component contracts.
  ["semantics", "design-normalize", "judgment", ["component/disallowed-element"]],
  ["semantics", "design-check", "judgment", ["component/missing-accessible-name"]],
  ["semantics", "design-normalize", "manual", ["component/unresolved-selector"]],
  // Colors: token drift and bypass have a single canonical answer.
  ["colors", "design-normalize", "deterministic", ["colors/token-value-drift", "colors/token-bypass"]],
  [
    "colors",
    "design-normalize",
    "judgment",
    ["colors/undeclared-token", "colors/off-design", "colors/missing-reference", "colors/reference-cycle"],
  ],
  ["colors", "design-normalize", "manual", ["colors/malformed-reference", "colors/invalid-color", "colors/unresolved-value"]],
  // The identity notice asks for a review of intentional brand use; nothing is normalized.
  ["colors", "design-check", "judgment", ["colors/identity-background"]],
  // Typography.
  ["typography", "design-typeset", "deterministic", ["typography/token-bypass", "typography/token-value-drift"]],
  [
    "typography",
    "design-typeset",
    "judgment",
    [
      "typography/off-stack",
      "typography/off-scale",
      "typography/undeclared-token",
      "typography/missing-font-weight",
      "typography/missing-font-style",
      "typography/contradictory-variation",
      "typography/missing-reference",
      "typography/reference-cycle",
    ],
  ],
  [
    "typography",
    "design-typeset",
    "manual",
    [
      "typography/font-face-unresolved",
      "typography/invalid-value",
      "typography/invalid-font-face",
      "typography/malformed-reference",
      "typography/unresolved-value",
    ],
  ],
];

const routeKey = (domain, rule) => `${domain}\u0000${rule}`;

const ROUTES = (() => {
  const routes = new Map();
  for (const [domain, suggestedSkill, fixability, rules] of ROUTE_ROWS) {
    for (const rule of rules) {
      const key = routeKey(domain, rule);
      if (routes.has(key)) throw new Error(`duplicate route for ${domain} ${rule}`);
      routes.set(key, Object.freeze({ suggestedSkill, fixability }));
    }
  }
  return routes;
})();

/**
 * Route for a domain/rule pair, or null when the table does not know it.
 * @returns {{ suggestedSkill: string, fixability: string } | null}
 */
export function routeOf(domain, rule) {
  const route = ROUTES.get(routeKey(domain, rule));
  return route ? { ...route } : null;
}

const nonEmpty = (value) => typeof value === "string" && value.trim() !== "";

/**
 * A copy of `finding` with complete action metadata. The routing table owns
 * `fixability` and `suggestedSkill`; analyzer `impact` and `recommendation`
 * are kept when present.
 */
export function enrichFinding(finding) {
  const route = ROUTES.get(routeKey(finding.domain, finding.rule)) ?? UNKNOWN_ROUTE;
  return {
    ...finding,
    impact: nonEmpty(finding.impact) ? finding.impact : UNKNOWN_IMPACT,
    recommendation: nonEmpty(finding.recommendation) ? finding.recommendation : UNKNOWN_RECOMMENDATION,
    fixability: route.fixability,
    suggestedSkill: route.suggestedSkill,
  };
}

// ---- Identity -----------------------------------------------------------------

/** Public source path with `/` separators and no `.`/`..` segments; URLs are kept. */
function normalizeSourcePath(file) {
  if (typeof file !== "string" || file === "") return null;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(file)) return file;
  const normalized = path.posix.normalize(file.replace(/\\/g, "/"));
  return normalized === "." ? "." : normalized.replace(/^\.\//, "");
}

/** Sibling ordinals in generated DOM paths, e.g. `img:nth-child(3)`. */
const SIBLING_ORDINAL = /:nth-(?:last-)?(?:child|of-type)\(\s*[0-9]+\s*\)/g;

/**
 * Whether a finding's selector is a generated DOM path (markup and semantics
 * findings, and declarations from an element's `style` attribute) rather than
 * an authored stylesheet or contract selector.
 */
const domAnchored = (finding) => finding.domain === "markup" || finding.domain === "semantics" || nonEmpty(finding.nodeId);

/**
 * Selector when present; otherwise the node fingerprint; otherwise none.
 * A generated DOM path drops its sibling ordinals and keeps its tag, id, and
 * ancestor chain, so inserting an unrelated sibling before the element or one
 * of its ancestors does not change identity. Same-key elements that the
 * ordinals used to separate are told apart by occurrence pairing instead.
 * Authored selectors are kept verbatim: `li:nth-child(2)` there is a rule.
 */
function targetOf(finding) {
  if (nonEmpty(finding.selector)) {
    return ["selector", domAnchored(finding) ? finding.selector.replace(SIBLING_ORDINAL, "") : finding.selector];
  }
  if (nonEmpty(finding.nodeId)) return ["node", finding.nodeId];
  return null;
}

/**
 * Stable semantic identity of one finding, e.g. `v1-0123456789abcdef`.
 * Excludes line, column, message, severity, evidence, values, impact,
 * fixability, routing, and recommendation.
 */
export function createFindingId(finding) {
  const key = [
    REPORT_SCHEMA_VERSION,
    finding.domain,
    finding.rule,
    normalizeSourcePath(finding.actual?.source?.file),
    targetOf(finding),
    finding.actual?.property ?? null,
    finding.token ?? null,
    finding.scheme ?? null,
  ];
  const digest = createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 16);
  return `v${REPORT_SCHEMA_VERSION}-${digest}`;
}

/**
 * Copies of `findings` with `findingId` set. Findings that share a semantic
 * key are numbered in the given (deterministic report) order: the first keeps
 * the bare ID, later ones get `-2`, `-3`, ...
 */
export function assignFindingIds(findings) {
  const seen = new Map();
  return findings.map((finding) => {
    const base = createFindingId(finding);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { ...finding, findingId: count === 1 ? base : `${base}-${count}` };
  });
}

// ---- Comparison ---------------------------------------------------------------

const sameList = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const describeMode = (report) => (report.design?.fingerprint === null || report.mode === "discovery" ? "discovery" : `design fingerprint ${report.design.fingerprint}`);
const INPUT_REQUIREMENT = "comparison requires the same target, working directory, and supplied stylesheets";

/**
 * Throw a `ComparisonError` unless `previous` can be compared with a run
 * described by `current` (a report, or the subset `{ schemaVersion, mode,
 * design: { fingerprint }, options: { checks, schemes, identityToken } }`).
 * With `inputs` (the default), the public target (`input.value`, which is
 * relative to the working directory) and the normalized supplied stylesheets
 * must match exactly too; pass `{ inputs: false }` before the target is known.
 */
export function assertComparable(current, previous, { inputs = true } = {}) {
  if (previous?.schemaVersion !== current.schemaVersion) {
    throw new ComparisonError(
      `cannot compare a report with schema version ${previous?.schemaVersion} to schema version ${current.schemaVersion}`,
    );
  }
  const currentFingerprint = current.design?.fingerprint ?? null;
  const previousFingerprint = previous.design?.fingerprint ?? null;
  const currentDiscovery = current.mode === "discovery" || currentFingerprint === null;
  const previousDiscovery = previous.mode === "discovery" || previousFingerprint === null;
  if (currentDiscovery !== previousDiscovery) {
    throw new ComparisonError(
      `cannot compare a ${describeMode(previous)} report with a ${describeMode(current)} run; ` +
        "discovery reports compare only with discovery reports",
    );
  }
  if (!currentDiscovery && currentFingerprint !== previousFingerprint) {
    throw new ComparisonError(
      `cannot compare reports with different design fingerprints (previous ${previousFingerprint}, current ${currentFingerprint}); ` +
        "the design contract or its sources changed",
    );
  }
  for (const [option, flag] of [
    ["checks", "--checks"],
    ["schemes", "--schemes"],
    ["identityToken", "--identity-token"],
  ]) {
    if (!sameList(current.options?.[option], previous.options?.[option])) {
      throw new ComparisonError(
        `cannot compare runs with different ${flag} (previous ${JSON.stringify(previous.options?.[option] ?? null)}, ` +
          `current ${JSON.stringify(current.options?.[option] ?? null)}); rerun with the same options`,
      );
    }
  }
  if (!inputs) return;
  const previousTarget = previous.input?.value ?? null;
  const currentTarget = current.input?.value ?? null;
  if (previousTarget !== currentTarget) {
    throw new ComparisonError(
      `cannot compare reports of different targets (previous ${JSON.stringify(previousTarget)}, current ${JSON.stringify(currentTarget)}); ` +
        INPUT_REQUIREMENT,
    );
  }
  const sheets = (report) => (report.options?.stylesheets ?? []).map(normalizeSourcePath);
  if (!sameList(sheets(current), sheets(previous))) {
    throw new ComparisonError(
      `cannot compare runs with different supplied stylesheets (previous ${JSON.stringify(sheets(previous))}, ` +
        `current ${JSON.stringify(sheets(current))}); ${INPUT_REQUIREMENT}`,
    );
  }
}

// ---- Occurrence pairing ---------------------------------------------------------

const ID_PATTERN = /^(v[0-9]+-[0-9a-f]{16})(?:-[1-9][0-9]*)?$/;
const baseOf = (id) => ID_PATTERN.exec(id)?.[1] ?? id;

/** Facts that tell same-key occurrences apart without using their position. */
const occurrenceSignature = (finding) =>
  JSON.stringify([
    finding.actual?.value ?? null,
    finding.actual?.resolved ?? null,
    finding.expected?.value ?? null,
    finding.expected?.resolved ?? null,
    finding.message ?? null,
  ]);

/**
 * Pair current with previous findings inside each semantic-key group.
 * 1. Equal occurrence signatures pair first, each side in report order.
 * 2. Leftovers pair in report order (a changed value keeps its identity, as
 *    it would for a single occurrence).
 * 3. Remaining current findings are new and get the lowest ordinal that no
 *    previous finding in the group used, so a resolved ID is never reused.
 * @returns {{ ids: string[], matched: (number | null)[] }} the current IDs and
 *   each current finding's previous partner index (null when new).
 */
function pairOccurrences(currentFindings, previousFindings) {
  const groups = new Map();
  const groupOf = (id) => {
    const base = baseOf(id);
    if (!groups.has(base)) groups.set(base, { current: [], previous: [] });
    return groups.get(base);
  };
  currentFindings.forEach((finding, index) => groupOf(finding.findingId).current.push(index));
  previousFindings.forEach((finding, index) => groupOf(finding.findingId).previous.push(index));

  const ids = currentFindings.map((finding) => finding.findingId);
  const matched = currentFindings.map(() => null);
  for (const [base, group] of groups) {
    const open = [...group.previous];
    const pair = (currentIndex, previousIndex) => {
      matched[currentIndex] = previousIndex;
      ids[currentIndex] = previousFindings[previousIndex].findingId;
    };
    const unpaired = [];
    for (const currentIndex of group.current) {
      const signature = occurrenceSignature(currentFindings[currentIndex]);
      const position = open.findIndex((previousIndex) => occurrenceSignature(previousFindings[previousIndex]) === signature);
      if (position >= 0) pair(currentIndex, open.splice(position, 1)[0]);
      else unpaired.push(currentIndex);
    }
    const fresh = [];
    for (const currentIndex of unpaired) {
      if (open.length > 0) pair(currentIndex, open.shift());
      else fresh.push(currentIndex);
    }
    const used = new Set(group.previous.map((previousIndex) => previousFindings[previousIndex].findingId));
    let ordinal = 1;
    for (const currentIndex of fresh) {
      let id;
      do {
        id = ordinal === 1 ? base : `${base}-${ordinal}`;
        ordinal += 1;
      } while (used.has(id));
      used.add(id);
      ids[currentIndex] = id;
    }
  }
  return { ids, matched };
}

// ---- Evidence regressions -------------------------------------------------------

const prerequisiteKey = (entry) => JSON.stringify([entry.code, entry.scheme ?? null, entry.message]);
const gapKey = (gap) => JSON.stringify([gap.code, gap.input ?? null, [...(gap.schemes ?? [])].sort()]);

/**
 * Selected domains whose evidence may have shrunk since the previous run: the
 * status changed to anything but `complete`, an open prerequisite appeared, or
 * a new incomplete input affects the domain. Conservative by design: absent
 * previous findings there are unverified, never resolved.
 * @returns {{ domain: string, reasons: string[] }[]}
 */
function evidenceRegressions(current, previous) {
  const priorGaps = new Set((previous.capabilities?.incompleteInputs ?? []).map(gapKey));
  const regressions = [];
  for (const [domain, now] of Object.entries(current.domains ?? {})) {
    const before = previous.domains?.[domain];
    const reasons = [];
    if (!before) {
      reasons.push(`the compared report has no ${domain} status`);
    } else {
      // Any move to a non-complete status may hide evidence (even blocked -> partial).
      if (now.status !== before.status && now.status !== "complete") {
        reasons.push(`status changed from ${before.status} to ${now.status}`);
      }
      const priorOpen = new Set((before.blockedBy ?? []).map(prerequisiteKey));
      for (const entry of now.blockedBy ?? []) {
        if (!priorOpen.has(prerequisiteKey(entry))) {
          reasons.push(`new open prerequisite ${entry.code} [${entry.scheme ?? "all schemes"}]: ${entry.message}`);
        }
      }
    }
    for (const gap of current.capabilities?.incompleteInputs ?? []) {
      if (!(gap.domains ?? []).includes(domain) || priorGaps.has(gapKey(gap))) continue;
      reasons.push(`new incomplete input ${gap.code}${gap.input ? ` ${gap.input}` : ""} [${(gap.schemes ?? []).join(", ")}]`);
    }
    if (reasons.length > 0) regressions.push({ domain, reasons: [...new Set(reasons)] });
  }
  return regressions;
}

// ---- Comparison -----------------------------------------------------------------

const copyAs = (finding, change) => ({ ...JSON.parse(JSON.stringify(finding)), change });

/**
 * Compare a current report with a previous one.
 * @returns {{ findings: object[], resolvedFindings: object[], unverifiedFindings: object[], comparisonSummary: object }}
 *   `findings` are the current findings in their order with `change` set and
 *   IDs carried over from paired previous occurrences. Previous findings that
 *   are absent now are `resolvedFindings`, unless evidence for their domain
 *   regressed, in which case they are `unverifiedFindings`; both keep previous order.
 * @throws {ComparisonError} when the reports are not comparable.
 */
export function compareReports(current, previous) {
  assertComparable(current, previous);
  const { ids, matched } = pairOccurrences(current.findings, previous.findings);
  const findings = current.findings.map((finding, index) => ({
    ...finding,
    findingId: ids[index],
    change: matched[index] === null ? "new" : "unchanged",
  }));
  const paired = new Set(matched.filter((index) => index !== null));
  const absent = previous.findings.filter((_, index) => !paired.has(index));
  const regressions = evidenceRegressions(current, previous);
  const hidden = new Set(regressions.map((entry) => entry.domain));
  const resolvedFindings = absent.filter((finding) => !hidden.has(finding.domain)).map((finding) => copyAs(finding, "resolved"));
  const unverifiedFindings = absent.filter((finding) => hidden.has(finding.domain)).map((finding) => copyAs(finding, "unverified"));
  const domainStatusChanges = Object.keys(current.domains ?? {})
    .filter((domain) => previous.domains?.[domain] && previous.domains[domain].status !== current.domains[domain].status)
    .map((domain) => ({ domain, previous: previous.domains[domain].status, current: current.domains[domain].status }));
  const count = (change) => findings.filter((finding) => finding.change === change).length;
  return {
    findings,
    resolvedFindings,
    unverifiedFindings,
    comparisonSummary: {
      baseline: { mode: previous.mode, fingerprint: previous.design?.fingerprint ?? null, findings: previous.findings.length },
      new: count("new"),
      unchanged: count("unchanged"),
      resolved: resolvedFindings.length,
      unverified: unverifiedFindings.length,
      domainStatusChanges,
      evidenceRegressions: regressions,
    },
  };
}
