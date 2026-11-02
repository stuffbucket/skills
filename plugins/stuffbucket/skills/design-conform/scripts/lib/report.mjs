import { realpathSync, readFileSync } from "node:fs";
import path from "node:path";
import { URL, fileURLToPath } from "node:url";

import Ajv from "ajv";

import { DOMAINS } from "./analysis-context.mjs";
import { inventoryColors } from "./colors.mjs";
import { REPORT_SCHEMA_VERSION, assignFindingIds, compareReports, enrichFinding } from "./comparison.mjs";
import { inventoryTypography } from "./typography.mjs";

/**
 * Report collection and serialization.
 *
 * `collectReport(context, findings)` turns one analysis run into a ReportV1
 * value: design and target provenance, normalized options, the domain
 * statuses decided before analysis, capabilities, an aggregate of incomplete
 * inputs, summary counts, and the findings in a total deterministic order.
 * `formatJson` serializes it; `formatText` is a deterministic projection of
 * the same value and never consults the analysis context.
 *
 * Public paths are relative to the run's working directory (`context.baseDir`)
 * with `/` separators. The context keeps absolute identities; only the report
 * is relativized, including absolute paths quoted inside messages.
 *
 * Findings are copied through `projectFinding`, which completes their action
 * metadata (`comparison.mjs` routing). After publishing and sorting, every
 * finding gets a stable semantic `findingId`; when a previous report is given,
 * current findings get `change` (new / unchanged) and IDs paired with previous
 * occurrences, and absent previous findings are listed in `resolvedFindings`
 * or, when evidence for their domain regressed, `unverifiedFindings`.
 * Analyzers never see identity or comparison.
 */

export { REPORT_SCHEMA_VERSION };
export const TEXT_SUGGESTION_LIMIT = 50;

const SCHEME_ORDER = [null, "light", "dark"];
const FINDING_KEYS = Object.freeze([
  "findingId",
  "domain",
  "rule",
  "severity",
  "evidence",
  "change",
  "message",
  "impact",
  "recommendation",
  "fixability",
  "suggestedSkill",
  "token",
  "expected",
  "actual",
  "scheme",
  "selector",
  "nodeId",
  "component",
]);
const PATH_KEYS = new Set(["file", "identity", "input", "path", "referrer", "resolved", "source", "value", "design"]);

const schema = JSON.parse(readFileSync(new URL("./report.schema.json", import.meta.url), "utf8"));
let compiled = null;

/**
 * Validate a report against `report.schema.json`.
 * @returns {{ valid: boolean, errors: object[] }}
 */
export function validateReport(report) {
  compiled ??= new Ajv({ allErrors: true, strict: true, allowUnionTypes: true }).compile(schema);
  const valid = compiled(report);
  return { valid, errors: valid ? [] : compiled.errors.map((error) => ({ ...error })) };
}

// ---- Public paths -------------------------------------------------------------

function realpathOrSelf(location) {
  try {
    return realpathSync(location);
  } catch {
    return location;
  }
}

const toSlashes = (text) => text.split(path.sep).join("/");
const isFilesystemRoot = (directory) => path.parse(directory).root === directory;
/** A URL token inside free text; its contents are never prefix-rewritten. */
const URL_TOKEN = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"'<>()]*/g;
const PATH_CHAR = /[A-Za-z0-9._~/\\-]/;

/**
 * Rewrites absolute directories the run is known to have read from into
 * paths relative to the working directory.
 *
 * - Only known, non-root directory prefixes are rewritten, and only where a
 *   path can start, so CSS values such as `/assets/x.png` are never touched.
 * - Filesystem roots (`/`, `C:\`) are never used as prefixes, even when the
 *   working directory is a root.
 * - URLs are never rewritten internally. A whole `file:` URL whose path lies
 *   under a known directory is published as that relative path; every other
 *   URL is kept byte for byte.
 */
