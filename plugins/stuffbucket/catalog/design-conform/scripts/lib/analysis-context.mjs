import path from "node:path";
import process from "node:process";

import { canonicalColorAuthority } from "./colors.mjs";
import { ARIA_BASELINE, discoverComponents } from "./component-discovery.mjs";
import { TargetLoadError } from "./document-loader.mjs";
import { SCHEMES, declarationApplicability } from "./token-resolver.mjs";
import { canonicalTypographyAuthority } from "./typography.mjs";

/**
 * Analysis context: the one immutable value every analyzer receives.
 *
 * `createAnalysisContext` freezes the design and target snapshots, attaches the
 * shared services analyzers consume (the single html-validate run, component
 * discovery, normalized options), and decides each selected domain's
 * prerequisite status *before* any analyzer runs:
 *
 * - `complete`        every prerequisite for the domain is satisfied in every selected scheme;
 * - `partial`         the domain runs, but some selected scheme lacks design authority, has
 *                     canonical tokens that cannot be resolved (`canonical-unresolved`), or
 *                     some input that may apply there is unavailable;
 * - `blocked`         the design contract configures the domain but no selected scheme has
 *                     usable authority (duplicate authority, unreadable or unparseable source,
 *                     or canonical tokens none of which resolve statically);
 * - `not-configured`  there is no design policy for the domain (discovery mode, or a
 *                     contract that never configures it).
 *
 * Markup and semantics need no design policy. Colors and typography read their
 * authority straight from the DesignSnapshot. Input gaps (unavailable or
 * unparseable stylesheets, a probable application shell, unsupported static
 * features) are evaluated per selected scheme with the shared applicability
 * service, so a conditional dark-only stylesheet never opens the light scheme.
 *
 * Absolute source identities stay absolute here; only the public report
 * relativizes them (see `report.mjs`).
 *
 * @typedef {"markup" | "semantics" | "colors" | "typography"} Domain
 * @typedef {"light" | "dark"} Scheme
 * @typedef {"complete" | "partial" | "blocked" | "not-configured"} DomainStatus
 * @typedef {{ code: string, scheme: Scheme | null, message: string }} OpenPrerequisite
 *   `scheme` is null when the prerequisite is open in every selected scheme.
 * @typedef {{ status: DomainStatus, blockedBy: OpenPrerequisite[] }} DomainState
 * @typedef {{
 *   code: "stylesheet-unavailable" | "stylesheet-unparseable" | "style-attribute-unparseable"
 *     | "application-shell" | "declarative-shadow-dom",
 *   input: string | null, schemes: Scheme[], domains: Domain[], message: string
 * }} InputGap An input that may change a conclusion but is absent from the analysis.
 *
 * @typedef {{
 *   design: import("./design-loader.mjs").DesignSnapshot,
 *   target: import("./document-loader.mjs").TargetSnapshot,
 *   htmlValidation: import("./html-validation.mjs").HtmlValidation | null,
 *   components: import("./component-discovery.mjs").ComponentDiscovery | null,
 *   checks: Domain[], schemes: Scheme[], identityToken: string | null,
 *   discoverComponents: boolean,
 *   domains: Partial<Record<Domain, DomainState>>,
 *   inputGaps: InputGap[],
 *   capabilities: object,
 *   baseDir: string
 * }} AnalysisContext
 */

export const DOMAINS = Object.freeze(["markup", "semantics", "colors", "typography"]);
export const DEFAULT_SCHEMES = SCHEMES;

const DESIGN_DOMAIN = Object.freeze({ colors: "color", typography: "typography" });
const STYLE_DOMAINS = Object.freeze(["colors", "typography"]);

/** An invalid option value; the CLI reports it as a usage error. */
export class AnalysisOptionError extends TypeError {
  constructor(message) {
    super(message);
    this.name = "AnalysisOptionError";
    this.code = "INVALID_OPTION";
  }
}

