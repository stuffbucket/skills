import {
  SyntaxFlag,
  color as parseColorNode,
  colorDataFitsRGB_Gamut,
  serializeP3,
  serializeRGB,
} from "@csstools/css-color-parser";
import { isFunctionNode, isSimpleBlockNode, isTokenNode, isWhiteSpaceOrCommentNode } from "@csstools/css-parser-algorithms";
import { isTokenComma, isTokenHash, isTokenIdent } from "@csstools/css-tokenizer";

import {
  applicableSchemes,
  canonicalSheets,
  createCollector,
  findingFactory,
  malformedOutcome,
  memoizeByContext,
  referenceOutcome as domainReferenceOutcome,
  unresolvedOutcome as domainUnresolvedOutcome,
} from "./domain-analysis.mjs";
import {
  collectRootTokens,
  declarationApplicability,
  findVarReferences,
  isDescriptor,
  matchesTokenPattern,
  parseValue,
  resolveToken,
  resolveValue,
  rootTokenNames,
  rootWinner,
  scopedOnlyTokens,
  sourcePoint,
} from "./token-resolver.mjs";

/**
 * Color conformance and discovery.
 *
 * Works on authored declarations and the bounded custom-property graph from
 * `token-resolver.mjs`, never on rendered pixels. Colors are parsed with the
 * CSSTools tokenizer, component-value parser, and color parser.
 *
 * In conformance mode (a design contract with canonical color authority) it
 * reports token-value drift, undeclared tokens, direct literal token bypass,
 * and off-design literals. In discovery mode it reports only malformed values,
 * broken references, unresolved values, and identity-token background use;
 * `inventoryColors` lists what was found.
 *
 * Rules:
 * - `colors/token-value-drift`   target redefinition differs from the canonical value
 * - `colors/undeclared-token`    target color token absent from the canonical graph
 * - `colors/token-bypass`        direct literal equal to a canonical token value
 * - `colors/off-design`          direct literal matching no canonical token value
 * - `colors/missing-reference`   var() of an undefined property without fallback
 * - `colors/reference-cycle`     var() of a property in a reference cycle without fallback
 * - `colors/malformed-reference` syntactically invalid var()
 * - `colors/invalid-color`       malformed color literal or color function
 * - `colors/unresolved-value`    value cannot be determined statically
 * - `colors/identity-background` configured identity token used in a background declaration
 */

export const COLOR_RULES = Object.freeze([
  "colors/token-value-drift",
  "colors/undeclared-token",
  "colors/token-bypass",
  "colors/off-design",
  "colors/missing-reference",
  "colors/reference-cycle",
  "colors/malformed-reference",
  "colors/invalid-color",
  "colors/unresolved-value",
  "colors/identity-background",
]);

/** Rules that are design verdicts and require canonical color authority. */
const VERDICT_RULES = new Set(["colors/token-value-drift", "colors/undeclared-token", "colors/token-bypass", "colors/off-design"]);

const COLOR_FUNCTIONS = new Set([
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "hwb",
  "lab",
  "lch",
  "oklab",
  "oklch",
  "color",
  "color-mix",
  "contrast-color",
]);
/** Keywords that are not design colors even though they parse as colors. */
const EXEMPT_KEYWORDS = new Set(["transparent"]);
const COLOR_SHORTHANDS = new Set([
  "background",
  "background-image",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-block",
  "border-block-start",
  "border-block-end",
  "border-inline",
  "border-inline-start",
  "border-inline-end",
  "border-image",
  "border-image-source",
  "outline",
  "fill",
  "stroke",
  "box-shadow",
  "text-shadow",
  "text-decoration",
  "text-emphasis",
  "column-rule",
  "scrollbar-color",
  "-webkit-text-stroke",
]);
const BACKGROUND_PROPERTIES = new Set(["background", "background-color", "background-image"]);
/** Color-list longhands whose whole value is not a single <color>. */
const MULTI_COLOR_PROPERTIES = new Set(["border-color", "border-block-color", "border-inline-color", "scrollbar-color"]);
const CSS_WIDE_KEYWORDS = new Set(["inherit", "initial", "revert", "revert-layer", "unset"]);

const isColorProperty = (prop) => {
  const name = prop.toLowerCase();
  return /(^|-)color$/.test(name) || COLOR_SHORTHANDS.has(name);
};

// ---- Parsing ----------------------------------------------------------------

function colorFromNode(node) {
  let data;
  try {
    data = parseColorNode(node);
  } catch {
    return null;
  }
  if (!data || data.syntaxFlags.has(SyntaxFlag.HasVariableAlpha) || typeof data.alpha !== "number") {
    return null;
  }
  // display-p3 without gamut mapping keeps wide-gamut colors distinct; it is the comparison key.
  const key = serializeP3(data, false).toString();
  const serialized = colorDataFitsRGB_Gamut(data) ? serializeRGB(data, false).toString() : key;
  return { key, serialized };
}

/**
 * Parse one CSS color value with CSSTools.
 * @param {string} value
 * @param {{ scheme?: "light" | "dark" }} [options] With a scheme, every
 *   `light-dark(a, b)` is replaced by its branch for that scheme first
 *   (assuming `color-scheme` follows the selected scheme).
 * @returns {{ key: string, serialized: string } | null} null when the value is
 *   not a single statically known color (keywords like `currentColor`, system
 *   colors, unresolved `var()`, `light-dark()` without a scheme, malformed
 *   input, or unsupported functions).
 */
