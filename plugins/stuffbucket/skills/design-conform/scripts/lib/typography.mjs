import { isFunctionNode, isSimpleBlockNode, isTokenNode, isWhiteSpaceOrCommentNode } from "@csstools/css-parser-algorithms";
import {
  isTokenComma,
  isTokenDimension,
  isTokenIdent,
  isTokenNumber,
  isTokenPercentage,
  isTokenString,
} from "@csstools/css-tokenizer";

import { parseCssColor } from "./colors.mjs";
import { parseStylesheet } from "./css-model.mjs";
import {
  SCHEMES,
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
  sourcePoint,
} from "./token-resolver.mjs";

/**
 * Typography conformance and discovery.
 *
 * Works on authored declarations, `style` attributes, `@font-face` rules, and
 * the bounded custom-property graph from `token-resolver.mjs`. It never claims
 * that a font loaded, won fallback, supports a variation axis, or produced any
 * geometry: every conclusion is about declarations.
 *
 * Supported properties: font-family, font-size, font-weight, font-style,
 * line-height, letter-spacing, font-stretch, font-variation-settings, plus the
 * font-family, src, font-weight, font-style, font-stretch, and
 * font-variation-settings descriptors of `@font-face`. The `font` shorthand is
 * not decomposed and is reported as unresolved.
 *
 * Sub-checks have separate authority (see `typographyChecks`):
 * - stacks: explicit `typography.families` in a conformance contract;
 * - tokens: canonical typography sources per scheme;
 * - font faces: a locally complete `@font-face` inventory (conformance only;
 *   discovery mode lists requests in `inventoryTypography`).
 *
 * Rules:
 * - `typography/off-stack`               first-choice family outside the approved stacks
 * - `typography/token-bypass`            literal equal to a canonical typography token
 * - `typography/off-scale`               literal outside the canonical scale for that property
 * - `typography/token-value-drift`       target redefinition differs from the canonical value
 * - `typography/undeclared-token`        target typography token absent from the canonical graph
 * - `typography/missing-font-weight`     requested weight absent from a complete local face inventory
 * - `typography/missing-font-style`      requested style absent from a complete local face inventory
 * - `typography/font-face-unresolved`    face availability cannot be proven either way
 * - `typography/contradictory-variation` conflicting variation-axis values
 * - `typography/invalid-value`           malformed typography value
 * - `typography/invalid-font-face`       malformed or incomplete `@font-face`
 * - `typography/missing-reference`, `typography/reference-cycle`, `typography/malformed-reference`
 * - `typography/unresolved-value`        value cannot be determined statically
 */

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

export const TYPOGRAPHY_PROPERTIES = Object.freeze([
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "font-stretch",
  "font-variation-settings",
]);
const PROPERTY_SET = new Set(TYPOGRAPHY_PROPERTIES);
/** Properties compared against a canonical token scale. */
const SCALE_PROPERTIES = new Set(["font-size", "font-weight", "line-height", "letter-spacing"]);

const CSS_WIDE = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);
const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
]);
/** Non-standard aliases for the platform UI font. */
const SYSTEM_FAMILY_ALIASES = new Set(["-apple-system", "blinkmacsystemfont"]);
const LENGTH_UNITS = new Set([
  "px", "cm", "mm", "q", "in", "pt", "pc",
  "em", "rem", "ex", "rex", "ch", "rch", "cap", "rcap", "ic", "ric", "lh", "rlh",
  "vw", "vh", "vi", "vb", "vmin", "vmax",
  "svw", "svh", "svi", "svb", "svmin", "svmax",
  "lvw", "lvh", "lvi", "lvb", "lvmin", "lvmax",
  "dvw", "dvh", "dvi", "dvb", "dvmin", "dvmax",
  "cqw", "cqh", "cqi", "cqb", "cqmin", "cqmax",
]);
const ANGLE_UNITS = new Set(["deg", "grad", "rad", "turn"]);
const MATH_FUNCTIONS = new Set([
  "calc", "min", "max", "clamp", "round", "mod", "rem", "abs", "sign",
  "sin", "cos", "tan", "asin", "acos", "atan", "atan2", "pow", "sqrt", "hypot", "log", "exp",
]);
const RUNTIME_FUNCTIONS = new Set(["env", "attr"]);
const SIZE_KEYWORDS = new Set(["xx-small", "x-small", "small", "medium", "large", "x-large", "xx-large", "xxx-large", "smaller", "larger", "math"]);
const WEIGHT_KEYWORDS = new Map([
  ["normal", 400],
  ["bold", 700],
]);
const STRETCH_KEYWORDS = new Map([
  ["ultra-condensed", 50],
  ["extra-condensed", 62.5],
  ["condensed", 75],
  ["semi-condensed", 87.5],
  ["normal", 100],
  ["semi-expanded", 112.5],
  ["expanded", 125],
  ["extra-expanded", 150],
  ["ultra-expanded", 200],
]);

// ---- Value primitives -------------------------------------------------------

const significant = (nodes) => nodes.filter((node) => !isWhiteSpaceOrCommentNode(node));
const tokenData = (node) => (isTokenNode(node) ? node.value[4] : null);
const identOf = (node) => (isTokenNode(node) && isTokenIdent(node.value) ? node.value[4].value.toLowerCase() : null);
const isMath = (node) => isFunctionNode(node) && MATH_FUNCTIONS.has(node.getName().toLowerCase());
const isNumber = (node) => isTokenNode(node) && isTokenNumber(node.value);
const isPercentage = (node) => isTokenNode(node) && isTokenPercentage(node.value);
const isDimension = (node, units) =>
  isTokenNode(node) && isTokenDimension(node.value) && units.has(node.value[4].unit.toLowerCase());

function splitCommas(nodes) {
  const parts = [[]];
  for (const node of nodes) {
    if (isTokenNode(node) && isTokenComma(node.value)) parts.push([]);
    else parts[parts.length - 1].push(node);
  }
  return parts;
}

function containsFunction(nodes, names) {
  return nodes.some(
    (node) =>
      (isFunctionNode(node) && names.has(node.getName().toLowerCase())) ||
      ((isFunctionNode(node) || isSimpleBlockNode(node)) && containsFunction(node.value, names)),
  );
}

function tryParse(value) {
  try {
    return parseValue(String(value));
  } catch {
    return null;
  }
}

