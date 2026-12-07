import { parseCssColor } from "./colors.mjs";
import {
  applicableSchemes,
  canonicalSheets,
  createCollector,
  findingFactory,
  malformedOutcome,
  memoizeByContext,
  referenceOutcome,
  unresolvedOutcome,
} from "./domain-analysis.mjs";
import { blockWinner, collectFaceRequests, collectFontFaces, declarationBlocks } from "./font-faces.mjs";
import {
  SCHEMES,
  collectRootTokens,
  declarationApplicability,
  findVarReferences,
  isDescriptor,
  matchesTokenPattern,
  resolveToken,
  resolveValue,
  rootTokenNames,
  rootWinner,
  scopedOnlyTokens,
  sourcePoint,
} from "./token-resolver.mjs";
import {
  AXIS_PROPERTIES,
  TYPOGRAPHY_PROPERTIES,
  familyKey,
  isCssWide,
  normalizeTypographyValue,
  parseFamilyList,
  parseVariationSettings,
  registeredAxisValue,
  tokenKind,
  validateTypographyValue,
} from "./typography-values.mjs";

export { checkFontFace, collectFontFaces } from "./font-faces.mjs";
export {
  TYPOGRAPHY_PROPERTIES,
  normalizeTypographyValue,
  parseFamilyList,
  parseVariationSettings,
  tokenKind,
  validateTypographyValue,
} from "./typography-values.mjs";

/**
 * Typography conformance and discovery.
 *
 * Works on authored declarations, `style` attributes, `@font-face` rules, and
 * the bounded custom-property graph from `token-resolver.mjs`. It never claims
 * that a font loaded, won fallback, supports a variation axis, or produced any
 * geometry: every conclusion is about declarations. Value grammar lives in
 * `typography-values.mjs`; the face inventory and requests in `font-faces.mjs`.
 *
 * Sub-checks have separate authority (see `typographyChecks`):
 * - stacks: explicit `typography.families` in a conformance contract;
 * - tokens: canonical typography sources per scheme;
 * - font faces: a locally complete `@font-face` inventory (conformance only;
 *   discovery mode lists requests in `inventoryTypography`).
 */

const DOMAIN = "typography";

export const TYPOGRAPHY_RULES = Object.freeze([
  "typography/off-stack",
  "typography/token-bypass",
  "typography/off-scale",
  "typography/token-value-drift",
  "typography/undeclared-token",
  "typography/missing-font-weight",
  "typography/missing-font-style",
  "typography/font-face-unresolved",
  "typography/contradictory-variation",
  "typography/invalid-value",
  "typography/invalid-font-face",
  "typography/missing-reference",
  "typography/reference-cycle",
  "typography/malformed-reference",
  "typography/unresolved-value",
]);

/** Rules that need conformance-mode policy; withheld in discovery mode. */
const CONFORMANCE_RULES = new Set([
  "typography/off-stack",
  "typography/token-bypass",
  "typography/off-scale",
  "typography/token-value-drift",
  "typography/undeclared-token",
  "typography/missing-font-weight",
  "typography/missing-font-style",
  "typography/font-face-unresolved",
]);

const PROPERTY_SET = new Set(TYPOGRAPHY_PROPERTIES);
/** Properties compared against a canonical token scale. */
const SCALE_PROPERTIES = new Set(["font-size", "font-weight", "line-height", "letter-spacing"]);

const AXIS_NOTE = "Axis tags and values are checked as declarations only; whether a font provides an axis is not verified.";

const text = (severity, fixability, impact) => ({ severity, fixability, impact, suggestedSkill: "design-typeset" });
const RULE_TEXT = {
  "typography/off-stack": text("warning", "judgment", "Text requests a first-choice typeface outside the approved project stacks."),
  "typography/token-bypass": text("warning", "deterministic", "A hard-coded copy of a typography token will not follow scale or token changes."),
  "typography/off-scale": text("warning", "judgment", "The value is outside the canonical typography scale for this property."),
  "typography/token-value-drift": text("warning", "deterministic", "Elements using this token no longer match the canonical typography scale."),
  "typography/undeclared-token": text(
    "warning",
    "judgment",
    "A typography token outside the canonical design creates a parallel scale that drifts independently.",
  ),
  "typography/missing-font-weight": text(
    "warning",
    "judgment",
    "No local @font-face declares this weight for the family, so browsers substitute the nearest weight or synthesize bold. Font downloads are not verified.",
  ),
  "typography/missing-font-style": text(
    "warning",
    "judgment",
    "No local @font-face declares this style for the family, so browsers synthesize a slant or use another style. Font downloads are not verified.",
  ),
  "typography/font-face-unresolved": text(
    "notice",
    "manual",
    "Face availability cannot be proven from local @font-face declarations, so no absence is claimed.",
  ),
  "typography/contradictory-variation": text("warning", "judgment", `Conflicting axis values make the result depend on override order. ${AXIS_NOTE}`),
  "typography/invalid-value": text("error", "manual", "Browsers drop a declaration whose typography value is invalid."),
  "typography/invalid-font-face": text(
    "error",
    "manual",
    "Browsers ignore an invalid @font-face descriptor, or the whole rule when font-family or src is missing.",
  ),
  "typography/missing-reference": text(
    "error",
    "judgment",
    "The declaration is invalid at computed-value time, so the property falls back to inherited or initial values.",
  ),
  "typography/reference-cycle": text(
    "error",
    "judgment",
    "Properties in a var() cycle are invalid at computed-value time, so dependent declarations fall back to inherited or initial values.",
  ),
  "typography/malformed-reference": text("error", "manual", "Browsers drop or invalidate a declaration with a malformed var() reference."),
  "typography/unresolved-value": text("notice", "manual", "The value cannot be determined statically, so conformance is not claimed either way."),
};
const makeFinding = findingFactory(DOMAIN, RULE_TEXT);

