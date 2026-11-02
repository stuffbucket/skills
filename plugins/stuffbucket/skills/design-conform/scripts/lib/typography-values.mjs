import { isFunctionNode, isSimpleBlockNode, isTokenNode, isWhiteSpaceOrCommentNode } from "@csstools/css-parser-algorithms";
import {
  isTokenComma,
  isTokenDimension,
  isTokenIdent,
  isTokenNumber,
  isTokenPercentage,
  isTokenString,
} from "@csstools/css-tokenizer";

import { parseValue } from "./token-resolver.mjs";

/**
 * Typography value grammar: family lists, normalization for comparison,
 * token kinds, `font-variation-settings`, and validation of the supported
 * typography properties. Values are tokenized with CSSTools; nothing is
 * evaluated or rendered.
 */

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
export const ANGLE_UNITS = new Set(["deg", "grad", "rad", "turn"]);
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

export const significant = (nodes) => nodes.filter((node) => !isWhiteSpaceOrCommentNode(node));
const tokenData = (node) => (isTokenNode(node) ? node.value[4] : null);
export const identOf = (node) => (isTokenNode(node) && isTokenIdent(node.value) ? node.value[4].value.toLowerCase() : null);
const isMath = (node) => isFunctionNode(node) && MATH_FUNCTIONS.has(node.getName().toLowerCase());
const isNumber = (node) => isTokenNode(node) && isTokenNumber(node.value);
const isPercentage = (node) => isTokenNode(node) && isTokenPercentage(node.value);
export const isDimension = (node, units) =>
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

/** Component values of `value`, or null when it cannot be tokenized. */
export function tryParse(value) {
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

/** True for a whole value that is one CSS-wide keyword. */
export const isCssWide = (value) => CSS_WIDE.has(String(value).trim().toLowerCase());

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

/** Case-insensitive comparison key of one family name (quotes stripped). */
export const familyKey = (name) => String(name).trim().replace(/^(["'])(.*)\1$/, "$2").replace(/\s+/g, " ").toLowerCase();
/** Generic families and platform UI aliases: faces come from the platform, never from local CSS. */
export const isSystemFamily = (key) => GENERIC_FAMILIES.has(key) || SYSTEM_FAMILY_ALIASES.has(key);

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
  // Color-named tokens (--color-text, --text-bg) never feed a typography property.
  if (/(^|-)(color|colour|bg|background|fill|stroke)(-|$)/.test(lower)) return null;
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

// ---- Weights, styles, stretch -------------------------------------------------

/** Numeric weight of one component (`normal`, `bold`, or 1–1000), or null. */
export const readWeight = (node) => {
  const keyword = identOf(node);
  if (WEIGHT_KEYWORDS.has(keyword)) return WEIGHT_KEYWORDS.get(keyword);
  const data = tokenData(node);
  return isNumber(node) && data.value >= 1 && data.value <= 1000 ? data.value : null;
};
/** Percentage of one stretch component (keyword or non-negative percentage), or null. */
export const readStretch = (node) => {
  const keyword = identOf(node);
  if (STRETCH_KEYWORDS.has(keyword)) return STRETCH_KEYWORDS.get(keyword);
  return isPercentage(node) && tokenData(node).value >= 0 ? tokenData(node).value : null;
};

/**
 * Statically requested weight of a valid `font-weight` value: a number, null
 * for a CSS-wide keyword, or undefined for relative/computed values.
 */
export function requestedWeight(value) {
  const items = significant(tryParse(value) ?? []);
  if (items.length !== 1) return undefined;
  const keyword = identOf(items[0]);
  if (CSS_WIDE.has(keyword)) return null;
  if (WEIGHT_KEYWORDS.has(keyword)) return WEIGHT_KEYWORDS.get(keyword);
  return isNumber(items[0]) ? tokenData(items[0]).value : undefined;
}

/** Statically requested style kind, null for a CSS-wide keyword, undefined otherwise. */
export function requestedStyle(value) {
  const items = significant(tryParse(value) ?? []);
  const keyword = identOf(items[0]);
  if (items.length === 1 && CSS_WIDE.has(keyword)) return null;
  return ["normal", "italic", "oblique"].includes(keyword) ? keyword : undefined;
}

/** High-level properties paired with registered variation axes. */
export const AXIS_PROPERTIES = Object.freeze({ wght: "font-weight", wdth: "font-stretch", ital: "font-style" });

/** Numeric axis value a declaration of the paired property asks for, or null. */
export function registeredAxisValue(tag, declaration) {
  if (!declaration) return null;
  const items = significant(tryParse(declaration.value) ?? []);
  if (items.length !== 1) return null;
  const keyword = identOf(items[0]);
  if (tag === "wght") return WEIGHT_KEYWORDS.get(keyword) ?? (isNumber(items[0]) ? tokenData(items[0]).value : null);
  if (tag === "wdth") return STRETCH_KEYWORDS.get(keyword) ?? (isPercentage(items[0]) ? tokenData(items[0]).value : null);
  if (tag === "ital") return keyword === "italic" ? 1 : keyword === "normal" ? 0 : null;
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