/** A `<length-percentage>` (or unitless zero), optionally non-negative. */
function isLengthPercentage(node, { nonNegative = false } = {}) {
  const data = tokenData(node);
  if (isMath(node)) return true;
  if (isNumber(node)) return data.value === 0;
  if (isPercentage(node) || isDimension(node, LENGTH_UNITS)) return !nonNegative || data.value >= 0;
  return false;
}

// ---- Family lists -----------------------------------------------------------

/**
 * Parse a `font-family` value or descriptor.
 * @returns {{ valid: boolean, reason: string | null,
 *   families: { name: string, key: string, generic: boolean, quoted: boolean }[] }}
 *   `key` is the ASCII-lowercased name used for case-insensitive comparison.
 */
export function parseFamilyList(value) {
  const nodes = tryParse(value);
  if (!nodes) return { valid: false, reason: "cannot be tokenized", families: [] };
  const families = [];
  for (const part of splitCommas(nodes)) {
    const items = significant(part);
    if (items.length === 0) return { valid: false, reason: "empty family name", families };
    if (items.length === 1 && isTokenNode(items[0]) && isTokenString(items[0].value)) {
      const name = items[0].value[4].value;
      families.push({ name, key: name.toLowerCase(), generic: false, quoted: true });
      continue;
    }
    if (!items.every((item) => identOf(item) !== null)) {
      return { valid: false, reason: `"${part.map((node) => node.toString()).join("").trim()}" is not a family name`, families };
    }
    const words = items.map((item) => item.value[4].value);
    const lowered = words.map((word) => word.toLowerCase());
    if (lowered.some((word) => CSS_WIDE.has(word) || word === "default")) {
      return { valid: false, reason: `unquoted family name "${words.join(" ")}" uses a reserved keyword`, families };
    }
    const generic = words.length === 1 && GENERIC_FAMILIES.has(lowered[0]);
    families.push({ name: words.join(" "), key: lowered.join(" "), generic, quoted: false });
  }
  return { valid: true, reason: null, families };
}