// ---- Model ------------------------------------------------------------------

/** Approved family keys from the contract (each entry may be a whole stack). */
function approvedFamilies(design) {
  const families = [];
  for (const entry of design?.typography?.families ?? []) {
    const parsed = parseFamilyList(entry);
    if (parsed.valid && parsed.families.length > 0) families.push(...parsed.families);
    else families.push({ name: entry.trim(), key: familyKey(entry), generic: false, quoted: false });
  }
  const keys = new Set(families.map((family) => `${family.generic ? "generic" : "family"}:${family.key}`));
  return { families, keys };
}

const buildModel = memoizeByContext(createModel);

function createModel(context) {
  const { target, design } = context ?? {};
  if (!target) throw new TypeError("analyzeTypography requires context.target");
  const schemes = [...(context.schemes ?? SCHEMES)];
  const conformance = design?.mode === "conformance";
  const typographyPatterns = design?.tokenPatterns?.typography ?? [];
  const colorPatterns = design?.tokenPatterns?.color ?? [];
  const themes = design?.themeSelectors ?? {};
  const sources = [...target.stylesheets, ...(target.styleAttributes ?? [])];
  const unavailable = target.capabilities?.unavailableStylesheets ?? [];

  const graph = collectRootTokens(sources, { schemes, themes, patterns: typographyPatterns, unavailable });
  const fontFaces = collectFontFaces(target.stylesheets, schemes, {
    unavailable,
    applicationShell: Boolean(target.capabilities?.applicationShell?.probable),
  });

  // Token authority, per scheme, from canonical typography sources only.
  const authority = canonicalTypographyAuthority(design, schemes);
  const { tokenSchemes, canonicalSchemes, canonicalNames, canonicalValues, scale } = authority;

  const colorOwned = (name) => colorPatterns.length > 0 && matchesTokenPattern(name, colorPatterns);
  const owned = (name) =>
    !colorOwned(name) && ((typographyPatterns.length > 0 && matchesTokenPattern(name, typographyPatterns)) || (conformance && canonicalNames.has(name)));
  const stacks = approvedFamilies(design);

  return {
    target,
    design,
    sources,
    schemes,
    conformance,
    typographyPatterns,
    graph,
    fontFaces,
    tokenSchemes,
    canonicalSchemes,
    canonicalNames,
    canonicalValues,
    canonicalProblems: authority.problems,
    canonicalUnresolved: authority.unresolved,
    scale,
    owned,
    stacks,
    stacksEnforced: conformance && stacks.families.length > 0,
    tokenRecords: new Map(graph.declarations.map((record) => [record.declaration, record])),
    requests: null,
  };
}

const authorityCache = new WeakMap();

/**
 * Canonical typography token authority of a design for the selected schemes;
 * a pure function of the design snapshot, shared by typography analysis and
 * domain status. Approved family stacks are separate policy (see
 * `typographyChecks`).
 *
 * - `tokenSchemes`: per selected scheme, `canonical`, `blocked`,
 *   `not-configured`, or `discovery`;
 * - `canonicalValues`: per canonical scheme, every canonical typography token
 *   with its resolution, kind, and normalized value (`null` when unresolved);
 * - `scale`: per canonical scheme, tokens with a known kind and value;
 * - `unresolved`: per canonical scheme, canonical typography tokens whose value
 *   is not statically known, including names declared only under element
 *   scopes. A scale verdict for a property is withheld while a token of that
 *   kind (or of unknown kind) is unresolved.
 * @param {import("./design-loader.mjs").DesignSnapshot | null | undefined} design
 * @param {("light" | "dark")[]} schemes
 */