function createPublisher(context) {
  const base = path.resolve(context.baseDir);
  const bases = [...new Set([base, realpathOrSelf(base)])];
  const relative = (directory) => {
    const options = bases.map((from) => path.relative(from, directory));
    return options.find((candidate) => !candidate.startsWith("..")) ?? options[options.length - 1];
  };

  const directories = new Set(bases);
  const addFile = (file) => {
    if (typeof file === "string" && path.isAbsolute(file)) directories.add(path.dirname(file));
  };
  const { target, design } = context;
  if (target.input.kind === "file") {
    directories.add(target.input.root);
    addFile(target.input.identity);
  }
  for (const sheet of target.stylesheets) {
    if (sheet.kind === "inline") continue;
    addFile(sheet.identity);
    addFile(sheet.realPath);
  }
  for (const entry of target.capabilities?.unavailableStylesheets ?? []) addFile(entry.resolved);
  for (const supplied of target.capabilities?.suppliedStylesheets ?? []) addFile(supplied);
  addFile(design.source);
  for (const source of design.sources) addFile(source.path);

  const prefixes = [...directories]
    .filter((directory) => !isFilesystemRoot(directory))
    .map((directory) => {
      const publicDirectory = toSlashes(relative(directory));
      return { directory, from: `${directory}${path.sep}`, exact: publicDirectory || ".", to: publicDirectory === "" ? "" : `${publicDirectory}/` };
    })
    // Longest prefix first, so a nested directory wins over its parent.
    .sort((a, b) => b.from.length - a.from.length || (a.from < b.from ? -1 : 1));

  /** Public form of a whole absolute path, or null when it is outside every known directory. */
  const publicPath = (absolute) => {
    for (const prefix of prefixes) {
      if (absolute === prefix.directory) return prefix.exact;
      if (absolute.startsWith(prefix.from)) return `${prefix.to}${toSlashes(absolute.slice(prefix.from.length))}`;
    }
    return null;
  };

  const rewritePaths = (segment) => {
    let result = segment;
    for (const prefix of prefixes) {
      let index = result.indexOf(prefix.from);
      while (index >= 0) {
        const boundary = index === 0 || !PATH_CHAR.test(result[index - 1]);
        if (boundary) {
          result = `${result.slice(0, index)}${prefix.to}${result.slice(index + prefix.from.length)}`;
          index = result.indexOf(prefix.from, index + prefix.to.length);
        } else {
          index = result.indexOf(prefix.from, index + 1);
        }
      }
    }
    return result;
  };

  const rewriteUrl = (token) => {
    if (!/^file:/i.test(token)) return token;
    try {
      return publicPath(fileURLToPath(token)) ?? token;
    } catch {
      return token;
    }
  };

  const publishString = (text, key) => {
    if (PATH_KEYS.has(key) && path.isAbsolute(text)) {
      const whole = publicPath(text);
      if (whole !== null) return whole;
    }
    let result = "";
    let last = 0;
    for (const match of text.matchAll(URL_TOKEN)) {
      result += rewritePaths(text.slice(last, match.index)) + rewriteUrl(match[0]);
      last = match.index + match[0].length;
    }
    return result + rewritePaths(text.slice(last));
  };

  const publish = (value, key = null) => {
    if (typeof value === "string") return publishString(value, key);
    if (Array.isArray(value)) return value.map((item) => publish(item, key));
    if (value && typeof value === "object") {
      const out = {};
      for (const [name, child] of Object.entries(value)) out[name] = publish(child, name);
      return out;
    }
    return value;
  };
  return publish;
}

// ---- Projection ---------------------------------------------------------------

/** `{ file, line, column }` from a SourceSpan or an existing point. */
function pointOf(source) {
  if (!source) return null;
  if (source.start) return { file: source.file ?? null, line: source.start.line ?? null, column: source.start.column ?? null };
  return { file: source.file ?? null, line: source.line ?? null, column: source.column ?? null };
}

const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

/** An actionable finding with exactly the version-1 fields, in schema order. */
function projectFinding(finding) {
  const enriched = enrichFinding(finding);
  const projected = {};
  for (const key of FINDING_KEYS) projected[key] = clone(enriched[key] ?? null);
  // Assigned after publishing and sorting, from public paths.
  projected.findingId = null;
  projected.change = null;
  return projected;
}

