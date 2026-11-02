import { createHash } from "node:crypto";

import { parse as parseSelector } from "css-what";

import { getAttribute, nodeId, queryAll, walkElements } from "./dom-utils.mjs";

/**
 * Deterministic, static component discovery.
 *
 * Every candidate carries a fixed confidence band and the evidence that put it
 * there. Bands, from strongest to weakest:
 *
 * - `authoritative`: a reviewed design-contract selector, a non-empty
 *   `data-ui` / `data-component` marker, or a valid custom-element name. Only
 *   these candidates have an `identity`.
 * - `strong`: a native element or explicit WAI-ARIA role with a well-defined
 *   archetype, optionally refined by ARIA state attributes.
 * - `probable`: a class-name vocabulary match corroborated by a repeated,
 *   stable structural cluster.
 * - `weak`: a class-name vocabulary match alone, or membership of a repeated
 *   stable cluster without a vocabulary match.
 * - `unknown`: repeated structure with no stable identity signal at all (for
 *   example hashed CSS-in-JS or utility-only classes).
 *
 * Inference is never authoritative and never produces a project verdict. Text
 * content is never identity evidence. Only element names, attributes from a
 * fixed allowlist, and class tokens are read, so framework runtime properties
 * (React Fiber, Vue component instances) and private attributes (`data-v-*`,
 * `data-reactroot`) cannot influence the result.
 *
 * @typedef {{ kind: "contract" | "marker" | "custom-element" | "element" | "role" | "aria-state" | "class" | "cluster", value: string }} Evidence
 * @typedef {"authoritative" | "strong" | "probable" | "weak" | "unknown"} Confidence
 * @typedef {{
 *   nodeId: string, identity: string | null, archetype: string | null,
 *   confidence: Confidence, evidence: Evidence[], fingerprint: string,
 *   authoritative: boolean
 * }} ComponentCandidate
 * @typedef {{ aspect: "children" | "states", expected: string[], actual: string[] }} OutlierDifference
 * @typedef {{
 *   id: string, key: string | null, stable: boolean, signature: string,
 *   fingerprint: string, size: number, members: string[],
 *   outliers: { nodeId: string, fingerprint: string, differences: OutlierDifference[] }[]
 * }} ComponentCluster
 * @typedef {{
 *   name: string, selector: string, archetype: string | null, confidence: Confidence,
 *   cluster: string | null, matches: number, members: string[]
 * }} ComponentSuggestion
 * @typedef {{ name: string, selector: string, reason: string }} UnresolvedMapping
 * @typedef {{
 *   candidates: ComponentCandidate[], clusters: ComponentCluster[],
 *   suggestions: ComponentSuggestion[], unresolved: UnresolvedMapping[]
 * }} ComponentDiscovery
 *   Plain, deeply frozen data, safe to serialize or clone.
 */

export const CONFIDENCE_BANDS = Object.freeze(["authoritative", "strong", "probable", "weak", "unknown"]);
export const ARIA_BASELINE = "WAI-ARIA 1.2";
export const MARKER_ATTRIBUTES = Object.freeze(["data-ui", "data-component"]);

const ABSTRACT_ROLES = new Set([
  "command", "composite", "input", "landmark", "range", "roletype", "section",
  "sectionhead", "select", "structure", "widget", "window",
]);

/** Non-abstract WAI-ARIA 1.2 roles, plus `image` (the 1.3 synonym of `img`). */
export const ARIA_ROLES = new Set([
  "alert", "alertdialog", "application", "article", "banner", "blockquote", "button", "caption",
  "cell", "checkbox", "code", "columnheader", "combobox", "complementary", "contentinfo",
  "definition", "deletion", "dialog", "directory", "document", "emphasis", "feed", "figure",
  "form", "generic", "grid", "gridcell", "group", "heading", "image", "img", "insertion", "link",
  "list", "listbox", "listitem", "log", "main", "marquee", "math", "menu", "menubar", "menuitem",
  "menuitemcheckbox", "menuitemradio", "meter", "navigation", "none", "note", "option",
  "paragraph", "presentation", "progressbar", "radio", "radiogroup", "region", "row", "rowgroup",
  "rowheader", "scrollbar", "search", "searchbox", "separator", "slider", "spinbutton", "status",
  "strong", "subscript", "superscript", "switch", "tab", "table", "tablist", "tabpanel", "term",
  "textbox", "time", "timer", "toolbar", "tooltip", "tree", "treegrid", "treeitem",
]);