export function parseCssColor(value, { scheme } = {}) {
  if (typeof value !== "string" || value.trim() === "") return null;
  let nodes;
  try {
    const text = scheme ? applyLightDark(value, scheme) : value;
    if (text === null) return null;
    nodes = parseValue(text.trim()).filter((node) => !isWhiteSpaceOrCommentNode(node));
  } catch {
    return null;
  }
  return nodes.length === 1 ? colorFromNode(nodes[0]) : null;
}

const isNamedFunction = (node, name) => isFunctionNode(node) && node.getName().toLowerCase() === name;

/** True when a whole value (per scheme, after `light-dark()`) is one statically known color. */
const isWholeColor = (value, schemes) => schemes.some((scheme) => parseCssColor(value, { scheme }) !== null);

const containsVar = (node) =>
  (isFunctionNode(node) || isSimpleBlockNode(node)) &&
  node.value.some((child) => isNamedFunction(child, "var") || containsVar(child));

/** The arguments of a function node split at top-level commas. */
function splitArguments(node) {
  const args = [[]];
  for (const child of node.value) {
    if (isTokenNode(child) && isTokenComma(child.value)) args.push([]);
    else args[args.length - 1].push(child);
  }
  return args;
}


/**
 * Rebuild a value, transforming selected nodes. `replace(node)` returns a
 * replacement string, `undefined` to keep (and recurse into) the node, or
 * `null` to abort the whole rebuild.
 */
function rebuild(nodes, replace) {
  let out = "";
  for (const node of nodes) {
    const replaced = replace(node);
    if (replaced === null) return null;
    if (replaced !== undefined) {
      out += replaced;
    } else if (isFunctionNode(node) || isSimpleBlockNode(node)) {
      const inner = rebuild(node.value, replace);
      if (inner === null) return null;
      const open = isFunctionNode(node) ? node.name[1] : node.startToken[1];
      out += `${open}${inner}${node.endToken?.[1] ?? ""}`;
    } else {
      out += node.toString();
    }
  }
  return out;
}

/**
 * Replace each `light-dark(light, dark)` with the branch for `scheme`.
 * @returns {string | null} null when a `light-dark()` does not have exactly two arguments.
 */
function applyLightDark(value, scheme) {
  const choose = (node) => {
    if (!isNamedFunction(node, "light-dark")) return undefined;
    const args = splitArguments(node);
    if (args.length !== 2) return null;
    const branch = rebuild(args[scheme === "dark" ? 1 : 0], choose);
    return branch === null ? null : branch.trim();
  };
  const result = rebuild(parseValue(String(value)), choose);
  return result === null ? null : result.trim();
}

/** Keywords whose color depends on the element or user agent, never on the design. */
const SYSTEM_COLORS = new Set(
  [
    "AccentColor", "AccentColorText", "ActiveText", "ButtonBorder", "ButtonFace", "ButtonText", "Canvas", "CanvasText",
    "Field", "FieldText", "GrayText", "Highlight", "HighlightText", "LinkText", "Mark", "MarkText", "SelectedItem",
    "SelectedItemText", "VisitedText", "ActiveBorder", "ActiveCaption", "AppWorkspace", "Background", "ButtonHighlight",
    "ButtonShadow", "CaptionText", "InactiveBorder", "InactiveCaption", "InactiveCaptionText", "InfoBackground",
    "InfoText", "Menu", "MenuText", "Scrollbar", "ThreeDDarkShadow", "ThreeDFace", "ThreeDHighlight",
    "ThreeDLightShadow", "ThreeDShadow", "Window", "WindowFrame", "WindowText",
  ].map((name) => name.toLowerCase()),
);
const isDynamicKeyword = (node) =>
  isTokenNode(node) && isTokenIdent(node.value) && (node.value[4].value.toLowerCase() === "currentcolor" || SYSTEM_COLORS.has(node.value[4].value.toLowerCase()));
const RUNTIME_FUNCTIONS = new Set(["env", "attr"]);

/**
 * True when a color function that failed to parse is valid syntax whose
 * inputs are only known at runtime: `currentColor`, system colors,
 * `light-dark()`, `env()`, or `attr()`. Each such input is replaced by a
 * static placeholder; if the result parses, only the inputs were dynamic.
 */
function isDynamicColorFunction(node) {
  let dynamic = false;
  const placeholder = (child) => {
    if (isDynamicKeyword(child)) {
      dynamic = true;
      return "black";
    }
    if (isFunctionNode(child) && RUNTIME_FUNCTIONS.has(child.getName().toLowerCase())) {
      dynamic = true;
      return "black";
    }
    if (isNamedFunction(child, "light-dark")) {
      const args = splitArguments(child);
      if (args.length !== 2) return null;
      dynamic = true;
      return rebuild(args[0], placeholder);
    }
    return undefined;
  };
  const probe = rebuild([node], placeholder);
  return dynamic && probe !== null && parseCssColor(probe) !== null;
}

/**
 * Direct color literals in a value, skipping `var()` references (and their
 * fallbacks) and color functions whose inputs come from `var()`.
 * `light-dark()` must already be applied for a scheme when literals are
 * compared; unapplied, both branches are scanned for syntax only.
 * @returns {{ literals: { authored: string, key: string, serialized: string }[],
 *   invalid: string[], dynamicColors: string[], dynamic: boolean }}
 *   `dynamic`: some color function takes `var()` input; `dynamicColors`: color
 *   functions that are valid but depend on runtime-only inputs.
 */