const compareText = (a, b) => {
  const left = a ?? "";
  const right = b ?? "";
  return left < right ? -1 : left > right ? 1 : 0;
};
const compareNumber = (a, b) => (a ?? 0) - (b ?? 0);

/** Total order: domain, source position, rule, scheme, then every remaining field. */
function compareFindings(a, b) {
  return (
    DOMAINS.indexOf(a.domain) - DOMAINS.indexOf(b.domain) ||
    compareText(a.actual?.source?.file, b.actual?.source?.file) ||
    compareNumber(a.actual?.source?.line, b.actual?.source?.line) ||
    compareNumber(a.actual?.source?.column, b.actual?.source?.column) ||
    compareText(a.rule, b.rule) ||
    SCHEME_ORDER.indexOf(a.scheme) - SCHEME_ORDER.indexOf(b.scheme) ||
    compareText(a.selector, b.selector) ||
    compareText(a.token, b.token) ||
    compareText(a.message, b.message) ||
    compareText(JSON.stringify(a), JSON.stringify(b))
  );
}

function summarize(findings) {
  const summary = { error: 0, warning: 0, notice: 0, unresolved: 0 };
  for (const finding of findings) {
    summary[finding.severity] += 1;
    if (finding.evidence === "unresolved") summary.unresolved += 1;
  }
  return summary;
}

/** Text a finding message uses when it depends on an unavailable stylesheet. */
const citesInput = (finding, input) => input !== null && finding.message.includes(`stylesheet ${input} is unavailable`);

function designProvenance(design) {
  return {
    name: design.name,
    source: design.source,
    fingerprint: design.fingerprint,
    sources: design.sources.map((source) => ({
      id: source.id,
      role: source.role,
      type: source.type,
      path: source.path,
      domains: [...source.domains],
      themes: [...source.themes],
      status: source.status,
      sha256: source.sha256,
      error: source.error,
      parseError: clone(source.parseError),
    })),
    diagnostics: design.diagnostics.map((diagnostic) => ({
      severity: diagnostic.severity,
      domain: diagnostic.domain,
      theme: diagnostic.theme,
      code: diagnostic.code,
      message: diagnostic.message,
      sourceIds: [...diagnostic.sourceIds],
    })),
  };
}

function targetProvenance(target) {
  const sheetIdentity = new Map(target.stylesheets.map((sheet) => [sheet.id, sheet.identity]));
  return {
    kind: target.input.kind,
    value: target.input.identity,
    bom: Boolean(target.input.bom),
    stylesheets: target.stylesheets.map((sheet) => ({
      identity: sheet.identity,
      kind: sheet.kind,
      href: sheet.href ?? null,
      referrer: sheet.referrer ? (sheetIdentity.get(sheet.referrer) ?? sheet.referrer) : null,
      conditions: clone(sheet.conditions ?? null),
      supplied: Boolean(sheet.supplied),
      withinRoot: Boolean(sheet.withinRoot),
      parsed: sheet.parsed !== false,
    })),
    diagnostics: target.diagnostics.map((diagnostic) => ({
      severity: diagnostic.severity,
      code: diagnostic.code,
      message: diagnostic.message,
      source: pointOf(diagnostic.source),
    })),
  };
}

function capabilitiesOf(context) {
  const { capabilities } = context;
  return {
    staticDocument: capabilities.staticDocument,
    runtimeDom: capabilities.runtimeDom,
    layout: capabilities.layout,
    htmlValidator: capabilities.htmlValidator,
    ariaBaseline: capabilities.ariaBaseline,
    applicationShell: clone(capabilities.applicationShell),
    suppliedStylesheets: [...capabilities.suppliedStylesheets],
    unavailableStylesheets: capabilities.unavailableStylesheets.map((entry) => ({ ...clone(entry), source: pointOf(entry.source) })),
    outsideRootStylesheets: clone(capabilities.outsideRootStylesheets),
    unsupportedFeatures: capabilities.unsupportedFeatures.map((feature) => ({
      feature: feature.feature,
      source: pointOf(feature.source),
      impact: feature.impact,
    })),
    // Counted after publishing, so inputs and messages use the same public spelling.
    incompleteInputs: context.inputGaps
      .filter((gap) => gap.schemes.length > 0)
      .map((gap) => ({
        code: gap.code,
        input: gap.input,
        schemes: [...gap.schemes],
        domains: gap.domains.filter((domain) => context.checks.includes(domain)),
        message: gap.message,
        findings: 0,
      }))
      .filter((gap) => gap.domains.length > 0),
  };
}