/** True for role tokens from WAI-ARIA, DPUB-ARIA (`doc-*`) or Graphics ARIA. */
export function isKnownRole(token) {
  return ARIA_ROLES.has(token) || /^doc-[a-z]+$/.test(token) || /^graphics-(document|object|symbol)$/.test(token);
}

export function isAbstractRole(token) {
  return ABSTRACT_ROLES.has(token);
}

/** First recognized role token (ARIA fallback semantics), lowercased; null when none. */
export function explicitRole(element) {
  const value = getAttribute(element, "role");
  if (!value) {
    return null;
  }
  return value.toLowerCase().split(/\s+/).find((token) => token && isKnownRole(token)) ?? null;
}

const RESERVED_CUSTOM_NAMES = new Set([
  "annotation-xml", "color-profile", "font-face", "font-face-src", "font-face-uri",
  "font-face-format", "font-face-name", "missing-glyph",
]);

/** Valid autonomous custom-element name (as parsed, so already lowercase). */
export function isCustomElementName(name) {
  return typeof name === "string" && /^[a-z][a-z0-9._-]*-[a-z0-9._-]*$/.test(name) && !RESERVED_CUSTOM_NAMES.has(name);
}

/** Roles with a component archetype of their own. Structural roles (cell, listitem, paragraph) are omitted. */
const ROLE_ARCHETYPES = new Set([
  "alert", "alertdialog", "application", "banner", "button", "checkbox", "combobox",
  "complementary", "contentinfo", "dialog", "feed", "form", "grid", "link", "listbox", "log",
  "main", "marquee", "menu", "menubar", "menuitem", "menuitemcheckbox", "menuitemradio", "meter",
  "navigation", "option", "progressbar", "radio", "radiogroup", "region", "scrollbar", "search",
  "searchbox", "slider", "spinbutton", "status", "switch", "tab", "table", "tablist", "tabpanel",
  "textbox", "timer", "toolbar", "tooltip", "tree", "treegrid", "treeitem",
]);

const SECTIONING_SCOPES = new Set(["article", "aside", "main", "nav", "section"]);
const INPUT_ARCHETYPES = new Map([
  ["button", "button"], ["submit", "button"], ["reset", "button"], ["image", "button"],
  ["checkbox", "checkbox"], ["radio", "radio"], ["range", "slider"], ["file", "file-input"],
  ["color", "color-input"],
]);

/** Normalized `type` of an input (or button), following the HTML default. */
export function inputType(element) {
  const fallback = element.name === "button" ? "submit" : "text";
  return (getAttribute(element, "type") ?? fallback).trim().toLowerCase() || fallback;
}

function scoped(element) {
  for (let current = element.parent; current && current.type !== "root"; current = current.parent) {
    if (SECTIONING_SCOPES.has(current.name)) {
      return true;
    }
  }
  return false;
}