function scanLiterals(value) {
  const literals = [];
  const invalid = [];
  const dynamicColors = [];
  let dynamic = false;
  const visit = (nodes) => {
    for (const node of nodes) {
      if (isFunctionNode(node)) {
        const name = node.getName().toLowerCase();
        if (name === "var") continue;
        if (name === "light-dark" && splitArguments(node).length !== 2) {
          invalid.push(node.toString().trim());
          continue;
        }
        if (COLOR_FUNCTIONS.has(name)) {
          if (containsVar(node)) {
            dynamic = true;
            continue;
          }
          const parsed = colorFromNode(node);
          if (parsed) literals.push({ authored: node.toString().trim(), ...parsed });
          else if (isDynamicColorFunction(node)) dynamicColors.push(node.toString().trim());
          else invalid.push(node.toString().trim());
          continue;
        }
        visit(node.value);
      } else if (isSimpleBlockNode(node)) {
        visit(node.value);
      } else if (isTokenNode(node) && (isTokenHash(node.value) || isTokenIdent(node.value))) {
        if (isDynamicKeyword(node)) continue;
        const parsed = colorFromNode(node);
        const text = node.toString();
        if (parsed && !EXEMPT_KEYWORDS.has(text.toLowerCase())) literals.push({ authored: text, ...parsed });
        else if (!parsed && isTokenHash(node.value)) invalid.push(text);
      }
    }
  };
  try {
    visit(parseValue(value));
  } catch {
    return { literals: [], invalid: [], dynamicColors: [], dynamic: true };
  }
  return { literals, invalid, dynamicColors, dynamic };
}

/** Whether this longhand requires one whole <color>, rather than a list, paint, image, or shorthand. */
function isSingleColorProperty(prop) {
  const name = prop.toLowerCase();
  return (name === "color" || name.endsWith("-color")) && !MULTI_COLOR_PROPERTIES.has(name);
}

/** Runtime-dependent and property-specific keywords valid where one whole color is required. */
function isValidDynamicWholeColor(prop, value) {
  let nodes;
  try {
    nodes = parseValue(value).filter((node) => !isWhiteSpaceOrCommentNode(node));
  } catch {
    return false;
  }
  if (nodes.length !== 1) return false;
  const [node] = nodes;
  if (isDynamicKeyword(node)) return true;
  if (isTokenNode(node) && isTokenIdent(node.value)) {
    const keyword = node.value[4].value.toLowerCase();
    if (CSS_WIDE_KEYWORDS.has(keyword)) return true;
    if (keyword === "auto" && ["accent-color", "caret-color"].includes(prop.toLowerCase())) return true;
    if (keyword === "invert" && prop.toLowerCase() === "outline-color") return true;
  }
  if (isFunctionNode(node) && RUNTIME_FUNCTIONS.has(node.getName().toLowerCase())) return true;
  return isDynamicColorFunction(node);
}

/** True when a statically resolved whole-value color longhand is invalid. */
function isInvalidWholeColor(prop, value, scheme) {
  if (!isSingleColorProperty(prop)) return false;
  const branch = applyLightDark(value, scheme);
  if (branch === null) return true;
  return parseCssColor(branch, { scheme }) === null && !isValidDynamicWholeColor(prop, branch);
}

// ---- Model ------------------------------------------------------------------

function normalizeIdentityToken(name) {
  if (typeof name !== "string" || name.trim() === "") return null;
  const trimmed = name.trim();
  return trimmed.startsWith("--") ? trimmed : `--${trimmed}`;
}

/** The color model for a context; cached so analysis and inventory share one resolution pass. */
const buildModel = memoizeByContext(createModel);

function createModel(context) {
  const { target, design } = context ?? {};
  if (!target) throw new TypeError("analyzeColors requires context.target");
  const schemes = [...(context.schemes ?? ["light", "dark"])];
  const conformance = design?.mode === "conformance";
  const colorPatterns = design?.tokenPatterns?.color ?? [];
  const typographyPatterns = design?.tokenPatterns?.typography ?? [];
  // Theme selectors are design policy: they come only from the contract snapshot.
  const themes = design?.themeSelectors ?? {};
  // Stylesheets in cascade order, then `style` attributes (each scoped to its own element).
  const sources = [...target.stylesheets, ...(target.styleAttributes ?? [])];

  const graph = collectRootTokens(sources, {
    schemes,
    themes,
    patterns: colorPatterns,
    unavailable: target.capabilities?.unavailableStylesheets ?? [],
  });

  const authority = canonicalColorAuthority(design, schemes);

  const resolvesToColor = (name) =>
    schemes.some((scheme) => {
      const result = resolveToken(graph, name, scheme);
      return result.status === "resolved" && parseCssColor(result.value, { scheme }) !== null;
    });
  const isColorToken = (name, value) => {
    if (colorPatterns.length > 0) return matchesTokenPattern(name, colorPatterns);
    if (matchesTokenPattern(name, typographyPatterns)) return false;
    return schemes.some((scheme) => parseCssColor(value, { scheme }) !== null) || resolvesToColor(name);
  };

  return {
    target,
    design,
    sources,
    schemes,
    conformance,
    canonicalSchemes: authority.canonicalSchemes,
    canonical: authority.canonical,
    canonicalNames: authority.canonicalNames,
    canonicalValues: authority.canonicalValues,
    canonicalProblems: authority.problems,
    canonicalUnresolved: authority.unresolved,
    palette: authority.palette,
    graph,
    tokenRecords: new Map(graph.declarations.map((record) => [record.declaration, record])),
    isColorToken,
    identityToken: normalizeIdentityToken(context.identityToken),
  };
}

