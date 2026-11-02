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
 *   selector (or node fingerprint when there is no selector), property, token,
 *   and scheme. Line, column, message prose, severity, evidence, values,
 *   impact, and recommendation are excluded, so moving a declaration keeps its
 *   ID while changing what it targets changes the ID. Findings that share a
 *   semantic key get ordinal suffixes (`-2`, `-3`) in report order.
 * - `compareReports`: classifies current findings as `new` or `unchanged` and
 *   lists previous findings that are absent as `resolvedFindings`, after
 *   checking that the two reports are comparable.
 *
 * Source paths in IDs are the report's public paths (relative to the run's
 * working directory), so compared runs must use the same working directory.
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

/** Selector when present; otherwise the node fingerprint; otherwise none. */
function targetOf(finding) {
  if (nonEmpty(finding.selector)) return ["selector", finding.selector];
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

/**
 * Throw a `ComparisonError` unless `previous` can be compared with a run
 * described by `current` (a report, or the subset `{ schemaVersion, mode,
 * design: { fingerprint }, options: { checks, schemes, identityToken } }`).
 */
export function assertComparable(current, previous) {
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
}

/**
 * Compare a current report with a previous one.
 * @returns {{ findings: object[], resolvedFindings: object[], comparisonSummary: object }}
 *   `findings` are the current findings in their order with `change` set;
 *   `resolvedFindings` are previous findings absent now, in previous order.
 * @throws {ComparisonError} when the reports are not comparable.
 */
export function compareReports(current, previous) {
  assertComparable(current, previous);
  const previousIds = new Set(previous.findings.map((finding) => finding.findingId));
  const currentIds = new Set(current.findings.map((finding) => finding.findingId));
  const findings = current.findings.map((finding) => ({
    ...finding,
    change: previousIds.has(finding.findingId) ? "unchanged" : "new",
  }));
  const resolvedFindings = previous.findings
    .filter((finding) => !currentIds.has(finding.findingId))
    .map((finding) => ({ ...JSON.parse(JSON.stringify(finding)), change: "resolved" }));
  const domainStatusChanges = Object.keys(current.domains ?? {})
    .filter((domain) => previous.domains?.[domain] && previous.domains[domain].status !== current.domains[domain].status)
    .map((domain) => ({ domain, previous: previous.domains[domain].status, current: current.domains[domain].status }));
  const count = (change) => findings.filter((finding) => finding.change === change).length;
  return {
    findings,
    resolvedFindings,
    comparisonSummary: {
      baseline: { mode: previous.mode, fingerprint: previous.design?.fingerprint ?? null, findings: previous.findings.length },
      new: count("new"),
      unchanged: count("unchanged"),
      resolved: resolvedFindings.length,
      domainStatusChanges,
    },
  };
}