/** Archetype from the element name alone, with its evidence value. */
function nativeArchetype(element) {
  const tag = element.name;
  switch (tag) {
    case "button":
      return { archetype: "button", value: "button" };
    case "a":
      return getAttribute(element, "href") === null ? null : { archetype: "link", value: "a[href]" };
    case "input": {
      const type = inputType(element);
      if (type === "hidden") {
        return null;
      }
      return { archetype: INPUT_ARCHETYPES.get(type) ?? "text-input", value: `input[type="${type}"]` };
    }
    case "select":
      return getAttribute(element, "multiple") !== null ? { archetype: "listbox", value: "select[multiple]" } : { archetype: "select", value: "select" };
    case "textarea":
      return { archetype: "text-input", value: "textarea" };
    case "header":
      return scoped(element) ? null : { archetype: "banner", value: "header" };
    case "footer":
      return scoped(element) ? null : { archetype: "contentinfo", value: "footer" };
    case "aside":
      return { archetype: "complementary", value: "aside" };
    default: {
      const simple = {
        nav: "navigation", main: "main", form: "form", search: "search", dialog: "dialog",
        details: "disclosure", table: "table", ul: "list", ol: "list", menu: "list",
        fieldset: "group", progress: "progressbar", meter: "meter",
      }[tag];
      return simple ? { archetype: simple, value: tag } : null;
    }
  }
}

const BUTTON_STATES = [
  ["aria-haspopup", "menu-button"],
  ["aria-pressed", "toggle-button"],
  ["aria-expanded", "disclosure-button"],
];
const STATE_ATTRIBUTES = ["aria-checked", "aria-current", "aria-expanded", "aria-haspopup", "aria-modal", "aria-pressed", "aria-selected"];

function presentStates(element) {
  return STATE_ATTRIBUTES.filter((name) => {
    const value = getAttribute(element, name);
    return value !== null && !(name === "aria-haspopup" && value.trim().toLowerCase() === "false");
  });
}

/** Archetype from native semantics and explicit role (role wins). */
function semanticArchetype(element) {
  const role = explicitRole(element);
  const evidence = [];
  let archetype = null;
  if (role && ROLE_ARCHETYPES.has(role)) {
    archetype = role;
    evidence.push({ kind: "role", value: role });
  } else if (!role || role === "generic") {
    const native = nativeArchetype(element);
    if (native) {
      archetype = native.archetype;
      evidence.push({ kind: "element", value: native.value });
    }
  }
  if (!archetype) {
    return null;
  }
  const states = presentStates(element);
  if (archetype === "button") {
    const refined = BUTTON_STATES.find(([name]) => states.includes(name));
    if (refined) {
      archetype = refined[1];
    }
  }
  for (const state of states) {
    evidence.push({ kind: "aria-state", value: state });
  }
  return { archetype, evidence };
}

// ---- Class normalization ----------------------------------------------------

const HASH_PREFIX = /^(css|sc|jsx|svelte|emotion|tw|styled|e)-([A-Za-z0-9_-]+)$/;
const CSS_MODULE_SUFFIX = /^(.+?)__[A-Za-z0-9_-]{5,}$/;
const UTILITY_WORDS = new Set([
  "flex", "grid", "block", "inline", "inline-block", "inline-flex", "inline-grid", "hidden",
  "contents", "table", "relative", "absolute", "fixed", "sticky", "static", "container",
  "truncate", "italic", "underline", "uppercase", "lowercase", "capitalize", "rounded", "shadow",
  "border", "grow", "shrink", "sr-only", "not-sr-only", "visible", "invisible", "antialiased",
  "transition", "clearfix", "row", "col", "visually-hidden",
]);
const UTILITY_PREFIX = new RegExp(
  "^-?(" +
    [
      "p[xytrblse]?", "m[xytrblse]?", "w", "h", "size", "min-w", "min-h", "max-w", "max-h",
      "gap(-[xy])?", "space-[xy]", "bg", "border(-[trblxy])?", "rounded(-[trblse]{1,2})?",
      "shadow", "font", "leading", "tracking", "z", "top", "right", "bottom", "left", "inset(-[xy])?",
      "items", "justify", "self", "place-(content|items|self)", "flex", "grid",
      "grid-(cols|rows)", "col(-(span|start|end))?", "row(-(span|start|end))?", "order", "opacity",
      "ring(-offset)?", "outline", "overflow(-[xy])?", "object", "cursor",
      "pointer-events", "transition", "duration", "ease", "delay", "animate",
      "translate-[xy]", "rotate", "scale(-[xy])?", "skew-[xy]", "origin", "fill", "stroke",
      "divide(-[xy])?", "from", "via", "to", "decoration", "underline-offset", "indent", "align",
      "whitespace", "break", "aspect", "basis", "auto-(cols|rows)", "d", "g[xy]?", "fs",
      "fw", "lh", "float", "clear", "isolation", "mix-blend", "bg-blend", "blur",
      "brightness", "contrast", "grayscale", "invert", "saturate", "sepia", "backdrop",
      "drop-shadow", "columns", "line-clamp", "u",
    ].join("|") +
    ")-.+$",
);
/**
 * Prefixes that are also common in semantic class names (`text-field`,
 * `content-card`, `list-item`) are utilities only with a known utility value.
 */