/** Public projection of one `@font-face` problem (internal sheet positions dropped). */
const faceProblem = (problem) => ({
  descriptor: problem.descriptor,
  value: problem.value,
  reason: problem.reason,
  source: pointOf(problem.source),
});

/** `inventoryTypography` with the font-face inventory reduced to its public fields. */
function typographyInventory(context) {
  const inventory = inventoryTypography(context);
  const { fontFaces } = inventory;
  return {
    ...clone({ ...inventory, fontFaces: null }),
    fontFaces: {
      faces: fontFaces.faces.map((face) => ({
        family: face.family,
        familyKey: face.familyKey,
        weight: clone(face.weight),
        style: clone(face.style),
        stretch: clone(face.stretch),
        authored: clone(face.authored),
        src: face.src,
        unicodeRange: face.unicodeRange,
        variationSettings: face.variationSettings,
        conditions: [...face.conditions],
        applicability: clone(face.applicability),
        source: pointOf(face.source),
        valid: face.valid,
        problems: face.problems.map(faceProblem),
      })),
      incomplete: clone(fontFaces.incomplete),
      problems: fontFaces.problems.map(faceProblem),
    },
  };
}

/**
 * Discovery-mode inventories and suggested configuration for the selected
 * style domains; null in conformance mode, where the contract is the policy.
 */
function inventoriesOf(context) {
  if (context.design.mode === "conformance") return null;
  return {
    colors: context.checks.includes("colors") ? clone(inventoryColors(context)) : null,
    typography: context.checks.includes("typography") ? typographyInventory(context) : null,
  };
}

/**
 * Collect one run into a ReportV1 value.
 * @param {import("./analysis-context.mjs").AnalysisContext} context
 * @param {object[]} findings Findings from the selected analyzers, in any order.
 * @param {{ previous?: object | null }} [options] A schema-valid earlier report to compare with.
 * @returns {object} ReportV1
 * @throws {import("./comparison.mjs").ComparisonError} when `previous` is not comparable.
 */
export function collectReport(context, findings, { previous = null } = {}) {
  const { design, target } = context;
  const publish = createPublisher(context);
  const report = publish({
    schemaVersion: REPORT_SCHEMA_VERSION,
    mode: design.mode === "conformance" ? "conformance" : "discovery",
    design: designProvenance(design),
    input: targetProvenance(target),
    options: {
      checks: [...context.checks],
      schemes: [...context.schemes],
      identityToken: context.identityToken,
      discoverComponents: context.discoverComponents,
      design: design.source,
      stylesheets: [...(target.capabilities?.suppliedStylesheets ?? [])],
    },
    domains: clone(context.domains),
    capabilities: capabilitiesOf(context),
    summary: null,
    comparisonSummary: null,
    findings: findings.map(projectFinding),
    resolvedFindings: null,
    unverifiedFindings: null,
    inventories: inventoriesOf(context),
    components: context.discoverComponents && context.components ? clone(context.components) : null,
  });
  // Sort after publishing so the order never depends on where the run happened.
  report.findings.sort(compareFindings);
  // Identity uses public paths and the sorted order (for same-key ordinals).
  report.findings = assignFindingIds(report.findings);
  if (previous) {
    const comparison = compareReports(report, previous);
    report.findings = comparison.findings;
    report.resolvedFindings = comparison.resolvedFindings.sort(compareFindings);
    report.unverifiedFindings = comparison.unverifiedFindings.sort(compareFindings);
    report.comparisonSummary = comparison.comparisonSummary;
  }
  report.summary = summarize(report.findings);
  for (const gap of report.capabilities.incompleteInputs) {
    gap.findings = report.findings.filter((finding) => citesInput(finding, gap.input)).length;
  }
  return report;
}