const familyKey = (name) => String(name).trim().replace(/^(["'])(.*)\1$/, "$2").replace(/\s+/g, " ").toLowerCase();
const isSystemFamily = (key) => GENERIC_FAMILIES.has(key) || SYSTEM_FAMILY_ALIASES.has(key);

// ---- Normalization ----------------------------------------------------------

function serializeNodes(nodes) {
  let out = "";
  for (const node of nodes) {
    if (isWhiteSpaceOrCommentNode(node)) {
      out += " ";
    } else if (isFunctionNode(node)) {
      out += `${node.getName().toLowerCase()}(${serializeNodes(node.value)})`;
    } else if (isSimpleBlockNode(node)) {
      out += `${node.startToken[1]}${serializeNodes(node.value)}${node.endToken?.[1] ?? ""}`;
    } else if (isTokenNode(node)) {
      const data = node.value[4];
      if (isTokenIdent(node.value)) out += data.value.toLowerCase();
      else if (isTokenNumber(node.value)) out += String(data.value);
      else if (isTokenPercentage(node.value)) out += `${data.value}%`;
      else if (isTokenDimension(node.value)) out += `${data.value}${data.unit.toLowerCase()}`;
      else if (isTokenString(node.value)) out += JSON.stringify(data.value);
      else out += node.toString();
    } else {
      out += node.toString();
    }
  }
  return out;
}

/**
 * Comparison form of a typography value: numbers canonicalized, keywords
 * lowercased, whitespace collapsed; `normal`/`bold` weights become numbers and
 * family names compare case-insensitively.
 */
export function normalizeTypographyValue(value, kind = null) {
  if (value === null || value === undefined) return null;
  if (kind === "font-family") {
    const parsed = parseFamilyList(value);
    if (parsed.valid) return parsed.families.map((family) => (family.generic ? family.key : JSON.stringify(family.key))).join(", ");
  }
  const nodes = tryParse(value);
  if (!nodes) return String(value).trim();
  if (kind === "font-weight") {
    const items = significant(nodes);
    if (items.length === 1 && WEIGHT_KEYWORDS.has(identOf(items[0]))) return String(WEIGHT_KEYWORDS.get(identOf(items[0])));
  }
  return serializeNodes(nodes)
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .trim();
}

/** The property a typography token most likely feeds, from its name (and family-like values). */
export function tokenKind(name, value = null) {
  const lower = name.toLowerCase();
  if (/(^|-)(weight|fw)(-|$)/.test(lower)) return "font-weight";
  if (/(^|-)(leading|lh)(-|$)/.test(lower) || lower.includes("line-height")) return "line-height";
  if (/(^|-)(tracking|ls)(-|$)/.test(lower) || lower.includes("letter-spacing")) return "letter-spacing";
  if (/(^|-)(size|text|fs)(-|$)/.test(lower)) return "font-size";
  if (/(^|-)(family|ff)(-|$)/.test(lower) || /^--font-(sans|serif|mono|body|heading|headings|display|base|ui|code|brand)(-|$)/.test(lower)) {
    return "font-family";
  }
  if (value !== null) {
    const parsed = parseFamilyList(value);
    if (parsed.valid && parsed.families.some((family) => family.quoted || family.generic)) return "font-family";
  }
  return null;
}

// ---- Validation -------------------------------------------------------------

const VALID = Object.freeze({ status: "valid", reason: null });
const invalid = (reason) => ({ status: "invalid", reason });

/**
 * Parse `font-variation-settings`: `normal | [<string> <number>]#`, each tag
 * exactly four printable ASCII characters. Axis support is never checked.
 * @returns {{ status: "valid" | "invalid", reason: string | null, axes: { tag: string, value: number | null, authored: string }[] }}
 */
export function parseVariationSettings(value) {
  const nodes = tryParse(value);
  if (!nodes) return { ...invalid("cannot be tokenized"), axes: [] };
  const items = significant(nodes);
  if (items.length === 1 && identOf(items[0]) === "normal") return { ...VALID, axes: [] };
  const axes = [];
  for (const part of splitCommas(nodes)) {
    const pair = significant(part);
    const authored = part.map((node) => node.toString()).join("").trim();
    if (pair.length === 0) return { ...invalid("empty axis entry (stray comma)"), axes };
    if (pair.length !== 2 || !isTokenNode(pair[0]) || !isTokenString(pair[0].value)) {
      return { ...invalid(`"${authored}" is not a quoted axis tag followed by a number`), axes };
    }
    const tag = pair[0].value[4].value;
    if (tag.length !== 4 || !/^[\x20-\x7e]{4}$/.test(tag)) {
      return { ...invalid(`axis tag "${tag}" must be exactly four printable ASCII characters`), axes };
    }
    if (!isNumber(pair[1]) && !isMath(pair[1])) {
      return { ...invalid(`axis "${tag}" value "${pair[1].toString()}" is not a number`), axes };
    }
    axes.push({ tag, value: isNumber(pair[1]) ? pair[1].value[4].value : null, authored });
  }
  return { ...VALID, axes };
}

/**
 * Validate a var()-free typography property value.
 * @returns {{ status: "valid" | "invalid" | "dynamic", reason: string | null }}
 */
export function validateTypographyValue(property, value) {
  const nodes = tryParse(value);
  if (!nodes) return invalid("cannot be tokenized");
  const items = significant(nodes);
  if (items.length === 0) return invalid("empty value");
  if (items.length === 1 && CSS_WIDE.has(identOf(items[0]))) return VALID;
  if (containsFunction(items, RUNTIME_FUNCTIONS)) return { status: "dynamic", reason: "depends on env() or attr()" };
  const single = items.length === 1 ? items[0] : null;
  const keyword = single ? identOf(single) : null;
  const expect = (ok, what) => (ok ? VALID : invalid(`"${String(value).trim()}" is not a valid ${property} (${what})`));
  switch (property) {
    case "font-family": {
      const parsed = parseFamilyList(value);
      return parsed.valid ? VALID : invalid(parsed.reason);
    }
    case "font-size":
      return expect(single && (SIZE_KEYWORDS.has(keyword) || isLengthPercentage(single, { nonNegative: true })), "expected a size keyword or non-negative length/percentage");
    case "font-weight": {
      const data = single ? tokenData(single) : null;
      const ok = single && (WEIGHT_KEYWORDS.has(keyword) || keyword === "bolder" || keyword === "lighter" || isMath(single) || (isNumber(single) && data.value >= 1 && data.value <= 1000));
      return expect(ok, "expected normal, bold, bolder, lighter, or a number from 1 to 1000");
    }
    case "font-style": {
      const first = identOf(items[0]);
      if (items.length === 1 && (first === "normal" || first === "italic" || first === "oblique")) return VALID;
      const angle = items[1];
      const ok = items.length === 2 && first === "oblique" && (isMath(angle) || (isDimension(angle, ANGLE_UNITS) && Math.abs(tokenData(angle).value) <= 90) || (isNumber(angle) && tokenData(angle).value === 0));
      return expect(ok, "expected normal, italic, or oblique with an optional angle");
    }
    case "line-height": {
      const ok = single && (keyword === "normal" || (isNumber(single) && tokenData(single).value >= 0) || isLengthPercentage(single, { nonNegative: true }));
      return expect(ok, "expected normal or a non-negative number, length, or percentage");
    }
    case "letter-spacing":
      return expect(single && (keyword === "normal" || isLengthPercentage(single)), "expected normal or a length/percentage");
    case "font-stretch":
      return expect(single && (STRETCH_KEYWORDS.has(keyword) || isMath(single) || (isPercentage(single) && tokenData(single).value >= 0)), "expected a stretch keyword or non-negative percentage");
    case "font-variation-settings": {
      const parsed = parseVariationSettings(value);
      return parsed.status === "valid" ? VALID : invalid(parsed.reason);
    }
    default:
      return VALID;
  }
}

// ---- Font faces -------------------------------------------------------------

/** `[min, max]` of a weight/stretch descriptor with one or two values, or null. */
function parseRange(value, read) {
  const items = significant(tryParse(value) ?? []);
  if (items.length < 1 || items.length > 2) return null;
  const numbers = items.map(read);
  if (numbers.some((number) => number === null)) return null;
  return { min: Math.min(...numbers), max: Math.max(...numbers) };
}

const readWeight = (node) => {
  const keyword = identOf(node);
  if (WEIGHT_KEYWORDS.has(keyword)) return WEIGHT_KEYWORDS.get(keyword);
  const data = tokenData(node);
  return isNumber(node) && data.value >= 1 && data.value <= 1000 ? data.value : null;
};
const readStretch = (node) => {
  const keyword = identOf(node);
  if (STRETCH_KEYWORDS.has(keyword)) return STRETCH_KEYWORDS.get(keyword);
  return isPercentage(node) && tokenData(node).value >= 0 ? tokenData(node).value : null;
};

function parseFaceStyle(value) {
  const items = significant(tryParse(value) ?? []);
  const first = identOf(items[0]);
  if (items.length === 1 && (first === "normal" || first === "italic")) return { kind: first };
  if (first === "oblique" && items.length <= 3 && items.slice(1).every((node) => isDimension(node, ANGLE_UNITS))) {
    return { kind: "oblique" };
  }
  return null;
}

/** Group a sheet's `@font-face` descriptors by rule. */
function facesOfSheet(sheet) {
  const faces = new Map();
  const keyOf = (span, fallback) => (span ? `${span.start.line}:${span.start.column}:${span.start.offset}` : fallback);
  (sheet.atRules ?? []).forEach((atRule, index) => {
    if (atRule.name !== "font-face") return;
    faces.set(keyOf(atRule.source, `at-${index}`), { atRule, outer: atRule.context, declarations: [] });
  });
  for (const declaration of sheet.declarations ?? []) {
    const context = declaration.context ?? [];
    const at = context.map((rule) => rule.name).lastIndexOf("font-face");
    if (at < 0 || at !== context.length - 1) continue;
    const face = faces.get(keyOf(context[at].source, null));
    if (face) face.declarations.push(declaration);
  }
  return [...faces.values()];
}

/**
 * Collect the local `@font-face` inventory of loaded stylesheets.
 *
 * Absence can be proven only from this inventory: every unavailable
 * stylesheet that may apply in a scheme (for example cross-origin font CSS),
 * and a probable client-rendered shell, make that scheme incomplete.
 *
 * @param {object[]} stylesheets Loaded stylesheet models in cascade order.
 * @param {("light" | "dark")[]} [schemes]
 * @param {{ unavailable?: object[], applicationShell?: boolean }} [options]
 * @returns {{ schemes: string[], faces: object[], families: Record<string, { name: string, faces: object[] }>,
 *   incomplete: Record<string, string[]>, problems: object[] }}
 */
export function collectFontFaces(stylesheets, schemes = SCHEMES, { unavailable = [], applicationShell = false } = {}) {
  const selected = [...schemes];
  const faces = [];
  const problems = [];
  stylesheets.forEach((sheet, sheetIndex) => {
    for (const { atRule, outer, declarations } of facesOfSheet(sheet)) {
      const descriptors = {};
      for (const declaration of declarations) {
        descriptors[declaration.prop.toLowerCase()] = { value: declaration.value, source: sourcePoint(declaration, sheet), order: declaration.order };
      }
      const source = atRule.source
        ? { file: atRule.source.file ?? sheet.source ?? null, line: atRule.source.start.line, column: atRule.source.start.column }
        : { file: sheet.source ?? null, line: null, column: null };
      const order = declarations[0]?.order ?? 0;
      const face = {
        family: null,
        familyKey: null,
        weight: { min: 400, max: 400 },
        style: { kind: "normal" },
        stretch: { min: 100, max: 100 },
        authored: { weight: descriptors["font-weight"]?.value ?? null, style: descriptors["font-style"]?.value ?? null },
        src: descriptors.src?.value ?? null,
        unicodeRange: descriptors["unicode-range"]?.value ?? null,
        variationSettings: descriptors["font-variation-settings"]?.value ?? null,
        applicability: declarationApplicability(sheet, { context: outer }, selected),
        conditions: outer.map((rule) => `@${rule.name} ${rule.params}`.trim()),
        source,
        sheetIndex,
        order,
        valid: true,
        problems: [],
      };
      const problem = (descriptor, value, reason, at = descriptors[descriptor]?.source ?? source, position = descriptors[descriptor]?.order ?? order) => {
        const entry = { descriptor, value, reason, source: at, sheetIndex, order: position, nodeId: null };
        face.problems.push(entry);
        problems.push(entry);
      };

      const family = descriptors["font-family"];
      const parsed = family ? parseFamilyList(family.value) : null;
      if (!family) {
        face.valid = false;
        problem("font-family", "", "@font-face has no font-family descriptor");
      } else if (!parsed.valid || parsed.families.length !== 1 || parsed.families[0].generic) {
        face.valid = false;
        problem("font-family", family.value, parsed.valid ? "font-family descriptor must name exactly one non-generic family" : parsed.reason);
      } else {
        face.family = parsed.families[0].name;
        face.familyKey = parsed.families[0].key;
      }
      if (!descriptors.src || descriptors.src.value.trim() === "") {
        face.valid = false;
        problem("src", descriptors.src?.value ?? "", "@font-face has no src descriptor, so browsers ignore the rule");
      }
      for (const [descriptor, read] of [
        ["font-weight", readWeight],
        ["font-stretch", readStretch],
      ]) {
        const entry = descriptors[descriptor];
        if (!entry) continue;
        const key = descriptor === "font-weight" ? "weight" : "stretch";
        if (entry.value.trim().toLowerCase() === "auto") {
          face[key] = null;
          continue;
        }
        face[key] = parseRange(entry.value, read);
        if (!face[key]) problem(descriptor, entry.value, `"${entry.value}" is not a valid ${descriptor} descriptor`);
      }
      const style = descriptors["font-style"];
      if (style) {
        face.style = style.value.trim().toLowerCase() === "auto" ? null : parseFaceStyle(style.value);
        if (style.value.trim().toLowerCase() !== "auto" && !face.style) problem("font-style", style.value, `"${style.value}" is not a valid font-style descriptor`);
      }
      const variation = descriptors["font-variation-settings"];
      if (variation) {
        const settings = parseVariationSettings(variation.value);
        if (settings.status !== "valid") problem("font-variation-settings", variation.value, settings.reason);
      }
      faces.push(face);
    }
  });

  const families = {};
  for (const face of faces) {
    if (!face.valid) continue;
    if (!families[face.familyKey]) families[face.familyKey] = { name: face.family, faces: [] };
    families[face.familyKey].faces.push(face);
  }

  const incomplete = Object.fromEntries(selected.map((scheme) => [scheme, []]));
  for (const entry of unavailable) {
    const applies = declarationApplicability({ conditions: entry.conditions ?? null }, { context: [] }, selected);
    for (const scheme of selected) {
      if (applies[scheme].state !== "no") {
        incomplete[scheme].push(`stylesheet ${entry.resolved ?? entry.href ?? "(unknown)"} is unavailable and may declare font faces`);
      }
    }
  }
  if (applicationShell) {
    for (const scheme of selected) incomplete[scheme].push("a probable client-rendered shell may add font CSS at runtime");
  }
  return { schemes: selected, faces, families, incomplete, problems };
}

const STYLE_FALLBACK = { normal: ["normal"], italic: ["italic", "oblique"], oblique: ["oblique", "italic"] };

/**
 * Whether a family's local faces cover a request in one scheme.
 * `weight`/`style` null means "not requested" (inherited and unknown), so the
 * other dimension must be absent for every possible value before absence is
 * claimed.
 * @returns {{ status: "present" | "missing-weight" | "missing-style" | "unresolved", reason: string | null, faces: object[] }}
 */
export function checkFontFace(inventory, family, { weight = null, style = null } = {}, scheme) {
  const key = familyKey(family);
  if (isSystemFamily(key)) {
    return { status: "unresolved", reason: `${family} is a generic or system family; its faces are provided by the platform`, faces: [] };
  }
  const incomplete = inventory.incomplete[scheme] ?? [`scheme ${scheme} was not inventoried`];
  if (incomplete.length > 0) return { status: "unresolved", reason: incomplete[0], faces: [] };
  const candidates = (inventory.families[key]?.faces ?? []).filter((face) => face.applicability[scheme]?.state !== "no");
  if (candidates.length === 0) {
    return { status: "unresolved", reason: `no local @font-face declares ${family}; it may be installed locally or provided elsewhere`, faces: [] };
  }
  // Three-valued: true, false, or "maybe" (unknown descriptor).
  const styleMatch = (face) => (style === null ? true : face.style === null ? "maybe" : STYLE_FALLBACK[style].includes(face.style.kind));
  const weightMatch = (face) => (weight === null ? true : face.weight === null ? "maybe" : face.weight.min <= weight && weight <= face.weight.max);
  const certain = (face) => face.applicability[scheme].state === "yes";
  const both = (face) => [styleMatch(face), weightMatch(face)];

  if (candidates.some((face) => certain(face) && both(face).every((match) => match === true))) {
    return { status: "present", reason: null, faces: [] };
  }
  const possible = candidates.find((face) => both(face).every((match) => match !== false));
  if (possible) {
    const why = certain(possible) ? "a face has an unknown (auto) weight or style descriptor" : `a face is conditional (${possible.conditions.join(", ") || possible.applicability[scheme].reason})`;
    return { status: "unresolved", reason: why, faces: [] };
  }
  const settled = candidates.filter(certain);
  if (style !== null && !candidates.some((face) => styleMatch(face) !== false)) {
    return { status: "missing-style", reason: null, faces: settled };
  }
  return { status: "missing-weight", reason: null, faces: settled.filter((face) => styleMatch(face) === true) };
}

// ---- Model ------------------------------------------------------------------

/** Canonical typography sources of a design snapshot as stylesheet models. */
function canonicalSheets(design) {
  const sheets = [];
  const problems = [];
  for (const source of design.sources ?? []) {
    if (source.role !== "canonical" || !source.domains.includes("typography") || source.status !== "loaded") continue;
    if (source.type === "css") {
      const sheet = parseStylesheet({ id: `design:${source.id}`, text: source.text, source: source.path });
      if (!sheet.parsed) problems.push({ source, diagnostic: sheet.diagnostics[0] });
      sheets.push(Object.assign(sheet, { conditions: null, themes: [...source.themes] }));
    } else {
      const at = { line: null, column: null, offset: null };
      sheets.push({
        id: `design:${source.id}`,
        source: design.source,
        conditions: null,
        themes: [...source.themes],
        atRules: [],
        declarations: Object.entries(source.tokens ?? {}).map(([prop, value], order) => ({
          prop,
          value,
          important: false,
          custom: true,
          selector: ":root",
          context: [],
          order,
          source: { file: design.source, start: at, end: at },
        })),
      });
    }
  }
  return { sheets, problems };
}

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

/**
 * Group declarations into blocks: the innermost rule that contains each
 * declaration, or the whole `style` attribute. Used only for same-block
 * requests (family + weight/style) and variation contradictions; there is no
 * cascade across blocks.
 */
function blocksOf(sheet) {
  const declarations = (sheet.declarations ?? []).filter((declaration) => !declaration.custom && !isDescriptor(declaration));
  if (sheet.kind === "style-attribute") return declarations.length > 0 ? [declarations] : [];
  const rules = (sheet.rules ?? [])
    .filter((rule) => rule.source)
    .map((rule) => ({ start: rule.source.start.offset, end: rule.source.end.offset }))
    .sort((a, b) => a.start - b.start);
  const groups = new Map();
  const stack = [];
  let next = 0;
  for (const declaration of declarations) {
    if (declaration.selector === null || !declaration.source) continue;
    const at = declaration.source.start.offset;
    while (next < rules.length && rules[next].start <= at) {
      while (stack.length > 0 && stack[stack.length - 1].end <= rules[next].start) stack.pop();
      stack.push(rules[next]);
      next += 1;
    }
    while (stack.length > 0 && stack[stack.length - 1].end <= at) stack.pop();
    const parent = stack[stack.length - 1] ?? null;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(declaration);
  }
  return [...groups.values()];
}

/** The declaration that wins for `property` inside one block. */
function blockWinner(block, property) {
  let winner = null;
  for (const declaration of block) {
    if (declaration.prop.toLowerCase() !== property) continue;
    if (!winner || declaration.important || !winner.important) winner = declaration;
  }
  return winner;
}

const models = new WeakMap();

function buildModel(context) {
  if (context && typeof context === "object" && models.has(context)) return models.get(context);
  const model = createModel(context);
  models.set(context, model);
  return model;
}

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
  const tokenSchemes = {};
  let canonicalSchemes = [];
  let canonical = null;
  const canonicalProblems = [];
  if (conformance) {
    const { sheets, problems } = canonicalSheets(design);
    canonicalProblems.push(...problems);
    for (const scheme of schemes) {
      const status = design.themes.find((theme) => theme.name === scheme)?.authority.typography.status ?? "not-configured";
      tokenSchemes[scheme] = problems.length > 0 && status === "canonical" ? "blocked" : status;
    }
    canonicalSchemes = schemes.filter((scheme) => tokenSchemes[scheme] === "canonical");
    canonical = collectRootTokens(sheets, { schemes: canonicalSchemes, themes, patterns: typographyPatterns });
  } else {
    for (const scheme of schemes) tokenSchemes[scheme] = "discovery";
  }

  const colorOwned = (name) => colorPatterns.length > 0 && matchesTokenPattern(name, colorPatterns);
  const canonicalNames = new Set();
  const canonicalValues = new Map(canonicalSchemes.map((scheme) => [scheme, new Map()]));
  const scale = new Map(canonicalSchemes.map((scheme) => [scheme, []]));
  for (const scheme of canonicalSchemes) {
    for (const name of rootTokenNames(canonical, scheme)) {
      if (typographyPatterns.length > 0 && !matchesTokenPattern(name, typographyPatterns)) continue;
      if (colorOwned(name)) continue;
      const resolution = resolveToken(canonical, name, scheme);
      // Without typography patterns, color-valued tokens belong to color analysis.
      if (typographyPatterns.length === 0 && resolution.status === "resolved" && parseCssColor(resolution.value, { scheme })) continue;
      const winner = rootWinner(canonical, name, scheme);
      const kind = tokenKind(name, resolution.value ?? winner?.value ?? null);
      const normalized = resolution.status === "resolved" ? normalizeTypographyValue(resolution.value, kind) : null;
      const entry = { name, resolution, winner, kind, normalized };
      canonicalValues.get(scheme).set(name, entry);
      canonicalNames.add(name);
      if (normalized !== null && kind) scale.get(scheme).push(entry);
    }
    scale.get(scheme).sort((a, b) => a.winner.sheetIndex - b.winner.sheetIndex || a.winner.order - b.winner.order);
  }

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
    canonical,
    canonicalSchemes,
    canonicalNames,
    canonicalValues,
    canonicalProblems,
    scale,
    owned,
    stacks,
    stacksEnforced: conformance && stacks.families.length > 0,
    tokenRecords: new Map(graph.declarations.map((record) => [record.declaration, record])),
    requests: null,
  };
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

// ---- Findings ---------------------------------------------------------------

const AXIS_NOTE = "Axis tags and values are checked as declarations only; whether a font provides an axis is not verified.";

const RULE_TEXT = {
  "typography/off-stack": {
    severity: "warning",
    fixability: "judgment",
    impact: "Text requests a first-choice typeface outside the approved project stacks.",
  },
  "typography/token-bypass": {
    severity: "warning",
    fixability: "deterministic",
    impact: "A hard-coded copy of a typography token will not follow scale or token changes.",
  },
  "typography/off-scale": {
    severity: "warning",
    fixability: "judgment",
    impact: "The value is outside the canonical typography scale for this property.",
  },
  "typography/token-value-drift": {
    severity: "warning",
    fixability: "deterministic",
    impact: "Elements using this token no longer match the canonical typography scale.",
  },
  "typography/undeclared-token": {
    severity: "warning",
    fixability: "judgment",
    impact: "A typography token outside the canonical design creates a parallel scale that drifts independently.",
  },
  "typography/missing-font-weight": {
    severity: "warning",
    fixability: "judgment",
    impact: "No local @font-face declares this weight for the family, so browsers substitute the nearest weight or synthesize bold. Font downloads are not verified.",
  },
  "typography/missing-font-style": {
    severity: "warning",
    fixability: "judgment",
    impact: "No local @font-face declares this style for the family, so browsers synthesize a slant or use another style. Font downloads are not verified.",
  },
  "typography/font-face-unresolved": {
    severity: "notice",
    fixability: "manual",
    impact: "Face availability cannot be proven from local @font-face declarations, so no absence is claimed.",
  },
  "typography/contradictory-variation": {
    severity: "warning",
    fixability: "judgment",
    impact: `Conflicting axis values make the result depend on override order. ${AXIS_NOTE}`,
  },
  "typography/invalid-value": {
    severity: "error",
    fixability: "manual",
    impact: "Browsers drop a declaration whose typography value is invalid.",
  },
  "typography/invalid-font-face": {
    severity: "error",
    fixability: "manual",
    impact: "Browsers ignore an invalid @font-face descriptor, or the whole rule when font-family or src is missing.",
  },
  "typography/missing-reference": {
    severity: "error",
    fixability: "judgment",
    impact: "The declaration is invalid at computed-value time, so the property falls back to inherited or initial values.",
  },
  "typography/reference-cycle": {
    severity: "error",
    fixability: "judgment",
    impact: "Properties in a var() cycle are invalid at computed-value time, so dependent declarations fall back to inherited or initial values.",
  },
  "typography/malformed-reference": {
    severity: "error",
    fixability: "manual",
    impact: "Browsers drop or invalidate a declaration with a malformed var() reference.",
  },
  "typography/unresolved-value": {
    severity: "notice",
    fixability: "manual",
    impact: "The value cannot be determined statically, so conformance is not claimed either way.",
  },
};

function makeFinding(outcome, scheme) {
  const text = RULE_TEXT[outcome.rule];
  return {
    findingId: null,
    domain: "typography",
    rule: outcome.rule,
    severity: text.severity,
    evidence: outcome.evidence,
    change: null,
    message: outcome.message,
    impact: outcome.impact ?? text.impact,
    recommendation: outcome.recommendation,
    fixability: outcome.fixability ?? text.fixability,
    suggestedSkill: "design-typeset",
    token: outcome.token ?? null,
    expected: outcome.expected ?? null,
    actual: outcome.actual,
    scheme,
    selector: outcome.selector ?? null,
    nodeId: outcome.nodeId ?? null,
    component: null,
  };
}

/** Collect per-scheme outcomes; an outcome present in every selected scheme merges to `scheme: null`. */
function createCollector(model) {
  const outcomes = [];
  return {
    nodeId: null,
    add(position, scheme, outcome) {
      outcomes.push({ position, scheme, outcome: { nodeId: this.nodeId, ...outcome } });
    },
    findings() {
      const groups = new Map();
      for (const item of outcomes) {
        const { rule, token, selector, nodeId, actual, expected, evidence, message } = item.outcome;
        const key = JSON.stringify([item.position, rule, token, selector, nodeId, actual, expected, evidence, message]);
        if (!groups.has(key)) groups.set(key, { ...item, schemes: [] });
        groups.get(key).schemes.push(item.scheme);
      }
      const findings = [];
      for (const group of groups.values()) {
        const schemes = [...new Set(group.schemes)];
        const merged = schemes.includes(null) || (model.schemes.length > 1 && model.schemes.every((scheme) => schemes.includes(scheme)));
        if (merged) {
          findings.push({ position: group.position, schemeIndex: -1, finding: makeFinding(group.outcome, null) });
        } else {
          for (const scheme of schemes) {
            findings.push({ position: group.position, schemeIndex: model.schemes.indexOf(scheme), finding: makeFinding(group.outcome, scheme) });
          }
        }
      }
      findings.sort(
        (a, b) =>
          a.position[0] - b.position[0] || a.position[1] - b.position[1] || a.position[2] - b.position[2] || a.schemeIndex - b.schemeIndex,
      );
      return findings.map((entry) => entry.finding);
    },
  };
}

const actualOf = (record, value = record.value, resolved = null, extra = {}) => ({
  value,
  resolved,
  property: record.prop,
  source: record.source,
  ...extra,
});

const applicableSchemes = (applicability, schemes) => schemes.filter((scheme) => applicability[scheme].state !== "no");

function referenceOutcome(resolution, record, base) {
  if (resolution.status === "missing" && resolution.missing.length > 0) {
    const name = resolution.missing[0];
    return {
      ...base,
      rule: "typography/missing-reference",
      evidence: "unresolved",
      token: name,
      message: `${record.prop}: var(${name}) has no definition and no fallback`,
      recommendation: `Define ${name}, reference an existing typography token, or add a fallback.`,
    };
  }
  if (resolution.status === "cycle" && (resolution.cycleRefs.length > 0 || resolution.cycle.includes(record.prop))) {
    const name = resolution.cycleRefs[0] ?? record.prop;
    return {
      ...base,
      rule: "typography/reference-cycle",
      evidence: "unresolved",
      token: name,
      message: `${record.prop} depends on a var() reference cycle: ${resolution.cycle.join(" -> ")}`,
      recommendation: `Break the cycle so ${name} resolves to a concrete value.`,
    };
  }
  return null;
}

function unresolvedOutcome(base, token, reason) {
  return {
    ...base,
    rule: "typography/unresolved-value",
    evidence: "unresolved",
    token,
    message: `Cannot resolve ${token ?? base.actual.property} statically: ${reason}`,
    recommendation: "Review this value manually or supply the missing stylesheet or theme selector configuration.",
  };
}

function malformedOutcome(base, record, token = null) {
  return {
    ...base,
    rule: "typography/malformed-reference",
    evidence: "source",
    token,
    message: `${record.prop}: malformed var() reference in "${record.value}"`,
    recommendation: "Use var(--name) or var(--name, fallback).",
  };
}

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

function stackExpected(model) {
  return {
    value: (model.design.typography.families ?? []).join("; "),
    resolved: null,
    source: { file: model.design.source ?? null, line: null, column: null },
    families: model.stacks.families.map((family) => family.name),
  };
}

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
    expected: stackExpected(model),
    message: `font-family: first choice ${first.name} is not in an approved project stack`,
    recommendation: "Use an approved family or a family token, or add this family to the design contract.",
  };
}