export function canonicalTypographyAuthority(design, schemes) {
  const key = schemes.join(",");
  const cacheable = design !== null && typeof design === "object";
  const cached = cacheable ? authorityCache.get(design)?.get(key) : undefined;
  if (cached) return cached;
  const authority = createTypographyAuthority(design, schemes);
  if (cacheable) {
    if (!authorityCache.has(design)) authorityCache.set(design, new Map());
    authorityCache.get(design).set(key, authority);
  }
  return authority;
}

function createTypographyAuthority(design, schemes) {
  const typographyPatterns = design?.tokenPatterns?.typography ?? [];
  const colorPatterns = design?.tokenPatterns?.color ?? [];
  const themes = design?.themeSelectors ?? {};
  const tokenSchemes = {};
  let canonicalSchemes = [];
  let canonical = null;
  const problems = [];
  if (design?.mode === "conformance") {
    const { sheets, problems: sheetProblems } = canonicalSheets(design, "typography");
    problems.push(...sheetProblems);
    for (const scheme of schemes) {
      const status = design.themes.find((theme) => theme.name === scheme)?.authority.typography.status ?? "not-configured";
      tokenSchemes[scheme] = sheetProblems.length > 0 && status === "canonical" ? "blocked" : status;
    }
    canonicalSchemes = schemes.filter((scheme) => tokenSchemes[scheme] === "canonical");
    canonical = collectRootTokens(sheets, { schemes: canonicalSchemes, themes, patterns: typographyPatterns });
  } else {
    for (const scheme of schemes) tokenSchemes[scheme] = "discovery";
  }

  const colorOwned = (name) => colorPatterns.length > 0 && matchesTokenPattern(name, colorPatterns);
  const typographyName = (name) => (typographyPatterns.length === 0 || matchesTokenPattern(name, typographyPatterns)) && !colorOwned(name);
  const canonicalNames = new Set();
  const canonicalValues = new Map(canonicalSchemes.map((scheme) => [scheme, new Map()]));
  const scale = new Map(canonicalSchemes.map((scheme) => [scheme, []]));
  const unresolved = new Map(canonicalSchemes.map((scheme) => [scheme, []]));
  for (const scheme of canonicalSchemes) {
    for (const name of rootTokenNames(canonical, scheme)) {
      if (!typographyName(name)) continue;
      const resolution = resolveToken(canonical, name, scheme);
      // Without typography patterns, color-valued tokens belong to color analysis.
      if (typographyPatterns.length === 0 && resolution.status === "resolved" && parseCssColor(resolution.value, { scheme })) continue;
      const winner = rootWinner(canonical, name, scheme);
      const kind = tokenKind(name, resolution.value ?? winner?.value ?? null);
      // Without typography patterns a shared source is typed by kind: spacing, radius, shadow,
      // z-index, and color tokens (resolved or not) are not typography.
      if (typographyPatterns.length === 0 && kind === null) continue;
      const normalized = resolution.status === "resolved" ? normalizeTypographyValue(resolution.value, kind) : null;
      const entry = { name, resolution, winner, kind, normalized };
      canonicalValues.get(scheme).set(name, entry);
      canonicalNames.add(name);
      if (normalized !== null && kind) scale.get(scheme).push(entry);
      if (normalized === null) unresolved.get(scheme).push(entry);
    }
    // Names declared only under element scopes still belong to the canonical design; their root value is unknown.
    for (const { name, record } of scopedOnlyTokens(canonical, scheme)) {
      if (!typographyName(name)) continue;
      if (typographyPatterns.length === 0 && parseCssColor(record.value, { scheme })) continue;
      const kind = tokenKind(name, record.value);
      if (typographyPatterns.length === 0 && kind === null) continue;
      const entry = { name, resolution: resolveToken(canonical, name, scheme), winner: record, kind, normalized: null };
      canonicalValues.get(scheme).set(name, entry);
      canonicalNames.add(name);
      unresolved.get(scheme).push(entry);
    }
    scale.get(scheme).sort((a, b) => a.winner.sheetIndex - b.winner.sheetIndex || a.winner.order - b.winner.order);
  }
  return { tokenSchemes, canonicalSchemes, canonical, canonicalNames, canonicalValues, scale, unresolved, problems };
}

/** Face requests, computed once per model. */
function requestsOf(model) {
  model.requests ??= collectFaceRequests(model.sources, { schemes: model.schemes, graph: model.graph, inventory: model.fontFaces });
  return model.requests;
}

/**
 * Explicit status of each typography sub-check. Contract families are policy
 * on their own; token authority and font-face completeness are separate and
 * never implied by each other.
 */