const UTILITY_VALUE = new RegExp(
  "^(" +
    [
      "text-(xs|sm|base|lg|[2-9]?xl|left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|transparent|current|inherit|black|white|muted|[a-z]+-[0-9]{2,3})",
      "content-(none|center|start|end|between|around|evenly|baseline|stretch|normal)",
      "list-(none|disc|decimal|inside|outside|image-none|unstyled|inline)",
      "select-(none|text|all|auto)",
      "box-(border|content|decoration-slice|decoration-clone)",
    ].join("|") +
    ")$",
);
const STATE_CLASS = /^(is|has|js)-/;
const STATE_WORDS = new Set([
  "active", "selected", "open", "closed", "disabled", "hidden", "visible", "show", "collapsed",
  "expanded", "current", "focus", "hover", "checked",
]);

function hasHashSegment(token) {
  return token.split(/[-_]+/).some((segment) => {
    const digits = (segment.match(/[0-9]/g) ?? []).length;
    return (
      segment.length >= 5 &&
      digits >= 2 &&
      /[A-Za-z]/.test(segment) &&
      !/^[A-Za-z]+[0-9]+$/.test(segment) &&
      !/^[0-9]+[A-Za-z]+$/.test(segment)
    );
  });
}

function isHashed(token) {
  const prefixed = HASH_PREFIX.exec(token);
  if (prefixed && (/[0-9]/.test(prefixed[2]) || /[A-Z]/.test(prefixed[2]))) {
    return true;
  }
  return hasHashSegment(token);
}

function isUtility(token) {
  if (/[[\]:!/]/.test(token)) {
    // Variants (`md:flex`), arbitrary values (`w-[200px]`), important (`!p-2`) and fractions (`w-1/2`).
    return true;
  }
  return UTILITY_WORDS.has(token) || UTILITY_PREFIX.test(token) || UTILITY_VALUE.test(token);
}

/**
 * Stable class blocks: hashed, utility and state tokens are dropped, CSS-module
 * hash suffixes and BEM modifiers are stripped, and the result is sorted.
 * Class names are case-sensitive, so case is preserved. `derived` holds blocks
 * recovered from a CSS-module class (`Name__hash`), which are not literal tokens.
 */
function classBlocks(element) {
  const blocks = new Set();
  const derived = new Set();
  for (const raw of (getAttribute(element, "class") ?? "").split(/\s+/)) {
    if (!raw) {
      continue;
    }
    const module = CSS_MODULE_SUFFIX.exec(raw);
    const fromModule = Boolean(module) && isHashed(raw.slice(module[1].length + 2));
    let token = fromModule ? module[1] : raw;
    if (isHashed(token) || isUtility(token)) {
      continue;
    }
    token = token.replace(/--.*$/, "");
    const lower = token.toLowerCase();
    if (!token || STATE_CLASS.test(lower) || STATE_WORDS.has(lower) || lower.startsWith("u-")) {
      continue;
    }
    blocks.add(token);
    if (fromModule) {
      derived.add(token);
    }
  }
  return { blocks: [...blocks].sort(), derived };
}

/** Stable class blocks of an element; see `classBlocks`. */
export function normalizedClasses(element) {
  return classBlocks(element).blocks;
}

/** Contract-compatible component name (`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`). */
function kebab(value) {
  const name = value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return /^[a-z]/.test(name) ? name : `c-${name}`;
}