/** Stable JSON serialization of a report. */
export function formatJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

// ---- Text projection -------------------------------------------------------------

const plural = (count, singular, pluralForm = `${singular}s`) => `${count} ${count === 1 ? singular : pluralForm}`;
const schemeLabel = (scheme) => scheme ?? "all schemes";
const where = (point) => {
  if (!point || !point.file) return "(no source)";
  return [point.file, point.line, point.column].filter((part) => part !== null && part !== undefined).join(":");
};

function textHeader(report, lines) {
  lines.push(`design-conform report (schema ${report.schemaVersion})`);
  lines.push(`Mode: ${report.mode}`);
  if (report.mode === "conformance") {
    lines.push(`Design: ${report.design.name} (${report.design.source}, ${report.design.fingerprint})`);
  } else {
    lines.push("Design: none (discovery mode; no off-design verdicts)");
  }
  lines.push(`Input: ${report.input.kind} ${report.input.value}`);
  lines.push(`Checks: ${report.options.checks.join(", ")}`);
  lines.push(`Schemes: ${report.options.schemes.join(", ")}`);
  lines.push(`Identity token: ${report.options.identityToken ?? "(none)"}`);
}

function textDomains(report, lines) {
  lines.push("", "Domains:");
  const width = Math.max(...Object.keys(report.domains).map((domain) => domain.length));
  for (const [domain, state] of Object.entries(report.domains)) {
    lines.push(`  ${domain.padEnd(width)}  ${state.status}`);
    for (const entry of state.blockedBy) lines.push(`    - ${entry.code} [${schemeLabel(entry.scheme)}]: ${entry.message}`);
  }
}

function textCapabilities(report, lines) {
  const capabilities = report.capabilities;
  lines.push("", "Capabilities:");
  lines.push("  Static document only; runtime DOM, layout, and rendered color are not analyzed.");
  if (capabilities.htmlValidator) lines.push(`  HTML validator: ${capabilities.htmlValidator}`);
  if (capabilities.ariaBaseline) lines.push(`  ARIA baseline: ${capabilities.ariaBaseline}`);
  if (capabilities.applicationShell.probable) {
    lines.push(`  Probable client-rendered application shell (signals: ${capabilities.applicationShell.signals.join(", ")})`);
  }
  if (capabilities.suppliedStylesheets.length > 0) {
    lines.push(`  Supplied stylesheets: ${capabilities.suppliedStylesheets.join(", ")}`);
  }
  if (capabilities.unavailableStylesheets.length > 0) {
    lines.push("  Unavailable stylesheets:");
    for (const entry of capabilities.unavailableStylesheets) {
      const affects = entry.schemes.length > 0 ? `affects ${entry.schemes.join(", ")}` : "affects no selected scheme";
      lines.push(`    - ${entry.resolved ?? entry.href} (${entry.reason}${entry.conditional ? ", conditional" : ""}; ${affects}) referenced at ${where(entry.source)}`);
    }
  }
  if (capabilities.outsideRootStylesheets.length > 0) {
    lines.push("  Stylesheets loaded from outside the analysis root (verify they are intended):");
    for (const entry of capabilities.outsideRootStylesheets) {
      lines.push(`    - ${entry.identity} (${entry.kind}${entry.supplied ? ", supplied" : ""})`);
    }
  }
  if (capabilities.unsupportedFeatures.length > 0) {
    lines.push("  Unsupported features:");
    for (const feature of capabilities.unsupportedFeatures) lines.push(`    - ${feature.feature} at ${where(feature.source)}: ${feature.impact}`);
  }
  if (capabilities.incompleteInputs.length > 0) {
    lines.push("  Incomplete inputs:");
    for (const gap of capabilities.incompleteInputs) {
      const cited =
        gap.code === "stylesheet-unavailable" && gap.findings > 0
          ? `; ${plural(gap.findings, "unresolved finding")} ${gap.findings === 1 ? "depends" : "depend"} on unavailable stylesheet ${gap.input}`
          : "";
      lines.push(`    - ${gap.code} [${gap.schemes.join(", ")}] affects ${gap.domains.join(", ")}${cited}`);
    }
  }
}