function listOf(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeList(value, allowed, option) {
  const items = listOf(value);
  if (items.length === 0) {
    throw new AnalysisOptionError(`${option} expects at least one of: ${allowed.join(", ")}`);
  }
  const unknown = items.filter((item) => !allowed.includes(item));
  if (unknown.length > 0) {
    throw new AnalysisOptionError(`${option} has unknown value ${unknown.map((item) => `"${item}"`).join(", ")}; expected ${allowed.join(", ")}`);
  }
  // Canonical order: the order the user typed never changes the report.
  return allowed.filter((item) => items.includes(item));
}

/** `--checks` value (comma list or array) in canonical domain order. */
export const normalizeChecks = (value = DOMAINS) => normalizeList(value, DOMAINS, "--checks");

/** `--schemes` value (comma list or array) in canonical scheme order. */
export const normalizeSchemes = (value = SCHEMES) => normalizeList(value, SCHEMES, "--schemes");

const IDENTITY_TOKEN = /^(?:--[A-Za-z0-9_-]+|[A-Za-z_][A-Za-z0-9_-]*)$/;

/**
 * The configured identity token as a custom-property name (`brand` and
 * `--brand` both become `--brand`), or null when none is configured. This is
 * the only place the identity token is defined; there is no implicit default.
 */
export function normalizeIdentityToken(value) {
  if (value === null || value === undefined) return null;
  const name = String(value).trim();
  if (!IDENTITY_TOKEN.test(name)) {
    throw new AnalysisOptionError(`--identity-token expects a custom property name such as --color-brand, got "${value}"`);
  }
  return name.startsWith("--") ? name : `--${name}`;
}

/** Freeze an object graph without recursion (parsed DOM trees are deep and cyclic). */
function deepFreeze(root) {
  const stack = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== "object" || Object.isFrozen(value) || ArrayBuffer.isView(value)) continue;
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor && "value" in descriptor) stack.push(descriptor.value);
    }
  }
  return root;
}

/** Selected schemes in which a sheet-like `{ conditions }` may apply. */
function affectedSchemes(sheet, schemes) {
  const applicability = declarationApplicability(sheet, { context: [] }, schemes);
  return schemes.filter((scheme) => applicability[scheme].state !== "no");
}

/**
 * Reasons the loader records when reading or fetching a same-origin stylesheet
 * failed. They match the failures the loader already treats as operational for
 * unconditional stylesheets; cross-origin, unsupported-scheme, invalid-url, and
 * cross-origin-redirect entries were never same-origin reads and stay partial.
 */
const SAME_ORIGIN_LOAD_FAILURES = new Set(["not-found", "read-error", "http-error", "network-error", "no-fetch"]);

/**
 * A missing same-origin conditional stylesheet whose conditions definitely
 * apply (`yes`, not `maybe`) to a selected scheme leaves that scheme's report
 * incomplete, so it is an operational failure exactly like an unconditional one.
 * @throws {TargetLoadError}
 */
function assertRequiredStylesheets(target, schemes) {
  for (const entry of target.capabilities?.unavailableStylesheets ?? []) {
    if (!SAME_ORIGIN_LOAD_FAILURES.has(entry.reason)) continue;
    const applicability = declarationApplicability({ conditions: entry.conditions ?? null }, { context: [] }, schemes);
    const scheme = schemes.find((candidate) => applicability[candidate].state === "yes");
    if (scheme === undefined) continue;
    const name = entry.resolved ?? entry.href ?? "(unknown)";
    throw new TargetLoadError(
      `Required stylesheet ${name} is unavailable (${entry.reason}) and applies to the selected ${scheme} scheme`,
      { code: "STYLESHEET_UNAVAILABLE", identity: entry.resolved ?? null, referrer: entry.referrer ?? null },
    );
  }
}