export function typographyChecks(context) {
  const model = buildModel(context);
  const { conformance, schemes, tokenSchemes, fontFaces } = model;
  const statuses = schemes.map((scheme) => tokenSchemes[scheme]);
  let tokens = "not-configured";
  if (!conformance) tokens = "discovery";
  else if (statuses.length > 0 && statuses.every((status) => status === "canonical")) tokens = "canonical";
  else if (statuses.includes("canonical")) tokens = "partial";
  else if (statuses.includes("blocked")) tokens = "blocked";
  return {
    mode: model.design?.mode ?? "discovery",
    stacks: {
      status: !conformance ? "discovery" : model.stacksEnforced ? "enforced" : "not-configured",
      families: model.stacks.families.map((family) => family.name),
      source: model.design?.source ?? null,
    },
    tokens: { status: tokens, schemes: { ...tokenSchemes } },
    fontFaces: {
      findings: conformance,
      schemes: Object.fromEntries(
        schemes.map((scheme) => [
          scheme,
          { status: fontFaces.incomplete[scheme].length > 0 ? "incomplete" : "complete", reasons: [...fontFaces.incomplete[scheme]] },
        ]),
      ),
    },
  };
}

// ---- Outcomes ---------------------------------------------------------------

const actualOf = (record, value = record.value, resolved = null, extra = {}) => ({
  value,
  resolved,
  property: record.prop,
  source: record.source,
  ...extra,
});

function invalidOutcome(base, record, reason, evidence = "source") {
  return {
    ...base,
    rule: "typography/invalid-value",
    evidence,
    message: `${record.prop}: ${reason}`,
    impact: record.prop.toLowerCase() === "font-variation-settings" ? `Browsers drop the declaration. ${AXIS_NOTE}` : undefined,
    recommendation: `Correct the ${record.prop} syntax or reference a typography token.`,
  };
}

const expectedOf = (entry) => ({ value: entry.winner.value, resolved: entry.normalized, source: entry.winner.source });

/** Off-stack check for a statically known family list. */
function stackOutcome(model, record, base, value, evidence) {
  if (!model.stacksEnforced) return null;
  const parsed = parseFamilyList(value);
  const [first] = parsed.families;
  if (!parsed.valid || !first) return null;
  if (model.stacks.keys.has(`${first.generic ? "generic" : "family"}:${first.key}`)) return null;
  return {
    ...base,
    rule: "typography/off-stack",
    evidence,
    actual: actualOf(record, record.value, value, { family: first.name }),
    expected: {
      value: (model.design.typography.families ?? []).join("; "),
      resolved: null,
      source: { file: model.design.source ?? null, line: null, column: null },
      families: model.stacks.families.map((family) => family.name),
    },
    message: `font-family: first choice ${first.name} is not in an approved project stack`,
    recommendation: "Use an approved family or a family token, or add this family to the design contract.",
  };
}

/** Token bypass / off-scale verdicts for a statically known value in one scheme. */
function scaleOutcome(model, record, base, property, scheme, value = record.value, evidence = "source", chain = []) {
  if (!model.canonicalSchemes.includes(scheme) || isCssWide(value)) return null;
  if ((property === "line-height" || property === "letter-spacing") && value.trim().toLowerCase() === "normal") return null;
  const candidates = model.scale.get(scheme).filter((entry) => entry.kind === property);
  if (candidates.length === 0) return null;
  const normalized = normalizeTypographyValue(value, property);
  const match = candidates.find((entry) => entry.normalized === normalized);
  if (match) {
    // A reference to the canonical token, directly or through an alias, uses the
    // scale rather than bypassing it. Other aliases that merely copy its value do bypass it.
    if (chain.some((link) => link.name === match.name)) return null;
    return {
      ...base,
      rule: "typography/token-bypass",
      evidence,
      token: match.name,
      expected: expectedOf(match),
      actual: actualOf(record, record.value, normalized),
      message: `${record.prop}: ${evidence === "source" ? `literal ${record.value}` : `${record.value} resolves to ${value}`} duplicates ${match.name} instead of referencing it`,
      recommendation: `Replace ${record.value} with var(${match.name}).`,
    };
  }
  if (!SCALE_PROPERTIES.has(property)) return null;
  // An incomplete scale cannot show that no canonical token has this value.
  const open = model.canonicalUnresolved.get(scheme).filter((entry) => entry.kind === property || entry.kind === null);
  if (open.length > 0) {
    const names = open.map((entry) => entry.name);
    const shown = `${names.slice(0, 3).join(", ")}${names.length > 3 ? `, and ${names.length - 3} more,` : ""}`;
    return unresolvedOutcome(
      DOMAIN,
      { ...base, actual: actualOf(record, record.value, normalized) },
      null,
      `${value} matches no resolved canonical ${property} token, but canonical ${names.length === 1 ? "token" : "tokens"} ${shown} cannot be resolved`,
    );
  }
  return {
    ...base,
    rule: "typography/off-scale",
    evidence,
    actual: actualOf(record, record.value, normalized),
    message: `${record.prop}: ${evidence === "source" ? record.value : `${record.value} resolves to ${value}`} is not a value of the canonical ${property} scale`,
    recommendation: `Use the closest canonical ${property} token, or propose this value for the design contract.`,
  };
}