function textFinding(finding, lines, indent) {
  const scheme = finding.scheme ? ` (${finding.scheme})` : "";
  const selector = finding.selector ? ` ${finding.selector}` : "";
  lines.push(`${indent}${finding.severity} ${finding.rule} [${finding.evidence}]${scheme} ${where(finding.actual.source)}${selector}`);
  lines.push(`${indent}  ${finding.message}`);
  // The route is a hint for the reader; nothing is invoked or edited.
  lines.push(`${indent}  Fix (${finding.fixability}; ${finding.suggestedSkill}): ${finding.recommendation}`);
  lines.push(`${indent}  ID: ${finding.findingId}`);
}

/** Findings grouped by selected domain; `inputs` are the unavailable inputs whose notices are aggregated. */
function textDomainGroups(report, findings, inputs, lines, indent) {
  for (const domain of report.options.checks) {
    const inDomain = findings.filter((finding) => finding.domain === domain);
    lines.push(`${indent}${domain} (${inDomain.length})`);
    // Notices that only restate an unavailable input are aggregated; JSON keeps each one.
    const aggregated = new Set(
      inDomain.filter((finding) => finding.evidence === "unresolved" && inputs.some((gap) => citesInput(finding, gap.input))),
    );
    for (const finding of inDomain) {
      if (!aggregated.has(finding)) textFinding(finding, lines, `${indent}  `);
    }
    if (aggregated.size > 0) {
      lines.push(`${indent}  + ${plural(aggregated.size, "unresolved finding")} from incomplete inputs (see Incomplete inputs; listed individually in --json)`);
    }
  }
}

function textComparison(report, lines) {
  const comparison = report.comparisonSummary;
  const { baseline } = comparison;
  lines.push(
    "",
    `Comparison: ${comparison.new} new, ${comparison.unchanged} unchanged, ${comparison.resolved} resolved, ${comparison.unverified} unverified ` +
      `(baseline: ${baseline.mode}${baseline.fingerprint ? ` ${baseline.fingerprint}` : ""}, ${plural(baseline.findings, "finding")})`,
  );
  for (const change of comparison.domainStatusChanges) {
    lines.push(`  ${change.domain} status changed from ${change.previous} to ${change.current}`);
  }
  for (const regression of comparison.evidenceRegressions) {
    lines.push(`  Evidence regressed for ${regression.domain}; its absent findings are unverified, not resolved:`);
    for (const reason of regression.reasons) lines.push(`    - ${reason}`);
  }
}

function textFindings(report, lines) {
  const { summary } = report;
  lines.push(
    "",
    `Summary: ${plural(summary.error, "error")}, ${plural(summary.warning, "warning")}, ${plural(summary.notice, "notice")}; ` +
      `${summary.unresolved} with unresolved evidence (counted within the severities)`,
  );
  const inputs = report.capabilities.incompleteInputs.filter((gap) => gap.code === "stylesheet-unavailable" && gap.findings > 0);
  if (!report.comparisonSummary) {
    lines.push("", "Findings:");
    textDomainGroups(report, report.findings, inputs, lines, "  ");
    return;
  }
  textComparison(report, lines);
  // New first, then unchanged, then resolved; unverified (lost evidence) last.
  const groups = [
    ["New findings", report.findings.filter((finding) => finding.change === "new"), inputs],
    ["Unchanged findings", report.findings.filter((finding) => finding.change === "unchanged"), inputs],
    ["Resolved findings", report.resolvedFindings, []],
    ["Unverified findings", report.unverifiedFindings, []],
  ];
  for (const [label, findings, groupInputs] of groups) {
    lines.push("", `${label} (${findings.length}):`);
    textDomainGroups(report, findings, groupInputs, lines, "  ");
  }
}