const VOCABULARY = new Map([
  ["btn", "button"], ["button", "button"], ["card", "card"], ["tile", "card"],
  ["nav", "navigation"], ["navbar", "navigation"], ["navigation", "navigation"], ["menu", "menu"],
  ["modal", "dialog"], ["dialog", "dialog"], ["tabs", "tabs"], ["accordion", "accordion"],
  ["alert", "alert"], ["notification", "alert"], ["toast", "alert"], ["badge", "badge"],
  ["chip", "badge"], ["pill", "badge"], ["avatar", "avatar"], ["breadcrumb", "breadcrumb"],
  ["breadcrumbs", "breadcrumb"], ["pagination", "pagination"], ["pager", "pagination"],
  ["tooltip", "tooltip"], ["dropdown", "dropdown"], ["hero", "hero"], ["jumbotron", "hero"],
  ["carousel", "carousel"], ["spinner", "spinner"], ["loader", "spinner"], ["sidebar", "sidebar"],
  ["searchbar", "search"], ["search", "search"],
]);

/** Vocabulary match on BEM blocks only; the last matching word is the head noun. */
function vocabularyArchetype(classes) {
  for (const block of classes) {
    if (block.includes("__")) {
      continue;
    }
    const words = block
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .toLowerCase()
      .split(/[-_]+/);
    const hits = words.filter((word) => VOCABULARY.has(word));
    if (hits.length > 0) {
      return { archetype: VOCABULARY.get(hits[hits.length - 1]), className: block };
    }
  }
  return null;
}

// ---- Fingerprints -----------------------------------------------------------

function markerValues(element) {
  return MARKER_ATTRIBUTES.map((name) => [name, getAttribute(element, name)?.trim() ?? ""]).filter(([, value]) => value);
}

function childShape(element) {
  const shape = [];
  for (const child of element.children ?? []) {
    if (!child.name || child.type === "text" || child.type === "comment") {
      continue;
    }
    const role = explicitRole(child);
    const token = role ? `${child.name}[role=${role}]` : child.name;
    // Runs collapse, so lists of different lengths share a shape.
    if (shape[shape.length - 1] !== token) {
      shape.push(token);
    }
  }
  return shape;
}

function hash(value, length) {
  return createHash("sha256").update(value).digest("hex").slice(0, length);
}

function describe(element) {
  const tag = element.name;
  const role = explicitRole(element);
  const markers = markerValues(element);
  const { blocks: classes, derived } = classBlocks(element);
  const custom = isCustomElementName(tag);
  const type = tag === "input" || tag === "button" ? inputType(element) : null;
  const parts = {
    tag,
    role,
    type,
    markers: markers.map(([name, value]) => `${name}=${value}`),
    classes,
    href: tag === "a" ? getAttribute(element, "href") !== null : null,
    states: presentStates(element),
    children: childShape(element),
  };
  const stable = classes.length > 0 || markers.length > 0 || role !== null || custom;
  const signature =
    tag +
    (role ? `[role="${role}"]` : "") +
    (type ? `[type="${type}"]` : "") +
    markers.map(([name, value]) => `[${name}="${value}"]`).join("") +
    classes.map((name) => `.${name}`).join("");
  return {
    parts,
    key: stable ? signature : null,
    signature: stable ? signature : `${tag} > (${parts.children.join(", ")})`,
    fingerprint: `fp:${hash(JSON.stringify(parts), 16)}`,
    markers,
    classes,
    derived,
    custom,
  };
}

function differences(expected, actual) {
  const out = [];
  for (const aspect of ["children", "states"]) {
    if (JSON.stringify(expected[aspect]) !== JSON.stringify(actual[aspect])) {
      out.push({ aspect, expected: expected[aspect], actual: actual[aspect] });
    }
  }
  return out;
}