function variationOutcomes(record, base, block, value = record.value, evidence = "source") {
  const { axes } = parseVariationSettings(value);
  const outcomes = [];
  const seen = new Map();
  for (const axis of axes) {
    const previous = seen.get(axis.tag);
    if (previous && previous.value !== axis.value) {
      outcomes.push({
        ...base,
        rule: "typography/contradictory-variation",
        evidence,
        message: `font-variation-settings sets axis "${axis.tag}" twice (${previous.authored}, ${axis.authored}); only the last value applies`,
        recommendation: `Keep one "${axis.tag}" entry.`,
      });
    }
    seen.set(axis.tag, axis);
  }
  for (const [tag, property] of Object.entries(AXIS_PROPERTIES)) {
    const axis = seen.get(tag);
    if (!axis || axis.value === null) continue;
    const declaration = blockWinner(block, property);
    const value = registeredAxisValue(tag, declaration);
    if (value === null || value === axis.value) continue;
    outcomes.push({
      ...base,
      rule: "typography/contradictory-variation",
      evidence,
      message: `font-variation-settings sets "${tag}" ${axis.value} but ${property}: ${declaration.value} in the same rule asks for ${value}`,
      recommendation: `Express the ${tag} axis through ${property} only, or make both values agree.`,
    });
  }
  return outcomes;
}

// ---- Declarations -------------------------------------------------------------

function analyzeTypographyProperty(model, collector, position, record, declaration, applicability, block) {
  const property = record.prop.toLowerCase();
  const selector = declaration.selector;
  const base = { selector, actual: actualOf(record) };
  const refs = findVarReferences(record.value);
  if (refs.some((ref) => ref.malformed)) {
    collector.add(position, null, malformedOutcome(DOMAIN, base, record));
    return;
  }
  const schemes = applicableSchemes(applicability, model.schemes);

  if (refs.length === 0) {
    const validation = validateTypographyValue(property, record.value);
    if (validation.status === "invalid") {
      collector.add(position, null, invalidOutcome(base, record, validation.reason));
      return;
    }
    if (validation.status === "dynamic") {
      collector.add(position, null, unresolvedOutcome(DOMAIN, base, null, validation.reason));
      return;
    }
    if (property === "font-variation-settings") {
      variationOutcomes(record, base, block).forEach((outcome, index) => collector.add([...position.slice(0, 2), index], null, outcome));
      return;
    }
    if (!model.conformance || isCssWide(record.value)) return;
    for (const scheme of schemes) {
      if (property === "font-family") {
        const stack = stackOutcome(model, record, base, record.value, "source");
        if (stack) collector.add([...position.slice(0, 2), 0], scheme, stack);
      }
      const verdict = scaleOutcome(model, record, base, property, scheme);
      if (verdict) collector.add([...position.slice(0, 2), 1], scheme, verdict);
    }
    return;
  }

  for (const scheme of schemes) {
    const resolution = resolveValue(model.graph, record.value, scheme);
    if (resolution.status === "resolved") {
      const resolvedBase = { ...base, actual: actualOf(record, record.value, resolution.value) };
      const validation = validateTypographyValue(property, resolution.value);
      if (validation.status === "invalid") {
        collector.add(position, scheme, invalidOutcome(resolvedBase, record, validation.reason, "resolved"));
        continue;
      }
      if (validation.status === "dynamic") {
        collector.add(position, scheme, unresolvedOutcome(DOMAIN, resolvedBase, null, validation.reason));
        continue;
      }
      if (property === "font-variation-settings") {
        variationOutcomes(record, resolvedBase, block, resolution.value, "resolved").forEach((outcome, index) =>
          collector.add([...position.slice(0, 2), index], scheme, outcome),
        );
        continue;
      }
      if (!model.conformance || isCssWide(resolution.value)) continue;
      if (property === "font-family") {
        const stack = stackOutcome(model, record, resolvedBase, resolution.value, "resolved");
        if (stack) collector.add([...position.slice(0, 2), 0], scheme, stack);
      }
      const verdict = scaleOutcome(model, record, resolvedBase, property, scheme, resolution.value, "resolved", resolution.chain);
      if (verdict) collector.add([...position.slice(0, 2), 1], scheme, verdict);
      continue;
    }
    const reference = referenceOutcome(DOMAIN, resolution, record, base);
    if (reference) {
      collector.add(position, scheme, reference);
    } else if (resolution.status !== "unsupported") {
      // A broken dependency inside a token this analyzer does not own is reported here.
      const direct = refs.map((ref) => ref.name);
      if (!direct.some((name) => model.owned(name))) collector.add(position, scheme, unresolvedOutcome(DOMAIN, base, direct[0] ?? null, resolution.reason));
    } else if (property === "font-family" && model.stacksEnforced) {
      collector.add(position, scheme, unresolvedOutcome(DOMAIN, base, null, `${resolution.reason}; the approved-stack check is not claimed`));
    }
  }
}