function textComponents(report, lines) {
  const { components } = report;
  if (!components) return;
  const bands = ["authoritative", "strong", "probable", "weak", "unknown"];
  const counts = bands.map((band) => `${band} ${components.candidates.filter((candidate) => candidate.confidence === band).length}`);
  lines.push("", "Components:");
  lines.push(`  Candidates: ${components.candidates.length} (${counts.join(", ")})`);
  lines.push(`  Repeated structures: ${components.clusters.length}`);
  for (const entry of components.unresolved) lines.push(`  Unresolved contract mapping ${entry.name} ${entry.selector}: ${entry.reason}`);
  const { suggestions } = components;
  lines.push(`  Suggested contract mappings (${suggestions.length}; review before adding to the design contract):`);
  for (const suggestion of suggestions.slice(0, TEXT_SUGGESTION_LIMIT)) {
    lines.push(`    ${suggestion.selector}  ${suggestion.name} (${suggestion.confidence}, ${plural(suggestion.matches, "match", "matches")})`);
  }
  const omitted = suggestions.length - TEXT_SUGGESTION_LIMIT;
  if (omitted > 0) lines.push(`    ${plural(omitted, "more suggestion")} omitted; use --json for the complete list.`);
}

const PATTERN_TEXT_LIMIT = 12;

/** Counts and suggested configuration only; the full inventories stay in JSON. */
function textInventories(report, lines) {
  const { inventories } = report;
  if (!inventories) return;
  lines.push("", "Inventories (discovery):");
  const { colors, typography } = inventories;
  const names = (rows) => new Set(rows.map((row) => row.name)).size;
  if (colors) {
    lines.push(`  Colors: ${plural(names(colors.tokens), "token")}, ${plural(colors.literals.length, "literal color")}`);
  }
  if (typography) {
    const firstChoice = typography.families.filter((family) => family.firstChoice && !family.generic).length;
    lines.push(
      `  Typography: ${plural(typography.declarations.length, "declaration")}, ${plural(typography.families.length, "family", "families")} ` +
        `(${firstChoice} first-choice), ${plural(names(typography.tokens), "token")}, ${plural(typography.fontFaces.faces.length, "local font face")}, ` +
        `${plural(typography.requests.length, "face request")}`,
    );
  }
  if (!colors && !typography) lines.push("  (colors and typography were not selected)");
  const suggested = [
    ["color", colors?.suggestedTokenPatterns ?? []],
    ["typography", typography?.suggestedTokenPatterns ?? []],
  ].filter(([, patterns]) => patterns.length > 0);
  if (suggested.length === 0) return;
  lines.push("  Suggested configuration (review before adding to .design-conform.json; full lists in --json):");
  for (const [domain, patterns] of suggested) {
    const shown = patterns.slice(0, PATTERN_TEXT_LIMIT).map((pattern) => JSON.stringify(pattern));
    const more = patterns.length > PATTERN_TEXT_LIMIT ? ` (+${patterns.length - PATTERN_TEXT_LIMIT} more)` : "";
    lines.push(`    tokenPatterns.${domain}: [${shown.join(", ")}]${more}`);
  }
}

/**
 * Human-readable projection of a report. Deterministic: the same report
 * always yields the same text.
 */
export function formatText(report) {
  const lines = [];
  textHeader(report, lines);
  textDomains(report, lines);
  textCapabilities(report, lines);
  if (report.design.diagnostics.length > 0) {
    lines.push("", "Design diagnostics:");
    for (const diagnostic of report.design.diagnostics) {
      lines.push(`  ${diagnostic.severity} ${diagnostic.code} [${diagnostic.domain}${diagnostic.theme ? `, ${diagnostic.theme}` : ""}]: ${diagnostic.message}`);
    }
  }
  textInventories(report, lines);
  textFindings(report, lines);
  textComponents(report, lines);
  return `${lines.join("\n")}\n`;
}