/** Inputs absent from the analysis that may change a conclusion, per selected scheme. */
function collectInputGaps(target, schemes) {
  const gaps = [];
  const capabilities = target.capabilities ?? {};
  for (const entry of capabilities.unavailableStylesheets ?? []) {
    const input = entry.resolved ?? entry.href ?? "(unknown)";
    gaps.push({
      code: "stylesheet-unavailable",
      input,
      schemes: affectedSchemes({ conditions: entry.conditions ?? null }, schemes),
      domains: [...STYLE_DOMAINS],
      message: `Stylesheet ${input} was not loaded (${entry.reason}); declarations it may contain are not analyzed`,
    });
  }
  for (const sheet of target.stylesheets ?? []) {
    if (sheet.parsed !== false) continue;
    gaps.push({
      code: "stylesheet-unparseable",
      input: sheet.identity ?? sheet.source ?? null,
      schemes: affectedSchemes(sheet, schemes),
      domains: [...STYLE_DOMAINS],
      message: `Stylesheet ${sheet.identity ?? sheet.source} could not be parsed; its declarations are not analyzed`,
    });
  }
  for (const attribute of target.styleAttributes ?? []) {
    if (attribute.parsed !== false) continue;
    gaps.push({
      code: "style-attribute-unparseable",
      input: attribute.selector ?? attribute.nodeId ?? null,
      schemes: [...schemes],
      domains: [...STYLE_DOMAINS],
      message: `The style attribute on ${attribute.selector ?? `<${attribute.element}>`} could not be parsed; its declarations are not analyzed`,
    });
  }
  if (capabilities.applicationShell?.probable) {
    gaps.push({
      code: "application-shell",
      input: null,
      schemes: [...schemes],
      domains: [...DOMAINS],
      message: "Probable client-rendered application shell; DOM and styles created at runtime are absent",
    });
  }
  for (const feature of capabilities.unsupportedFeatures ?? []) {
    if (feature.feature !== "declarative-shadow-dom") continue;
    gaps.push({
      code: "declarative-shadow-dom",
      input: feature.source?.file ?? null,
      schemes: [...schemes],
      domains: ["semantics", ...STYLE_DOMAINS],
      message: feature.impact,
    });
  }
  return gaps;
}

/** One open prerequisite per gap; `scheme` is null when every selected scheme is affected. */
function gapPrerequisites(gaps, domain, schemes) {
  const open = [];
  for (const gap of gaps) {
    if (!gap.domains.includes(domain) || gap.schemes.length === 0) continue;
    const all = gap.schemes.length === schemes.length;
    for (const scheme of all ? [null] : gap.schemes) open.push({ code: gap.code, scheme, message: gap.message });
  }
  return open;
}

/** Design authority status for one design domain in each selected scheme. */
function authorityBySchemes(design, designDomain, schemes) {
  // An unparseable canonical source withholds every scheme's verdicts in the
  // analyzers, not only the themes it covers, so it blocks them all here too.
  const unparseable = design.sources.some(
    (source) => source.role === "canonical" && source.domains.includes(designDomain) && source.parseError !== null,
  );
  return Object.fromEntries(
    schemes.map((scheme) => {
      const status = design.themes.find((theme) => theme.name === scheme)?.authority[designDomain]?.status ?? "not-configured";
      return [scheme, unparseable && status === "canonical" ? "blocked" : status];
    }),
  );
}