const authorityCache = new WeakMap();

/**
 * Canonical color authority of a design for the selected schemes; a pure
 * function of the design snapshot, shared by color analysis and domain status.
 *
 * - `canonicalSchemes`: selected schemes with canonical color authority (none
 *   when a canonical source is unparseable);
 * - `canonicalValues`: per scheme, every canonical color token by name, with
 *   its resolution and parsed color (`parsed: null` when unresolved);
 * - `palette`: per scheme, the canonical tokens with a statically known color;
 * - `unresolved`: per scheme, canonical color tokens whose value is not
 *   statically known, including names declared only under element scopes or
 *   under selectors that may match the root (such as `[data-theme]` without a
 *   configured theme selector). While any is unresolved in a scheme, or the
 *   palette is empty, the palette is incomplete there, so a literal matching
 *   no palette entry is unresolved rather than off-design.
 * @param {import("./design-loader.mjs").DesignSnapshot | null | undefined} design
 * @param {("light" | "dark")[]} schemes
 */
export function canonicalColorAuthority(design, schemes) {
  const key = schemes.join(",");
  const cacheable = design !== null && typeof design === "object";
  const cached = cacheable ? authorityCache.get(design)?.get(key) : undefined;
  if (cached) return cached;
  const authority = createColorAuthority(design, schemes);
  if (cacheable) {
    if (!authorityCache.has(design)) authorityCache.set(design, new Map());
    authorityCache.get(design).set(key, authority);
  }
  return authority;
}

function createColorAuthority(design, schemes) {
  const colorPatterns = design?.tokenPatterns?.color ?? [];
  const themes = design?.themeSelectors ?? {};
  let canonicalSchemes = [];
  let canonical = null;
  const canonicalNames = new Set();
  const problems = [];
  if (design?.mode === "conformance") {
    canonicalSchemes = schemes.filter(
      (scheme) => design.themes.find((theme) => theme.name === scheme)?.authority.color.status === "canonical",
    );
    const { sheets, problems: sheetProblems } = canonicalSheets(design, "color");
    problems.push(...sheetProblems);
    if (sheetProblems.length > 0) canonicalSchemes = [];
    canonical = collectRootTokens(sheets, { schemes: canonicalSchemes, themes, patterns: colorPatterns });
  }

  // Canonical palette per scheme: color tokens with statically known values.
  const palette = new Map(canonicalSchemes.map((scheme) => [scheme, []]));
  const canonicalValues = new Map(canonicalSchemes.map((scheme) => [scheme, new Map()]));
  const unresolved = new Map(canonicalSchemes.map((scheme) => [scheme, []]));
  const isColorName = (name) => colorPatterns.length === 0 || matchesTokenPattern(name, colorPatterns);
  for (const scheme of canonicalSchemes) {
    for (const name of rootTokenNames(canonical, scheme)) {
      if (!isColorName(name)) continue;
      const resolution = resolveToken(canonical, name, scheme);
      const parsed = resolution.status === "resolved" ? parseCssColor(resolution.value, { scheme }) : null;
      const winner = rootWinner(canonical, name, scheme);
      const entry = { name, resolution, parsed, winner };
      if (colorPatterns.length === 0 && !parsed && resolution.status === "resolved") continue;
      canonicalValues.get(scheme).set(name, entry);
      canonicalNames.add(name);
      if (parsed) palette.get(scheme).push(entry);
      else unresolved.get(scheme).push(entry);
    }
    // Names declared only under element scopes still belong to the canonical design;
    // their root value is unknown. Without color patterns, only whole colors are color tokens.
    for (const { name, record } of scopedOnlyTokens(canonical, scheme)) {
      if (!isColorName(name)) continue;
      if (colorPatterns.length === 0 && parseCssColor(record.value, { scheme }) === null) continue;
      const entry = { name, resolution: resolveToken(canonical, name, scheme), parsed: null, winner: record };
      canonicalValues.get(scheme).set(name, entry);
      canonicalNames.add(name);
      unresolved.get(scheme).push(entry);
    }
    palette.get(scheme).sort((a, b) => a.winner.sheetIndex - b.winner.sheetIndex || a.winner.order - b.winner.order);
  }
  return { canonicalSchemes, canonical, canonicalNames, canonicalValues, palette, unresolved, problems };
}

// ---- Findings ---------------------------------------------------------------