const isCssWide = (value) => CSS_WIDE.has(String(value).trim().toLowerCase());

/** Token bypass / off-scale verdicts for a direct literal in one scheme. */
function scaleOutcome(model, record, base, property, scheme) {
  if (!model.canonicalSchemes.includes(scheme) || isCssWide(record.value)) return null;
  if ((property === "line-height" || property === "letter-spacing") && record.value.trim().toLowerCase() === "normal") return null;
  const candidates = model.scale.get(scheme).filter((entry) => entry.kind === property);
  if (candidates.length === 0) return null;
  const normalized = normalizeTypographyValue(record.value, property);
  const match = candidates.find((entry) => entry.normalized === normalized);
  if (match) {
    return {
      ...base,
      rule: "typography/token-bypass",
      evidence: "source",
      token: match.name,
      expected: expectedOf(match),
      actual: actualOf(record, record.value, normalized),
      message: `${record.prop}: literal ${record.value} duplicates ${match.name} instead of referencing it`,
      recommendation: `Replace ${record.value} with var(${match.name}).`,
    };
  }
  if (!SCALE_PROPERTIES.has(property)) return null;
  return {
    ...base,
    rule: "typography/off-scale",
    evidence: "source",
    actual: actualOf(record, record.value, normalized),
    message: `${record.prop}: ${record.value} is not a value of the canonical ${property} scale`,
    recommendation: `Use the closest canonical ${property} token, or propose this value for the design contract.`,
  };
}