function authorityPrerequisites(design, designDomain, authority, schemes) {
  const open = [];
  const blocked = schemes.filter((scheme) => authority[scheme] === "blocked");
  if (blocked.length > 0) {
    const seen = new Set();
    for (const diagnostic of design.diagnostics) {
      if (diagnostic.domain !== designDomain || diagnostic.severity !== "error") continue;
      if (diagnostic.theme !== null && !blocked.includes(diagnostic.theme)) continue;
      const key = `${diagnostic.code}\0${diagnostic.theme}\0${diagnostic.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      open.push({ code: diagnostic.code, scheme: diagnostic.theme, message: diagnostic.message });
    }
    if (open.length === 0) {
      for (const scheme of blocked) {
        open.push({ code: "authority-blocked", scheme, message: `Canonical ${designDomain} authority is blocked for the ${scheme} theme` });
      }
    }
  }
  if (schemes.some((scheme) => authority[scheme] === "canonical")) {
    for (const scheme of schemes.filter((candidate) => authority[candidate] === "not-configured")) {
      open.push({
        code: "theme-not-configured",
        scheme,
        message: `The design contract has no canonical ${designDomain} source for the ${scheme} theme`,
      });
    }
  }
  return open;
}

/**
 * Per canonical scheme, how many canonical tokens of a style domain resolve
 * statically and which do not, from the same authority the analyzer uses.
 * @returns {Map<Scheme, { resolved: number, unresolved: string[] }>}
 */
function canonicalCoverage(design, domain, schemes) {
  const coverage = new Map();
  if (domain === "colors") {
    const authority = canonicalColorAuthority(design, schemes);
    for (const scheme of authority.canonicalSchemes) {
      coverage.set(scheme, { resolved: authority.palette.get(scheme).length, unresolved: authority.unresolved.get(scheme).map((entry) => entry.name) });
    }
  } else {
    const authority = canonicalTypographyAuthority(design, schemes);
    for (const scheme of authority.canonicalSchemes) {
      const entries = [...authority.canonicalValues.get(scheme).values()];
      coverage.set(scheme, {
        resolved: entries.filter((entry) => entry.normalized !== null).length,
        unresolved: authority.unresolved.get(scheme).map((entry) => entry.name),
      });
    }
  }
  return coverage;
}

/**
 * `canonical-unresolved` prerequisites: a scheme where some canonical token
 * cannot be resolved, or none is declared, has incomplete authority, so
 * literals there that match no resolved token are unresolved rather than
 * design verdicts. One entry with `scheme: null` when every selected scheme
 * has the same gap.
 */
function coveragePrerequisites(coverage, domain, schemes) {
  const designDomain = DESIGN_DOMAIN[domain];
  const verdicts = domain === "colors" ? "off-design" : "off-scale";
  const open = [];
  for (const [scheme, { resolved, unresolved }] of coverage) {
    if (unresolved.length === 0) {
      if (resolved === 0) {
        open.push({
          code: "canonical-unresolved",
          scheme,
          message: `The canonical design declares no ${designDomain} token that resolves statically; no ${verdicts} verdicts are possible`,
        });
      }
      continue;
    }
    const names = [...unresolved].sort();
    const shown = `${names.slice(0, 5).join(", ")}${names.length > 5 ? `, and ${names.length - 5} more` : ""}`;
    open.push({
      code: "canonical-unresolved",
      scheme,
      message:
        `Canonical ${designDomain} ${names.length === 1 ? "token" : "tokens"} ${shown} cannot be resolved statically; ` +
        `literals matching no resolved canonical token are reported unresolved, not ${verdicts}`,
    });
  }
  const same = open.length === schemes.length && open.length > 1 && open.every((entry) => entry.message === open[0].message);
  return same ? [{ ...open[0], scheme: null }] : open;
}

function designDomainState(design, domain, schemes, gaps) {
  const designDomain = DESIGN_DOMAIN[domain];
  const inputs = gapPrerequisites(gaps, domain, schemes);
  if (design.mode !== "conformance") {
    return {
      status: "not-configured",
      blockedBy: [
        {
          code: "design-not-configured",
          scheme: null,
          message: `No design contract was supplied; ${domain} runs in discovery mode and issues no off-design verdicts`,
        },
        ...inputs,
      ],
    };
  }
  const authority = authorityBySchemes(design, designDomain, schemes);
  const statuses = schemes.map((scheme) => authority[scheme]);
  // Approved family stacks are typography policy independent of token authority.
  const stacks = domain === "typography" && design.typography.families.length > 0;
  const coverage = canonicalCoverage(design, domain, schemes);
  // Canonical authority is unusable in a scheme where no canonical token resolves.
  const usable = (scheme) => (coverage.get(scheme)?.resolved ?? 0) > 0;
  const canonical = stacks || schemes.some((scheme) => authority[scheme] === "canonical" && usable(scheme));
  const blockedBy = [
    ...authorityPrerequisites(design, designDomain, authority, schemes),
    ...coveragePrerequisites(coverage, domain, schemes),
    ...inputs,
  ];
  if (!canonical && statuses.every((status) => status === "not-configured")) {
    return {
      status: "not-configured",
      blockedBy: [
        { code: "domain-not-configured", scheme: null, message: `The design contract configures no canonical ${designDomain} policy` },
        ...inputs,
      ],
    };
  }
  if (!canonical) return { status: "blocked", blockedBy };
  return { status: blockedBy.length > 0 ? "partial" : "complete", blockedBy };
}

function documentDomainState(domain, schemes, gaps) {
  const blockedBy = gapPrerequisites(gaps, domain, schemes);
  return { status: blockedBy.length > 0 ? "partial" : "complete", blockedBy };
}

function buildCapabilities(target, htmlValidation, checks, schemes) {
  const capabilities = target.capabilities ?? {};
  const sheetIdentity = new Map((target.stylesheets ?? []).map((sheet) => [sheet.id, sheet.identity]));
  const outsideRootStylesheets = [];
  const outsideRootIdentities = new Set();
  for (const sheet of target.stylesheets ?? []) {
    if (sheet.withinRoot !== false || outsideRootIdentities.has(sheet.identity)) continue;
    outsideRootIdentities.add(sheet.identity);
    outsideRootStylesheets.push({
      identity: sheet.identity,
      kind: sheet.kind,
      href: sheet.href ?? null,
      referrer: sheet.referrer === null || sheet.referrer === undefined ? null : (sheetIdentity.get(sheet.referrer) ?? sheet.referrer),
      supplied: Boolean(sheet.supplied),
    });
  }
  return {
    staticDocument: true,
    runtimeDom: false,
    layout: false,
    htmlValidator: htmlValidation ? `${htmlValidation.validator.name}@${htmlValidation.validator.version}` : null,
    ariaBaseline: checks.includes("semantics") ? ARIA_BASELINE : null,
    applicationShell: {
      probable: Boolean(capabilities.applicationShell?.probable),
      signals: [...(capabilities.applicationShell?.signals ?? [])],
    },
    suppliedStylesheets: [...(capabilities.suppliedStylesheets ?? [])],
    unavailableStylesheets: (capabilities.unavailableStylesheets ?? []).map((entry) => ({
      href: entry.href ?? null,
      resolved: entry.resolved ?? null,
      reason: entry.reason,
      status: entry.status ?? null,
      referrer: entry.referrer === null || entry.referrer === undefined ? null : (sheetIdentity.get(entry.referrer) ?? entry.referrer),
      conditional: Boolean(entry.conditional),
      conditions: entry.conditions ?? null,
      source: entry.source ?? null,
      schemes: affectedSchemes({ conditions: entry.conditions ?? null }, schemes),
    })),
    // Loaded but outside the target root: resource-level security and provenance
    // evidence. Repeated cascade occurrences remain in target.stylesheets.
    outsideRootStylesheets,
    unsupportedFeatures: (capabilities.unsupportedFeatures ?? []).map((feature) => ({ ...feature })),
  };
}

/**
 * Build the immutable analysis context.
 *
 * @param {{
 *   design: import("./design-loader.mjs").DesignSnapshot,
 *   target: import("./document-loader.mjs").TargetSnapshot,
 *   checks?: Domain[] | string, schemes?: Scheme[] | string,
 *   identityToken?: string | null,
 *   htmlValidation?: import("./html-validation.mjs").HtmlValidation | null,
 *   discoverComponents?: boolean, cwd?: string
 * }} input `htmlValidation` is the single validator run over `target.html`;
 *   it is required when markup or semantics is selected. `cwd` is the base for
 *   public report paths (default `process.cwd()`).
 * @returns {AnalysisContext}
 * @throws {AnalysisOptionError} for invalid checks, schemes, or identity token.
 * @throws {TargetLoadError} when a missing same-origin conditional stylesheet
 *   definitely applies to a selected scheme (an operational failure).
 */
export function createAnalysisContext({
  design,
  target,
  checks = DOMAINS,
  schemes = SCHEMES,
  identityToken = null,
  htmlValidation = null,
  discoverComponents: discover = false,
  cwd = process.cwd(),
} = {}) {
  if (!design || !target) throw new TypeError("createAnalysisContext requires design and target snapshots");
  const selectedChecks = normalizeChecks(checks);
  const selectedSchemes = normalizeSchemes(schemes);
  const token = normalizeIdentityToken(identityToken);
  if (!htmlValidation && (selectedChecks.includes("markup") || selectedChecks.includes("semantics"))) {
    throw new TypeError("createAnalysisContext requires htmlValidation when markup or semantics is selected");
  }
  assertRequiredStylesheets(target, selectedSchemes);

  deepFreeze(design);
  deepFreeze(target);
  if (htmlValidation) deepFreeze(htmlValidation);

  const inputGaps = collectInputGaps(target, selectedSchemes);
  const domains = {};
  for (const domain of selectedChecks) {
    domains[domain] = DESIGN_DOMAIN[domain]
      ? designDomainState(design, domain, selectedSchemes, inputGaps)
      : documentDomainState(domain, selectedSchemes, inputGaps);
  }

  const wantsComponents = Boolean(discover) || selectedChecks.includes("semantics");
  return deepFreeze({
    design,
    target,
    htmlValidation: htmlValidation ?? null,
    components: wantsComponents ? discoverComponents(target, design) : null,
    checks: selectedChecks,
    schemes: selectedSchemes,
    identityToken: token,
    discoverComponents: Boolean(discover),
    domains,
    inputGaps,
    capabilities: buildCapabilities(target, htmlValidation, selectedChecks, selectedSchemes),
    baseDir: path.resolve(cwd),
  });
}