function analyzeCustomProperty(model, collector, position, record, declaration, sheetApplicability) {
  const name = record.prop;
  if (!model.owned(name)) return;
  const { graph } = model;
  const tokenRecord = model.tokenRecords.get(declaration);
  const rootIn = (scheme) =>
    tokenRecord.scopes.some((scope) => scope.kind === "root" || (scope.kind === "theme" && scope.schemes.includes(scheme)));
  const scopedAnywhere = tokenRecord.scopes.some((scope) => scope.kind === "descendant" || scope.kind === "root-capable");
  const applicability = Object.fromEntries(
    Object.entries(sheetApplicability).map(([scheme, entry]) => [scheme, rootIn(scheme) || scopedAnywhere ? entry : { state: "no", reason: null }]),
  );
  const selector = declaration.selector;
  const base = { selector, actual: actualOf(record) };
  const refs = findVarReferences(record.value);
  if (refs.some((ref) => ref.malformed)) {
    collector.add(position, null, malformedOutcome(DOMAIN, base, record, name));
    return;
  }

  if (model.conformance && model.canonicalNames.has(name)) {
    for (const scheme of applicableSchemes(applicability, model.canonicalSchemes)) {
      const canonical = model.canonicalValues.get(scheme).get(name);
      let actual;
      if (rootIn(scheme)) {
        const winner = rootWinner(graph, name, scheme);
        if (winner && winner.declaration !== declaration) continue;
        actual = resolveToken(graph, name, scheme);
      } else if (refs.length > 0) {
        collector.add(position, scheme, unresolvedOutcome(DOMAIN, base, name, `element-scoped alias ${selector} depends on the cascade`));
        continue;
      } else {
        actual = { status: "resolved", value: record.value };
      }
      if (actual.status !== "resolved") {
        collector.add(position, scheme, referenceOutcome(DOMAIN, actual, record, base) ?? unresolvedOutcome(DOMAIN, base, name, actual.reason));
        continue;
      }
      if (!canonical || canonical.normalized === null) {
        const reason = canonical ? `the canonical value is unresolved (${canonical.resolution.reason})` : `the canonical design does not define it for ${scheme}`;
        collector.add(position, scheme, unresolvedOutcome(DOMAIN, base, name, reason));
        continue;
      }
      const normalized = normalizeTypographyValue(actual.value, canonical.kind);
      if (normalized === canonical.normalized) continue;
      collector.add(position, scheme, {
        rule: "typography/token-value-drift",
        evidence: refs.length > 0 ? "resolved" : "source",
        selector,
        token: name,
        expected: expectedOf(canonical),
        actual: actualOf(record, record.value, normalized),
        message: `${name} is ${actual.value} in the target but ${canonical.resolution.value} in the canonical design`,
        recommendation: `Restore the canonical value of ${name} or remove the override.`,
      });
    }
    return;
  }

  const undeclared =
    model.conformance && model.canonicalSchemes.length > 0 && model.typographyPatterns.length > 0 && matchesTokenPattern(name, model.typographyPatterns);
  if (undeclared) {
    // A verdict needs canonical authority in that scheme.
    const schemes = applicableSchemes(applicability, model.canonicalSchemes);
    if (schemes.length > 0) {
      collector.add(position, schemes.length === 1 ? schemes[0] : null, {
        ...base,
        rule: "typography/undeclared-token",
        evidence: "source",
        token: name,
        message: `${name} is a typography token that the canonical design does not declare`,
        recommendation: `Replace ${name} with a canonical token, or add it to the canonical design.`,
      });
    }
  }
  for (const scheme of applicableSchemes(applicability, model.schemes).filter(rootIn)) {
    const winner = rootWinner(graph, name, scheme);
    if (winner && winner.declaration !== declaration) continue;
    const reference = referenceOutcome(DOMAIN, resolveToken(graph, name, scheme), record, base);
    if (reference) collector.add(position, scheme, reference);
  }
}

// ---- Faces and canonical problems ---------------------------------------------