function buildCluster(key, entries, stable) {
  const counts = new Map();
  for (const entry of entries) {
    counts.set(entry.fingerprint, (counts.get(entry.fingerprint) ?? 0) + 1);
  }
  // Modal fingerprint: most frequent, ties broken by first occurrence.
  let modal = entries[0];
  for (const entry of entries) {
    if (counts.get(entry.fingerprint) > counts.get(modal.fingerprint)) {
      modal = entry;
    }
  }
  const majority = entries.length >= 3 && counts.get(modal.fingerprint) * 2 > entries.length;
  return {
    id: `cl:${hash(key, 12)}`,
    key: stable ? key : null,
    stable,
    signature: modal.signature,
    fingerprint: modal.fingerprint,
    size: entries.length,
    members: entries.map((entry) => entry.nodeId),
    outliers: majority
      ? entries
          .filter((entry) => entry.fingerprint !== modal.fingerprint)
          .map((entry) => ({
            nodeId: entry.nodeId,
            fingerprint: entry.fingerprint,
            differences: differences(modal.parts, entry.parts),
          }))
      : [],
  };
}

function cssString(value) {
  return `"${value.replace(/["\\]/g, "\\$&")}"`;
}

function cssIdentifier(value) {
  return value.replace(/[^A-Za-z0-9_-]/g, (char) => `\\${char}`);
}

/** Containers whose repeated child structure may represent an unnamed component. */
const GENERIC_CONTAINERS = new Set(["div", "span", "section", "article", "aside", "li", "figure"]);

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

/**
 * Pseudo-classes whose result depends only on the static tree. Everything else
 * is refused: runtime state (`:hover`, `:focus-within`, `:visited`, `:target`,
 * `:checked`) would match nothing statically and silently check nothing, and
 * css-select's text and jQuery extensions (`:contains`, `:icontains`,
 * `:button`, `:input`, `:header`) are not standard CSS.
 */
const STATIC_PSEUDOS = new Set([
  "not", "is", "where", "has", "root", "empty",
  "first-child", "last-child", "only-child", "first-of-type", "last-of-type", "only-of-type",
  "nth-child", "nth-last-child", "nth-of-type", "nth-last-of-type",
]);
const SELECTOR_LISTS = new Set(["not", "is", "where", "has"]);
const NTH_PSEUDOS = new Set(["nth-child", "nth-last-child", "nth-of-type", "nth-last-of-type"]);
const NTH_FORMULA = /^\s*(?:odd|even|[+-]?\d*n(?:\s*[+-]\s*\d+)?|[+-]?\d+)\s*$/i;
const COMBINATORS = new Set(["descendant", "child", "sibling", "adjacent"]);

/**
 * Reason a parsed selector list is not static standard CSS, or null when it is.
 * `relative` permits a leading combinator, as inside `:has()`.
 */
function staticSelectorProblem(list, relative) {
  if (list.length === 0) {
    return "selector is empty";
  }
  for (const sequence of list) {
    if (sequence.length === 0) {
      return "selector list contains an empty selector";
    }
    for (const [index, token] of sequence.entries()) {
      if (token.type === "parent" || token.type === "column-combinator") {
        return `the ${token.type} combinator is not standard CSS`;
      }
      if (COMBINATORS.has(token.type)) {
        if (index === sequence.length - 1) {
          return "selector ends with a dangling combinator";
        }
        if (index === 0 && !relative) {
          return "selector starts with a combinator";
        }
        continue;
      }
      if (token.namespace) {
        return `namespace prefix "${token.namespace}|" is not supported`;
      }
      if (token.type === "pseudo-element") {
        return `::${token.name} is a pseudo-element, which never matches a document node`;
      }
      if (token.type === "pseudo") {
        if (!STATIC_PSEUDOS.has(token.name)) {
          return `:${token.name} is not a static standard pseudo-class`;
        }
        if (SELECTOR_LISTS.has(token.name)) {
          const nested = Array.isArray(token.data) ? staticSelectorProblem(token.data, token.name === "has") : `:${token.name}() requires a selector list`;
          if (nested) {
            return nested;
          }
        } else if (NTH_PSEUDOS.has(token.name)) {
          if (typeof token.data !== "string" || !NTH_FORMULA.test(token.data)) {
            return `:${token.name}(${token.data ?? ""}) is not a supported An+B formula`;
          }
        } else if (token.data !== null) {
          return `:${token.name} does not take an argument`;
        }
      }
    }
  }
  return null;
}