const RULE_TEXT = {
  "colors/token-value-drift": {
    severity: "warning",
    fixability: "deterministic",
    suggestedSkill: "design-normalize",
    impact: "Elements using this token no longer match the canonical color treatment.",
  },
  "colors/undeclared-token": {
    severity: "warning",
    fixability: "judgment",
    suggestedSkill: "design-normalize",
    impact: "A color token outside the canonical design creates a parallel palette that drifts independently.",
  },
  "colors/token-bypass": {
    severity: "warning",
    fixability: "deterministic",
    suggestedSkill: "design-normalize",
    impact: "A hard-coded copy of a token value will not follow token or theme changes.",
  },
  "colors/off-design": {
    severity: "warning",
    fixability: "judgment",
    suggestedSkill: "design-normalize",
    impact: "The color is outside the canonical palette for this scheme.",
  },
  "colors/missing-reference": {
    severity: "error",
    fixability: "judgment",
    suggestedSkill: "design-normalize",
    impact: "The declaration is invalid at computed-value time, so the property falls back to inherited or initial values.",
  },
  "colors/reference-cycle": {
    severity: "error",
    fixability: "judgment",
    suggestedSkill: "design-normalize",
    impact: "Properties in a var() cycle are invalid at computed-value time, so dependent declarations fall back to inherited or initial values.",
  },
  "colors/malformed-reference": {
    severity: "error",
    fixability: "manual",
    suggestedSkill: "design-normalize",
    impact: "Browsers drop or invalidate a declaration with a malformed var() reference.",
  },
  "colors/invalid-color": {
    severity: "error",
    fixability: "manual",
    suggestedSkill: "design-normalize",
    impact: "Browsers drop a declaration whose color cannot be parsed.",
  },
  "colors/unresolved-value": {
    severity: "notice",
    fixability: "manual",
    suggestedSkill: "design-normalize",
    impact: "The color cannot be determined statically, so conformance is not claimed either way.",
  },
  "colors/identity-background": {
    severity: "notice",
    fixability: "judgment",
    suggestedSkill: "design-colorize",
    impact: "Reports declaration context only; no viewport coverage, area, or visibility is claimed.",
  },
};

const makeFinding = findingFactory("colors", RULE_TEXT);

const actualOf = (record, value, resolved = null) => ({
  value,
  resolved,
  property: record.prop,
  source: record.source,
});

function expectedOf(entry) {
  return {
    value: entry.winner.value,
    resolved: entry.parsed?.serialized ?? null,
    source: entry.winner.source,
  };
}

const pointOf = sourcePoint;

/** Outcome for a resolution that failed with a direct missing reference or cycle. */
const referenceOutcome = (resolution, record, base) => domainReferenceOutcome("colors", resolution, record, base);
const unresolvedOutcome = (base, token, reason) => domainUnresolvedOutcome("colors", base, token, reason);

/** Why canonical color authority is incomplete in `scheme`. */
function incompleteAuthority(model, scheme) {
  const names = model.canonicalUnresolved.get(scheme).map((entry) => entry.name);
  if (names.length === 0) return "the canonical design declares no color token for this scheme";
  const shown = names.slice(0, 3).join(", ");
  return `canonical color ${names.length === 1 ? "token" : "tokens"} ${shown}${names.length > 3 ? `, and ${names.length - 3} more,` : ""} cannot be resolved`;
}

function literalOutcomes(model, collector, position, record, sheetApplicability, selector, { reportInvalid = true } = {}) {
  const { invalid } = scanLiterals(record.value);
  if (invalid.length > 0) {
    // Browsers drop the whole declaration: report the syntax, never a palette verdict.
    (reportInvalid ? invalid : []).forEach((authored, index) => {
      collector.add([...position.slice(0, 2), 100 + index], null, {
        rule: "colors/invalid-color",
        evidence: "source",
        selector,
        actual: actualOf(record, authored),
        message: `${record.prop}: "${authored}" is not a valid color`,
        recommendation: "Correct the color syntax or reference a design token.",
      });
    });
    return;
  }
  const refs = findVarReferences(record.value);
  for (const scheme of applicableSchemes(sheetApplicability, model.schemes)) {
    if (reportInvalid && refs.length === 0 && isInvalidWholeColor(record.prop, record.value, scheme)) {
      collector.add([...position.slice(0, 2), 250], scheme, {
        rule: "colors/invalid-color",
        evidence: "source",
        selector,
        actual: actualOf(record, record.value),
        message: `${record.prop}: "${record.value}" is not a valid color`,
        recommendation: "Correct the color syntax or reference a design token.",
      });
      continue;
    }
    // light-dark() contributes only its branch for this scheme.
    const branch = applyLightDark(record.value, scheme);
    if (branch === null) continue;
    const { literals, dynamicColors } = scanLiterals(branch);
    if (reportInvalid) {
      dynamicColors.forEach((authored, index) => {
        collector.add(
          [...position.slice(0, 2), 200 + index],
          scheme,
          unresolvedOutcome({ selector, actual: actualOf(record, authored) }, null, `${authored} depends on currentColor, system colors, or other runtime inputs`),
        );
      });
    }
    if (!model.conformance || !model.canonicalSchemes.includes(scheme)) continue;
    literals.forEach((literal, index) => {
      const at = [...position.slice(0, 2), index];
      const match = model.palette.get(scheme).find((entry) => entry.parsed.key === literal.key);
      const actual = actualOf(record, literal.authored, literal.serialized);
      if (match) {
        collector.add(at, scheme, {
          rule: "colors/token-bypass",
          evidence: "source",
          selector,
          token: match.name,
          expected: expectedOf(match),
          actual,
          message: `${record.prop}: literal ${literal.authored} duplicates ${match.name} instead of referencing it`,
          recommendation: `Replace ${literal.authored} with var(${match.name}).`,
        });
      } else if (model.canonicalUnresolved.get(scheme).length > 0 || model.palette.get(scheme).length === 0) {
        // An incomplete palette cannot show that no canonical token has this value.
        collector.add(
          at,
          scheme,
          unresolvedOutcome({ selector, actual }, null, `${literal.authored} matches no resolved canonical color, but ${incompleteAuthority(model, scheme)}`),
        );
      } else {
        collector.add(at, scheme, {
          rule: "colors/off-design",
          evidence: "source",
          selector,
          actual,
          message: `${record.prop}: ${literal.authored} is not a canonical color value`,
          recommendation: "Use the closest canonical color token, or propose this color for the design contract.",
        });
      }
    });
  }
}