function faceOutcomes(model, collector) {
  for (const request of requestsOf(model)) {
    const { sheet, sheetIndex, anchor, scheme, check, family } = request;
    if (check.status === "present") continue;
    const declaration = check.status === "missing-style" ? request.styleDecl : check.status === "missing-weight" ? request.weightDecl : anchor;
    const record = { prop: declaration.prop, value: declaration.value, source: sourcePoint(declaration, sheet) };
    const position = [sheetIndex, declaration.order, 2];
    const outcome = { selector: declaration.selector, nodeId: declaration.nodeId ?? null };
    const actual = actualOf(record, record.value, String(declaration === request.styleDecl ? request.style : request.weight), { family });
    if (check.status === "unresolved") {
      collector.add(position, scheme, {
        ...outcome,
        rule: "typography/font-face-unresolved",
        evidence: "unresolved",
        actual,
        message: `Cannot prove whether ${family} has a local face for ${record.prop}: ${record.value}: ${check.reason}`,
        recommendation: "Supply the font stylesheet (--stylesheet) or declare local @font-face rules to verify available faces.",
      });
      continue;
    }
    const faces = check.faces.map((face) => ({ weight: face.authored.weight ?? "normal", style: face.authored.style ?? "normal", source: face.source }));
    const missingStyle = check.status === "missing-style";
    collector.add(position, scheme, {
      ...outcome,
      rule: missingStyle ? "typography/missing-font-style" : "typography/missing-font-weight",
      evidence: findVarReferences(declaration.value).length > 0 ? "resolved" : "source",
      actual,
      expected: {
        value: faces.map((face) => `${face.weight} ${face.style}`).join(", "),
        resolved: null,
        source: faces[0]?.source ?? null,
        faces,
      },
      message: missingStyle
        ? `${family} has no local @font-face with font-style ${request.style}`
        : `${family} has no local @font-face covering font-weight ${request.weight}${request.style ? ` (${request.style})` : ""}`,
      recommendation: missingStyle
        ? `Add an @font-face for ${family} in ${request.style}, or use a style the family provides.`
        : `Add an @font-face for ${family} at weight ${request.weight}, or use a declared weight.`,
    });
  }
}

function faceProblemOutcomes(model, collector) {
  for (const problem of model.fontFaces.problems) {
    const required = problem.descriptor === "src" || problem.descriptor === "font-family";
    collector.add([problem.sheetIndex, problem.order, 3], null, {
      rule: "typography/invalid-font-face",
      evidence: "source",
      selector: "@font-face",
      actual: { value: problem.value, resolved: null, property: problem.descriptor, source: problem.source },
      message: `@font-face ${problem.descriptor}: ${problem.reason}`,
      impact: problem.descriptor === "font-variation-settings" ? `Browsers ignore the descriptor. ${AXIS_NOTE}` : undefined,
      recommendation: required ? `Give the @font-face rule a valid ${problem.descriptor} descriptor.` : `Correct the ${problem.descriptor} descriptor syntax.`,
    });
  }
}

function canonicalUnresolved(model, collector) {
  for (const { source, diagnostic } of model.canonicalProblems) {
    collector.add([-1, 0, 0], null, {
      rule: "typography/unresolved-value",
      evidence: "unresolved",
      selector: null,
      actual: {
        value: diagnostic?.message ?? "unparseable",
        resolved: null,
        property: null,
        source: { file: source.path, line: diagnostic?.source?.start.line ?? null, column: diagnostic?.source?.start.column ?? null },
      },
      message: `Canonical typography source "${source.id}" could not be parsed; typography token verdicts are withheld`,
      recommendation: "Fix the canonical stylesheet syntax.",
    });
  }
  for (const scheme of model.canonicalSchemes) {
    for (const entry of model.canonicalValues.get(scheme).values()) {
      if (entry.normalized !== null) continue;
      const winner = entry.winner;
      collector.add([-1, winner?.sheetIndex ?? 0, winner?.order ?? 0], scheme, {
        rule: "typography/unresolved-value",
        evidence: "unresolved",
        selector: winner?.selector ?? null,
        token: entry.name,
        actual: { value: winner?.value ?? "", resolved: null, property: entry.name, source: winner?.source ?? { file: null, line: null, column: null } },
        message: `Canonical token ${entry.name} cannot be resolved for ${scheme}: ${entry.resolution.reason}`,
        recommendation: "Make the canonical token resolve to a static value; comparisons against it are skipped.",
      });
    }
  }
}

// ---- Public API -----------------------------------------------------------------

/**
 * Analyze typography declarations, `style` attributes, and `@font-face` rules.
 *
 * @param {{ target: import("./document-loader.mjs").TargetSnapshot,
 *   design?: import("./design-loader.mjs").DesignSnapshot,
 *   schemes?: ("light" | "dark")[] }} context
 * @returns {object[]} Findings in source order.
 */