/**
 * Reason a contract selector cannot be evaluated as static standard CSS, or
 * null when it can. Only accepted selectors are passed to css-select.
 * @param {string} selector
 * @returns {string | null}
 */
export function staticSelectorError(selector) {
  let list;
  try {
    list = parseSelector(selector);
  } catch (error) {
    return error.message;
  }
  return staticSelectorProblem(list, false);
}

/**
 * Match reviewed contract selectors through css-select. A selector the matcher
 * cannot evaluate is recorded as unresolved; it never matches by guesswork.
 *
 * @param {object} document
 * @param {import("./design-loader.mjs").DesignComponent[] | undefined} components
 * @returns {{ matches: Map<string, import("./design-loader.mjs").DesignComponent[]>, unresolved: UnresolvedMapping[] }}
 *   `matches` maps a node id to the entries whose selector matched it, in contract order.
 */
export function matchContractComponents(document, components) {
  const matches = new Map();
  const unresolved = [];
  for (const component of components ?? []) {
    const problem = staticSelectorError(component.selector);
    if (problem) {
      unresolved.push({ name: component.name, selector: component.selector, reason: problem });
      continue;
    }
    let nodes;
    try {
      nodes = queryAll(document, component.selector);
    } catch (error) {
      unresolved.push({ name: component.name, selector: component.selector, reason: error.message });
      continue;
    }
    for (const node of nodes) {
      const id = nodeId(node);
      if (!matches.has(id)) {
        matches.set(id, []);
      }
      matches.get(id).push(component);
    }
  }
  return { matches, unresolved };
}

/**
 * Discover component candidates, repeated structural clusters, and suggested
 * contract mappings for a static target.
 *
 * @param {import("./document-loader.mjs").TargetSnapshot} target
 * @param {import("./design-loader.mjs").DesignSnapshot} [design]
 * @returns {ComponentDiscovery}
 */