/** Numeric value a block declares for a property paired with a registered axis. */
function registeredAxisValue(tag, declaration) {
  if (!declaration) return null;
  const items = significant(tryParse(declaration.value) ?? []);
  if (items.length !== 1) return null;
  const keyword = identOf(items[0]);
  if (tag === "wght") return WEIGHT_KEYWORDS.get(keyword) ?? (isNumber(items[0]) ? tokenData(items[0]).value : null);
  if (tag === "wdth") return STRETCH_KEYWORDS.get(keyword) ?? (isPercentage(items[0]) ? tokenData(items[0]).value : null);
  if (tag === "ital") return keyword === "italic" ? 1 : keyword === "normal" ? 0 : null;
  return null;
}
const AXIS_PROPERTIES = { wght: "font-weight", wdth: "font-stretch", ital: "font-style" };

function variationOutcomes(record, base, block) {
  const { axes } = parseVariationSettings(record.value);
  const outcomes = [];
  const seen = new Map();
  for (const axis of axes) {
    const previous = seen.get(axis.tag);
    if (previous && previous.value !== axis.value) {
      outcomes.push({
        ...base,
        rule: "typography/contradictory-variation",
        evidence: "source",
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
      evidence: "source",
      message: `font-variation-settings sets "${tag}" ${axis.value} but ${property}: ${declaration.value} in the same rule asks for ${value}`,
      recommendation: `Express the ${tag} axis through ${property} only, or make both values agree.`,
    });
  }
  return outcomes;
}

function analyzeTypographyProperty(model, collector, position, record, declaration, applicability, block) {
  const property = record.prop.toLowerCase();
  const selector = declaration.selector;
  const base = { selector, actual: actualOf(record) };
  const refs = findVarReferences(record.value);
  if (refs.some((ref) => ref.malformed)) {
    collector.add(position, null, malformedOutcome(base, record));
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
      collector.add(position, null, unresolvedOutcome(base, null, validation.reason));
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
      const validation = validateTypographyValue(property, resolution.value);
      if (validation.status === "invalid") {
        collector.add(position, scheme, invalidOutcome({ ...base, actual: actualOf(record, record.value, resolution.value) }, record, validation.reason, "resolved"));
      } else if (property === "font-family" && model.conformance) {
        const stack = stackOutcome(model, record, base, resolution.value, "resolved");
        if (stack) collector.add(position, scheme, stack);
      }
      continue;
    }
    const reference = referenceOutcome(resolution, record, base);
    if (reference) {
      collector.add(position, scheme, reference);
    } else if (resolution.status !== "unsupported") {
      // A broken dependency inside a token this analyzer does not own is reported here.
      const direct = refs.map((ref) => ref.name);
      if (!direct.some((name) => model.owned(name))) collector.add(position, scheme, unresolvedOutcome(base, direct[0] ?? null, resolution.reason));
    } else if (property === "font-family" && model.stacksEnforced) {
      collector.add(position, scheme, unresolvedOutcome(base, null, `${resolution.reason}; the approved-stack check is not claimed`));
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
    collector.add(position, null, malformedOutcome(base, record, name));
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
        collector.add(position, scheme, unresolvedOutcome(base, name, `element-scoped alias ${selector} depends on the cascade`));
        continue;
      } else {
        actual = { status: "resolved", value: record.value };
      }
      if (actual.status !== "resolved") {
        collector.add(position, scheme, referenceOutcome(actual, record, base) ?? unresolvedOutcome(base, name, actual.reason));
        continue;
      }
      if (!canonical || canonical.normalized === null) {
        const reason = canonical ? `the canonical value is unresolved (${canonical.resolution.reason})` : `the canonical design does not define it for ${scheme}`;
        collector.add(position, scheme, unresolvedOutcome(base, name, reason));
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
    const schemes = applicableSchemes(applicability, model.schemes);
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
    const reference = referenceOutcome(resolveToken(graph, name, scheme), record, base);
    if (reference) collector.add(position, scheme, reference);
  }
}

/** Statically known face request value; `undefined` when the value cannot be read. */
function requestedWeight(value) {
  const items = significant(tryParse(value) ?? []);
  if (items.length !== 1) return undefined;
  const keyword = identOf(items[0]);
  if (CSS_WIDE.has(keyword)) return null;
  if (WEIGHT_KEYWORDS.has(keyword)) return WEIGHT_KEYWORDS.get(keyword);
  return isNumber(items[0]) ? tokenData(items[0]).value : undefined;
}
function requestedStyle(value) {
  const items = significant(tryParse(value) ?? []);
  const keyword = identOf(items[0]);
  if (items.length === 1 && CSS_WIDE.has(keyword)) return null;
  return ["normal", "italic", "oblique"].includes(keyword) ? keyword : undefined;
}

/**
 * Face requests: blocks that declare a family together with a weight and/or
 * style. Inherited families or weights are unknown, so they are not requests.
 * Cached on the model so analysis and inventory share one pass.
 */
function collectRequests(model) {
  if (model.requests) return model.requests;
  const requests = [];
  model.sources.forEach((sheet, sheetIndex) => {
    for (const block of blocksOf(sheet)) {
      const familyDecl = blockWinner(block, "font-family");
      const weightDecl = blockWinner(block, "font-weight");
      const styleDecl = blockWinner(block, "font-style");
      if (!familyDecl || (!weightDecl && !styleDecl)) continue;
      const anchor = weightDecl ?? styleDecl;
      const involved = [familyDecl, weightDecl, styleDecl].filter(Boolean);
      for (const scheme of model.schemes) {
        if (involved.some((declaration) => declarationApplicability(sheet, declaration, [scheme])[scheme].state === "no")) continue;
        const read = (declaration) => {
          if (!declaration) return { value: null };
          if (findVarReferences(declaration.value).length === 0) return { value: declaration.value };
          const resolution = resolveValue(model.graph, declaration.value, scheme);
          return resolution.status === "resolved" ? { value: resolution.value } : { unknown: true };
        };
        const family = read(familyDecl);
        const weightValue = read(weightDecl);
        const styleValue = read(styleDecl);
        // Unresolved or invalid inputs already have their own findings; they are not face requests.
        if (family.unknown || weightValue.unknown || styleValue.unknown || isCssWide(family.value)) continue;
        const invalidInput = [
          ["font-weight", weightValue.value],
          ["font-style", styleValue.value],
        ].some(([property, value]) => value !== null && validateTypographyValue(property, value).status !== "valid");
        if (invalidInput) continue;
        const parsed = parseFamilyList(family.value);
        if (!parsed.valid || parsed.families.length === 0) continue;
        const weight = weightValue.value === null ? null : requestedWeight(weightValue.value);
        const style = styleValue.value === null ? null : requestedStyle(styleValue.value);
        // Neither dimension is statically requested (absent or a CSS-wide keyword): nothing to check.
        if (weight === null && style === null) continue;
        const first = parsed.families[0];
        const relative = weight === undefined || style === undefined;
        const check = relative
          ? { status: "unresolved", reason: "the requested weight or style is relative or computed", faces: [] }
          : checkFontFace(model.fontFaces, first.name, { weight, style }, scheme);
        requests.push({
          sheetIndex,
          sheet,
          familyDecl,
          weightDecl,
          styleDecl,
          anchor,
          scheme,
          family: first.name,
          weight: weight ?? null,
          style: style ?? null,
          check,
        });
      }
    }
  });
  model.requests = requests;
  return requests;
}

function faceOutcomes(model, collector) {
  for (const request of collectRequests(model)) {
    const { sheet, sheetIndex, anchor, scheme, check, family } = request;
    const declaration = check.status === "missing-style" ? request.styleDecl : check.status === "missing-weight" ? request.weightDecl : anchor;
    const record = { prop: declaration.prop, value: declaration.value, source: sourcePoint(declaration, sheet) };
    const position = [sheetIndex, declaration.order, 2];
    const outcome = { selector: declaration.selector, nodeId: declaration.nodeId ?? null };
    const actual = actualOf(record, record.value, String(declaration === request.styleDecl ? request.style : request.weight), { family });
    if (check.status === "present") continue;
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
    const expected = {
      value: faces.map((face) => `${face.weight} ${face.style}`).join(", "),
      resolved: null,
      source: faces[0]?.source ?? null,
      faces,
    };
    const missingStyle = check.status === "missing-style";
    collector.add(position, scheme, {
      ...outcome,
      rule: missingStyle ? "typography/missing-font-style" : "typography/missing-font-weight",
      evidence: findVarReferences(declaration.value).length > 0 ? "resolved" : "source",
      actual,
      expected,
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
    collector.add([problem.sheetIndex, problem.order, 3], null, {
      rule: "typography/invalid-font-face",
      evidence: "source",
      selector: "@font-face",
      actual: { value: problem.value, resolved: null, property: problem.descriptor, source: problem.source },
      message: `@font-face ${problem.descriptor}: ${problem.reason}`,
      impact: problem.descriptor === "font-variation-settings" ? `Browsers ignore the descriptor. ${AXIS_NOTE}` : undefined,
      recommendation: problem.descriptor === "src" || problem.descriptor === "font-family"
        ? `Give the @font-face rule a valid ${problem.descriptor} descriptor.`
        : `Correct the ${problem.descriptor} descriptor syntax.`,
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
  const collector = createCollector(model);
  if (model.conformance) canonicalUnresolved(model, collector);

  model.sources.forEach((sheet, sheetIndex) => {
    const blocks = new Map();
    for (const block of blocksOf(sheet)) for (const declaration of block) blocks.set(declaration, block);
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
        collector.add(position, null, unresolvedOutcome(
          { selector: declaration.selector, actual: actualOf(record) },
          null,
          "the font shorthand is not decomposed, so its family, size, weight, style, and line-height are not checked",
        ));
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
        const resolution = resolveValue(graph, declaration.value, scheme);
        for (const link of resolution.chain) usedNames.add(link.name);
      }
      if (property !== "font-family") continue;
      const parsed = parseFamilyList(declaration.value);
      parsed.families.forEach((family, index) => {
        const id = `${family.generic}:${family.key}`;
        if (!families.has(id)) families.set(id, { name: family.name, key: family.key, generic: family.generic, firstChoice: false, count: 0 });
        const row = families.get(id);
        row.count += 1;
        if (index === 0) row.firstChoice = true;
      });
    }
  });

  const names = new Set([...usedNames]);
  for (const scheme of schemes) {
    for (const name of graph.roots.get(scheme)?.keys() ?? []) if (model.owned(name)) names.add(name);
  }
  const tokens = [];
  for (const name of [...names].sort()) {
    for (const scheme of [...schemes].sort()) {
      const winner = rootWinner(graph, name, scheme);
      if (!graph.roots.get(scheme)?.has(name)) continue;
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

  const requests = [...collectRequests(model)]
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
      source: sourcePoint(request.anchor, request.sheet),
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