export function analyzeTypography(context) {
  const model = buildModel(context);
  const collector = createCollector(model.schemes, makeFinding);
  if (model.conformance) canonicalUnresolved(model, collector);

  model.sources.forEach((sheet, sheetIndex) => {
    const blocks = new Map();
    for (const block of declarationBlocks(sheet)) for (const declaration of block) blocks.set(declaration, block);
    for (const declaration of sheet.declarations ?? []) {
      if (isDescriptor(declaration)) continue;
      collector.nodeId = declaration.nodeId ?? sheet.nodeId ?? null;
      const record = { prop: declaration.prop, value: declaration.value, source: sourcePoint(declaration, sheet) };
      const applicability = declarationApplicability(sheet, declaration, model.schemes);
      const position = [sheetIndex, declaration.order, 0];
      const property = declaration.prop.toLowerCase();
      if (declaration.custom) {
        analyzeCustomProperty(model, collector, position, record, declaration, applicability);
      } else if (property === "font" && !isCssWide(declaration.value)) {
        collector.add(
          position,
          null,
          unresolvedOutcome(
            DOMAIN,
            { selector: declaration.selector, actual: actualOf(record) },
            null,
            "the font shorthand is not decomposed, so its family, size, weight, style, and line-height are not checked",
          ),
        );
      } else if (PROPERTY_SET.has(property)) {
        analyzeTypographyProperty(model, collector, position, record, declaration, applicability, blocks.get(declaration) ?? [declaration]);
      }
    }
  });
  collector.nodeId = null;
  faceProblemOutcomes(model, collector);
  if (model.conformance) faceOutcomes(model, collector);

  const findings = collector.findings();
  return model.conformance ? findings : findings.filter((finding) => !CONFORMANCE_RULES.has(finding.rule));
}

/**
 * Inventory of typography declarations, families, tokens, local faces, and
 * face requests; available in every mode.
 */
export function inventoryTypography(context) {
  const model = buildModel(context);
  const { graph, schemes } = model;

  const declarations = [];
  const families = new Map();
  const usedNames = new Set();
  model.sources.forEach((sheet) => {
    for (const declaration of sheet.declarations ?? []) {
      const property = declaration.prop.toLowerCase();
      if (isDescriptor(declaration) || declaration.custom || !(PROPERTY_SET.has(property) || property === "font")) continue;
      declarations.push({
        selector: declaration.selector,
        nodeId: declaration.nodeId ?? null,
        property: declaration.prop,
        value: declaration.value,
        source: sourcePoint(declaration, sheet),
      });
      for (const scheme of schemes) {
        for (const link of resolveValue(graph, declaration.value, scheme).chain) usedNames.add(link.name);
      }
      if (property !== "font-family") continue;
      parseFamilyList(declaration.value).families.forEach((family, index) => {
        const id = `${family.generic}:${family.key}`;
        if (!families.has(id)) families.set(id, { name: family.name, key: family.key, generic: family.generic, firstChoice: false, count: 0 });
        const row = families.get(id);
        row.count += 1;
        if (index === 0) row.firstChoice = true;
      });
    }
  });

  const names = new Set(usedNames);
  for (const scheme of schemes) {
    for (const name of graph.roots.get(scheme)?.keys() ?? []) if (model.owned(name)) names.add(name);
  }
  const tokens = [];
  for (const name of [...names].sort()) {
    for (const scheme of [...schemes].sort()) {
      if (!graph.roots.get(scheme)?.has(name)) continue;
      const winner = rootWinner(graph, name, scheme);
      const resolution = resolveToken(graph, name, scheme);
      tokens.push({
        name,
        scheme,
        status: resolution.status,
        authored: winner?.value ?? null,
        value: resolution.value,
        kind: tokenKind(name, resolution.value ?? winner?.value ?? null),
        source: winner?.source ?? null,
      });
    }
  }

  const requests = [...requestsOf(model)]
    .sort((a, b) => a.sheetIndex - b.sheetIndex || a.anchor.order - b.anchor.order || a.scheme.localeCompare(b.scheme))
    .map((request) => ({
      selector: request.anchor.selector,
      nodeId: request.anchor.nodeId ?? null,
      family: request.family,
      weight: request.weight,
      style: request.style,
      scheme: request.scheme,
      status: request.check.status,
      reason: request.check.reason,
      source: request.source,
    }));

  const suggestedTokenPatterns = [
    ...new Set(
      [...new Set(tokens.map((row) => row.name))].map((name) => {
        const segment = /^--([A-Za-z0-9_]+)-/.exec(name);
        return segment ? `--${segment[1]}-*` : name;
      }),
    ),
  ].sort();

  return {
    mode: model.design?.mode ?? "discovery",
    schemes,
    checks: typographyChecks(context),
    declarations,
    families: [...families.values()].sort((a, b) => a.key.localeCompare(b.key) || Number(a.generic) - Number(b.generic)),
    tokens,
    fontFaces: model.fontFaces,
    requests,
    suggestedTokenPatterns,
  };
}