export function discoverComponents(target, design) {
  if (!target?.document) {
    throw new TypeError("discoverComponents requires a TargetSnapshot");
  }
  const { document } = target;
  const elements = walkElements(document);
  const { matches: contractMatches, unresolved } = matchContractComponents(document, design?.components);

  const described = elements.map((element) => ({ element, nodeId: nodeId(element), ...describe(element) }));

  // Stable clusters group by identity signature; structure-only clusters group
  // generic containers with no stable signal by exact fingerprint.
  const stableGroups = new Map();
  const structureGroups = new Map();
  for (const entry of described) {
    if (entry.key !== null) {
      if (!stableGroups.has(entry.key)) {
        stableGroups.set(entry.key, []);
      }
      stableGroups.get(entry.key).push(entry);
    } else if (
      GENERIC_CONTAINERS.has(entry.element.name) &&
      new Set(entry.parts.children).size >= 2 &&
      !semanticArchetype(entry.element)
    ) {
      if (!structureGroups.has(entry.fingerprint)) {
        structureGroups.set(entry.fingerprint, []);
      }
      structureGroups.get(entry.fingerprint).push(entry);
    }
  }
  const clusters = [];
  const clusterOf = new Map();
  for (const [groups, stable] of [[stableGroups, true], [structureGroups, false]]) {
    for (const [key, entries] of groups) {
      if (entries.length < 2) {
        continue;
      }
      const cluster = buildCluster(key, entries, stable);
      clusters.push(cluster);
      for (const entry of entries) {
        clusterOf.set(entry.nodeId, cluster);
      }
    }
  }
  const order = (id) => Number(id.slice(1));
  clusters.sort((a, b) => order(a.members[0]) - order(b.members[0]));

  const candidates = [];
  const byNode = new Map();
  for (const entry of described) {
    const evidence = [];
    const contract = contractMatches.get(entry.nodeId) ?? [];
    for (const component of contract) {
      evidence.push({ kind: "contract", value: component.selector });
    }
    for (const [name, value] of entry.markers) {
      evidence.push({ kind: "marker", value: `${name}=${cssString(value)}` });
    }
    if (entry.custom) {
      evidence.push({ kind: "custom-element", value: entry.element.name });
    }
    const semantic = semanticArchetype(entry.element);
    if (semantic) {
      evidence.push(...semantic.evidence);
    }
    const vocabulary = vocabularyArchetype(entry.classes);
    if (vocabulary) {
      evidence.push({ kind: "class", value: vocabulary.className });
    }
    const cluster = clusterOf.get(entry.nodeId);
    if (cluster) {
      evidence.push({ kind: "cluster", value: cluster.id });
    }

    const authoritative = contract.length > 0 || entry.markers.length > 0 || entry.custom;
    let confidence;
    if (authoritative) {
      confidence = "authoritative";
    } else if (semantic) {
      confidence = "strong";
    } else if (vocabulary && cluster?.stable) {
      confidence = "probable";
    } else if (vocabulary || cluster?.stable) {
      confidence = "weak";
    } else if (cluster) {
      confidence = "unknown";
    } else {
      continue;
    }
    const identity = authoritative ? (contract[0]?.name ?? entry.markers[0]?.[1] ?? entry.element.name) : null;
    const candidate = {
      nodeId: entry.nodeId,
      identity,
      archetype: semantic?.archetype ?? vocabulary?.archetype ?? null,
      confidence,
      evidence,
      fingerprint: entry.fingerprint,
      authoritative,
    };
    candidates.push(candidate);
    byNode.set(entry.nodeId, { candidate, entry, vocabulary });
  }

  // ---- Suggested contract mappings (never applied automatically) -----------
  const mapped = (id) => contractMatches.has(id);
  const suggestions = new Map();
  const suggest = (name, selector, archetype, confidence, clusterId) => {
    if (suggestions.has(selector)) {
      return;
    }
    let members;
    try {
      members = queryAll(document, selector).map(nodeId);
    } catch {
      return;
    }
    suggestions.set(selector, { name, selector, archetype, confidence, cluster: clusterId, matches: members.length, members });
  };
  for (const cluster of clusters) {
    if (!cluster.stable || cluster.members.every(mapped)) {
      continue;
    }
    const first = byNode.get(cluster.members[0]);
    const { entry, vocabulary, candidate } = first;
    let name;
    let selector;
    if (entry.markers.length > 0) {
      [name] = entry.markers.map(([, value]) => value);
      selector = `[${entry.markers[0][0]}=${cssString(name)}]`;
    } else if (entry.custom) {
      name = entry.element.name;
      selector = name;
    } else if (entry.classes.length > 0) {
      name = vocabulary?.className ?? entry.classes[0];
      // A CSS-module block is not a literal class token; match its stable prefix instead.
      selector = entry.derived.has(name) ? `[class*=${cssString(`${name}__`)}]` : `.${cssIdentifier(name)}`;
    } else {
      name = entry.parts.role;
      selector = `[role=${cssString(name)}]`;
    }
    suggest(kebab(name), selector, candidate.archetype, candidate.confidence, cluster.id);
  }
  for (const { candidate, entry } of byNode.values()) {
    if (!candidate.authoritative || mapped(candidate.nodeId) || clusterOf.get(candidate.nodeId)?.stable) {
      continue;
    }
    const selector = entry.markers.length > 0 ? `[${entry.markers[0][0]}=${cssString(entry.markers[0][1])}]` : entry.element.name;
    suggest(kebab(candidate.identity), selector, candidate.archetype, candidate.confidence, null);
  }

  return deepFreeze({
    candidates,
    clusters,
    suggestions: [...suggestions.values()].sort((a, b) => (a.selector < b.selector ? -1 : a.selector > b.selector ? 1 : 0)),
    unresolved,
  });
}