/** Remove occurrences already present in the authored value, preserving duplicates introduced by var() substitution. */
function introducedValues(resolved, authored, key) {
  const counts = new Map();
  for (const item of authored) {
    const id = key(item);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return resolved.filter((item) => {
    const id = key(item);
    const count = counts.get(id) ?? 0;
    if (count === 0) return true;
    counts.set(id, count - 1);
    return false;
  });
}

/**
 * What the authored-value pass can report for one scheme. `scanLiterals` skips
 * whole var() functions, including their fallbacks, because a fallback is used
 * only when substitution fails. Those hidden fallback colors therefore remain
 * introduced when the resolved value is compared with this scan.
 */
function sourceReportedColors(value, scheme) {
  const branch = applyLightDark(value, scheme);
  return branch === null ? { literals: [], invalid: [], dynamicColors: [] } : scanLiterals(branch);
}

/** Validate and compare only colors introduced by resolved var() references. */
function resolvedColorOutcomes(model, collector, position, record, selector, scheme, resolution) {
  const resolvedValue = resolution.value;
  const sourceReported = sourceReportedColors(record.value, scheme);
  const resolved = scanLiterals(resolvedValue);
  const invalid = introducedValues(resolved.invalid, sourceReported.invalid, (value) => value);
  if (invalid.length === 0 && isInvalidWholeColor(record.prop, resolvedValue, scheme)) invalid.push(resolvedValue);
  const dynamicColors = introducedValues(resolved.dynamicColors, sourceReported.dynamicColors, (value) => value);
  const literals = introducedValues(resolved.literals, sourceReported.literals, (literal) => literal.key);
  const actual = actualOf(record, record.value, resolvedValue);

  if (invalid.length > 0) {
    invalid.forEach((value, index) => {
      collector.add([...position.slice(0, 2), 300 + index], scheme, {
        rule: "colors/invalid-color",
        evidence: "resolved",
        selector,
        actual,
        message: `${record.prop}: ${record.value} resolves to invalid color "${value}"`,
        recommendation: "Correct the referenced color syntax or reference a design token.",
      });
    });
    return;
  }
  dynamicColors.forEach((value, index) => {
    collector.add(
      [...position.slice(0, 2), 400 + index],
      scheme,
      unresolvedOutcome({ selector, actual }, null, `${record.value} resolves to ${value}, which depends on currentColor, system colors, or other runtime inputs`),
    );
  });
  if (!model.conformance || !model.canonicalSchemes.includes(scheme)) return;
  // Expressions composed exclusively from canonical token references use the
  // palette; their computed mix need not itself equal a palette swatch.
  if (resolution.chain.length > 0 && resolution.chain.every((link) => model.canonicalNames.has(link.name))) return;

  literals.forEach((literal, index) => {
    const at = [...position.slice(0, 2), 500 + index];
    const match = model.palette.get(scheme).find((entry) => entry.parsed.key === literal.key);
    const literalActual = actualOf(record, record.value, literal.serialized);
    if (match && resolution.chain.some((link) => link.name === match.name)) return;
    if (match) {
      collector.add(at, scheme, {
        rule: "colors/token-bypass",
        evidence: "resolved",
        selector,
        token: match.name,
        expected: expectedOf(match),
        actual: literalActual,
        message: `${record.prop}: ${record.value} resolves to ${literal.authored}, duplicating ${match.name} instead of referencing it`,
        recommendation: `Replace the referenced value with var(${match.name}).`,
      });
    } else if (model.canonicalUnresolved.get(scheme).length > 0 || model.palette.get(scheme).length === 0) {
      collector.add(
        at,
        scheme,
        unresolvedOutcome(
          { selector, actual: literalActual },
          null,
          `${literal.authored} matches no resolved canonical color, but ${incompleteAuthority(model, scheme)}`,
        ),
      );
    } else {
      collector.add(at, scheme, {
        rule: "colors/off-design",
        evidence: "resolved",
        selector,
        actual: literalActual,
        message: `${record.prop}: ${record.value} resolves to ${literal.authored}, which is not a canonical color value`,
        recommendation: "Use the closest canonical color token, or propose this color for the design contract.",
      });
    }
  });
}

function analyzeCustomProperty(model, collector, position, record, declaration, sheetApplicability) {
  const { graph } = model;
  const name = record.prop;
  const tokenRecord = model.tokenRecords.get(declaration);
  // A declaration is evaluated only in schemes where one of its scopes is in effect:
  // :root everywhere, a theme selector only in its schemes, element scopes everywhere.
  const rootIn = (scheme) =>
    tokenRecord.scopes.some((scope) => scope.kind === "root" || (scope.kind === "theme" && scope.schemes.includes(scheme)));
  const scopedAnywhere = tokenRecord.scopes.some((scope) => scope.kind === "descendant" || scope.kind === "root-capable");
  const applicability = Object.fromEntries(
    Object.entries(sheetApplicability).map(([scheme, entry]) => [
      scheme,
      rootIn(scheme) || scopedAnywhere ? entry : { state: "no", reason: null },
    ]),
  );
  const selector = declaration.selector;
  const canonicalName = model.conformance && model.canonicalNames.has(name);
  const colorToken = canonicalName || model.isColorToken(name, record.value);
  const base = { selector, actual: actualOf(record, record.value) };
  const refs = findVarReferences(record.value);

  if (!colorToken) {
    // A non-color custom property is scanned only when its whole value is a color; arbitrary
    // values such as `Coral, serif` (a font stack) are never tokenized for named colors.
    if (isWholeColor(record.value, model.schemes)) {
      literalOutcomes(model, collector, position, record, applicability, selector, { reportInvalid: false });
    }
    return;
  }
  if (refs.some((ref) => ref.malformed)) {
    collector.add(position, null, malformedOutcome("colors", base, record, name));
    return;
  }

  if (canonicalName) {
    for (const scheme of applicableSchemes(applicability, model.canonicalSchemes)) {
      const canonical = model.canonicalValues.get(scheme).get(name);
      let actualResolution;
      if (rootIn(scheme)) {
        const winner = rootWinner(graph, name, scheme);
        if (winner && winner.declaration !== declaration) continue;
        actualResolution = resolveToken(graph, name, scheme);
      } else if (refs.length > 0) {
        collector.add(position, scheme, unresolvedOutcome(base, name, `element-scoped alias ${selector} depends on the cascade`));
        continue;
      } else {
        actualResolution = { status: "resolved", value: record.value };
      }
      if (actualResolution.status !== "resolved") {
        const reference = referenceOutcome(actualResolution, record, base);
        collector.add(position, scheme, reference ?? unresolvedOutcome(base, name, actualResolution.reason));
        continue;
      }
      const actualColor = parseCssColor(actualResolution.value, { scheme });
      if (!actualColor) {
        const { invalid } = refs.length === 0 ? scanLiterals(record.value) : { invalid: [] };
        if (invalid.length > 0) {
          literalOutcomes(model, collector, position, record, applicability, selector);
        } else {
          collector.add(position, scheme, unresolvedOutcome(base, name, `"${actualResolution.value}" is not a statically known color`));
        }
        continue;
      }
      if (!canonical?.parsed) {
        const reason = canonical ? `the canonical value is unresolved (${canonical.resolution.reason})` : `the canonical design does not define it for ${scheme}`;
        collector.add(position, scheme, unresolvedOutcome(base, name, reason));
        continue;
      }
      if (actualColor.key === canonical.parsed.key) continue;
      collector.add(position, scheme, {
        rule: "colors/token-value-drift",
        evidence: refs.length > 0 ? "resolved" : "source",
        selector,
        token: name,
        expected: expectedOf(canonical),
        actual: actualOf(record, record.value, actualColor.serialized),
        message: `${name} is ${actualColor.serialized} in the target but ${canonical.parsed.serialized} in the canonical design`,
        recommendation: `Restore the canonical value of ${name} or remove the override.`,
      });
    }
    return;
  }

  if (model.conformance && model.canonicalSchemes.length > 0) {
    // A verdict needs canonical authority in that scheme.
    const schemes = applicableSchemes(applicability, model.canonicalSchemes);
    if (schemes.length > 0) {
      collector.add(position, schemes.length === 1 ? schemes[0] : null, {
        ...base,
        rule: "colors/undeclared-token",
        evidence: "source",
        token: name,
        message: `${name} is a color token that the canonical design does not declare`,
        recommendation: `Replace ${name} with a canonical token, or add it to the canonical design.`,
      });
    }
  }
  for (const scheme of applicableSchemes(applicability, model.schemes).filter(rootIn)) {
    const winner = rootWinner(graph, name, scheme);
    if (winner && winner.declaration !== declaration) continue;
    const reference = referenceOutcome(resolveToken(graph, name, scheme), record, base);
    if (reference) collector.add(position, scheme, reference);
  }
}

function analyzeColorProperty(model, collector, position, record, declaration, applicability) {
  const { graph, identityToken } = model;
  const selector = declaration.selector;
  const base = { selector, actual: actualOf(record, record.value) };
  const refs = findVarReferences(record.value);
  if (refs.some((ref) => ref.malformed)) {
    collector.add(position, null, malformedOutcome("colors", base, record));
    return;
  }

  literalOutcomes(model, collector, position, record, applicability, selector);
  if (refs.length === 0) return;

  const { dynamic } = scanLiterals(record.value);
  const background = identityToken && BACKGROUND_PROPERTIES.has(record.prop.toLowerCase());
  const direct = background && refs.some((ref) => ref.name === identityToken);
  for (const scheme of applicableSchemes(applicability, model.schemes)) {
    const resolution = resolveValue(graph, record.value, scheme);
    const reference = referenceOutcome(resolution, record, base);
    if (reference) {
      collector.add(position, scheme, reference);
    } else if (resolution.status === "resolved") {
      resolvedColorOutcomes(model, collector, position, record, selector, scheme, resolution);
    } else if (resolution.status === "unsupported" && (dynamic || (background && !direct))) {
      collector.add(position, scheme, unresolvedOutcome(base, null, resolution.reason));
    }
    if (!background) continue;
    const viaChain = resolution.status === "resolved" && resolution.chain.some((link) => link.name === identityToken);
    if (direct || viaChain) {
      collector.add(position, scheme, {
        rule: "colors/identity-background",
        evidence: direct ? "source" : "resolved",
        selector,
        token: identityToken,
        actual: base.actual,
        message: `${record.prop} declaration uses the identity token ${identityToken}${direct ? "" : " through a token alias"}`,
        recommendation: "Confirm this background use of the identity color is intentional; review rendered coverage separately.",
      });
    }
  }
}

function canonicalUnresolved(model, collector) {
  for (const { source, diagnostic } of model.canonicalProblems) {
    collector.add([-1, 0, 0], null, {
      rule: "colors/unresolved-value",
      evidence: "unresolved",
      selector: null,
      actual: {
        value: diagnostic?.message ?? "unparseable",
        resolved: null,
        property: null,
        source: { file: source.path, line: diagnostic?.source?.start.line ?? null, column: diagnostic?.source?.start.column ?? null },
      },
      message: `Canonical color source "${source.id}" could not be parsed; color verdicts are withheld`,
      recommendation: "Fix the canonical stylesheet syntax.",
    });
  }
  for (const scheme of model.canonicalSchemes) {
    for (const entry of model.canonicalValues.get(scheme).values()) {
      if (entry.parsed) continue;
      const winner = entry.winner;
      const record = { prop: entry.name, source: winner?.source ?? null };
      collector.add([-1, winner?.sheetIndex ?? 0, winner?.order ?? 0], scheme, {
        rule: "colors/unresolved-value",
        evidence: "unresolved",
        selector: winner?.selector ?? null,
        token: entry.name,
        actual: { value: winner?.value ?? "", resolved: null, property: entry.name, source: winner?.source ?? record.source },
        message: `Canonical token ${entry.name} cannot be resolved for ${scheme}: ${entry.resolution.reason ?? "not a color"}`,
        recommendation: "Make the canonical token resolve to a static color; comparisons against it are skipped.",
      });
    }
  }
}

/**
 * Analyze color declarations.
 *
 * @param {{ target: import("./document-loader.mjs").TargetSnapshot,
 *   design?: import("./design-loader.mjs").DesignSnapshot,
 *   schemes?: ("light" | "dark")[], identityToken?: string | null }} context
 *   Theme selectors come from `design.themeSelectors`; `style` attributes from
 *   `target.styleAttributes` are analyzed after stylesheets and carry `nodeId`.
 * @returns {object[]} Findings in source order.
 */
export function analyzeColors(context) {
  const model = buildModel(context);
  const collector = createCollector(model.schemes, makeFinding);
  canonicalUnresolved(model, collector);

  model.sources.forEach((sheet, sheetIndex) => {
    collector.nodeId = sheet.nodeId ?? null;
    for (const declaration of sheet.declarations ?? []) {
      if (isDescriptor(declaration)) continue;
      const record = { prop: declaration.prop, value: declaration.value, source: pointOf(declaration, sheet) };
      const applicability = declarationApplicability(sheet, declaration, model.schemes);
      const position = [sheetIndex, declaration.order, 0];
      if (declaration.custom) {
        analyzeCustomProperty(model, collector, position, record, declaration, applicability);
      } else if (isColorProperty(declaration.prop)) {
        analyzeColorProperty(model, collector, position, record, declaration, applicability);
      }
    }
  });

  const findings = collector.findings();
  return model.conformance && model.canonicalSchemes.length > 0
    ? findings
    : findings.filter((finding) => !VERDICT_RULES.has(finding.rule));
}

/**
 * Inventory of color tokens and literal colors, available in every mode.
 * @returns {{ mode: string, schemes: string[], tokens: object[], literals: object[], suggestedTokenPatterns: string[] }}
 */
export function inventoryColors(context) {
  const model = buildModel(context);
  const { graph, schemes } = model;
  const names = new Set();
  const declaredIn = new Map();
  for (const scheme of schemes) {
    declaredIn.set(scheme, new Set(rootTokenNames(graph, scheme)));
    for (const name of declaredIn.get(scheme)) names.add(name);
  }
  const tokens = [];
  for (const name of [...names].sort()) {
    const winnerValue = schemes.map((scheme) => rootWinner(graph, name, scheme)).find(Boolean)?.value ?? "";
    if (!model.isColorToken(name, winnerValue)) continue;
    for (const scheme of [...schemes].sort()) {
      // Theme-selector-only tokens exist only in their scheme.
      if (!declaredIn.get(scheme).has(name)) continue;
      const resolution = resolveToken(graph, name, scheme);
      const winner = rootWinner(graph, name, scheme);
      const parsed = resolution.status === "resolved" ? parseCssColor(resolution.value, { scheme }) : null;
      tokens.push({
        name,
        scheme,
        status: resolution.status,
        authored: winner?.value ?? null,
        value: resolution.value,
        serialized: parsed?.serialized ?? null,
        key: parsed?.key ?? null,
        source: winner?.source ?? null,
      });
    }
  }

  const literals = [];
  model.sources.forEach((sheet) => {
    for (const declaration of sheet.declarations ?? []) {
      if (isDescriptor(declaration) || (!declaration.custom && !isColorProperty(declaration.prop))) continue;
      if (declaration.custom && (names.has(declaration.prop) || !isWholeColor(declaration.value, schemes))) continue;
      for (const literal of scanLiterals(declaration.value).literals) {
        literals.push({
          selector: declaration.selector,
          nodeId: declaration.nodeId ?? null,
          property: declaration.prop,
          authored: literal.authored,
          serialized: literal.serialized,
          key: literal.key,
          source: pointOf(declaration, sheet),
        });
      }
    }
  });

  const suggestedTokenPatterns = [
    ...new Set(
      [...new Set(tokens.map((row) => row.name))].map((name) => {
        const segment = /^--([A-Za-z0-9_]+)-/.exec(name);
        return segment ? `--${segment[1]}-*` : name;
      }),
    ),
  ].sort();

  return { mode: model.design?.mode ?? "discovery", schemes, tokens, literals, suggestedTokenPatterns };
}
