import {
  isFunctionNode,
  isSimpleBlockNode,
  isTokenNode,
  isWhiteSpaceOrCommentNode,
  parseListOfComponentValues,
} from "@csstools/css-parser-algorithms";
import { isTokenComma, isTokenIdent, tokenize } from "@csstools/css-tokenizer";
import { parse as parseSelector, stringify as stringifySelector } from "css-what";

/**
 * Bounded custom-property resolver.
 *
 * Resolves custom properties only where the answer is deterministic from
 * static source: `:root` rules, configured theme selectors, the selected
 * `prefers-color-scheme` branches, source order, `!important`, and nested
 * `var()` fallbacks. It does not implement a browser cascade. Element-scoped
 * declarations, selectors that might match the root element, cascade layers,
 * `@supports`, `@container`, unsupported media features, `@property`
 * registrations, and incomplete stylesheet inputs make a result `unsupported`
 * instead of guessing.
 *
 * Every value is tokenized with `@csstools/css-tokenizer` and parsed with
 * `@csstools/css-parser-algorithms`; no browser API is used.
 *
 * @typedef {"light" | "dark"} Scheme
 * @typedef {{ file: string | null, line: number | null, column: number | null }} SourcePoint
 * @typedef {"yes" | "maybe" | "no"} Applicability
 * @typedef {{ state: Applicability, reason: string | null }} SchemeApplicability
 *
 * @typedef {object} TokenDeclaration
 * @property {string} name
 * @property {string} value Authored value.
 * @property {boolean} important
 * @property {string | null} selector
 * @property {{ kind: "root" | "theme" | "root-capable" | "descendant", text: string,
 *   specificity: number[] | null, schemes: Scheme[] }[]} scopes
 * @property {Record<string, SchemeApplicability>} applicability
 * @property {number} sheetIndex
 * @property {number} order
 * @property {SourcePoint} source
 *
 * @typedef {object} TokenGraph
 * @property {Scheme[]} schemes
 * @property {string[]} patterns
 * @property {TokenDeclaration[]} declarations Every custom-property declaration, in source order.
 * @property {Set<string>} registered Names registered through `@property`.
 *
 * @typedef {object} Resolution
 * @property {"resolved" | "missing" | "cycle" | "unsupported"} status
 * @property {string | null} value Fully substituted value when resolved.
 * @property {{ name: string, value: string, source: SourcePoint }[]} chain
 *   Tokens whose values were substituted, depth-first from the requested token.
 * @property {SourcePoint | null} source Winning declaration of the requested token.
 * @property {string | null} reason Why the result is not resolved.
 * @property {string[]} missing Undeclared names referenced without a fallback.
 * @property {string[]} cycleRefs Cyclic names referenced without a fallback.
 * @property {string[]} cycle Members of the offending reference cycle.
 * @property {boolean} malformed A `var()` in the value is syntactically invalid.
 */

export const SCHEMES = Object.freeze(["light", "dark"]);

/** At-rules whose blocks hold descriptors, not property declarations. */
const DESCRIPTOR_AT_RULES = new Set([
  "font-face",
  "property",
  "counter-style",
  "page",
  "font-feature-values",
  "font-palette-values",
  "view-transition",
]);
const MAX_VALUE_LENGTH = 65536;
const ROOT_SPECIFICITY = Object.freeze([0, 1, 0]);
const COMBINATORS = new Set(["descendant", "child", "parent", "sibling", "adjacent", "column-combinator"]);

// ---- Values -----------------------------------------------------------------

/** Parse a declaration value into CSSTools component values. */
export function parseValue(text) {
  return parseListOfComponentValues(tokenize({ css: String(text) }));
}

const isVarFunction = (node) => isFunctionNode(node) && node.getName().toLowerCase() === "var";

/**
 * Read a `var()` function node.
 * @returns {{ malformed: true } | { malformed: false, name: string, fallback: object[] | null }}
 */
export function readVar(node) {
  const args = node.value;
  let index = 0;
  const skipSpace = () => {
    while (index < args.length && isWhiteSpaceOrCommentNode(args[index])) index += 1;
  };
  skipSpace();
  const first = args[index];
  if (!first || !isTokenNode(first) || !isTokenIdent(first.value) || !first.value[4].value.startsWith("--")) {
    return { malformed: true };
  }
  const name = first.value[4].value;
  index += 1;
  skipSpace();
  if (index >= args.length) {
    return { malformed: false, name, fallback: null };
  }
  const comma = args[index];
  if (!isTokenNode(comma) || !isTokenComma(comma.value)) {
    return { malformed: true };
  }
  return { malformed: false, name, fallback: args.slice(index + 1) };
}

/**
 * Every `var()` reference in a value, including references inside fallbacks.
 * @returns {{ name: string | null, hasFallback: boolean, malformed: boolean }[]}
 */
export function findVarReferences(text) {
  const found = [];
  const visit = (nodes) => {
    for (const node of nodes) {
      if (isVarFunction(node)) {
        const ref = readVar(node);
        if (ref.malformed) {
          found.push({ name: null, hasFallback: false, malformed: true });
          continue;
        }
        found.push({ name: ref.name, hasFallback: ref.fallback !== null, malformed: false });
        if (ref.fallback) visit(ref.fallback);
      } else if (isFunctionNode(node) || isSimpleBlockNode(node)) {
        visit(node.value);
      }
    }
  };
  visit(parseValue(text));
  return found;
}

/**
 * Substitute `var()` references using `lookup(name) -> Resolution-like`.
 * A reference that is guaranteed invalid (missing or cyclic) uses its
 * fallback; an unsupported reference, or one without a fallback, is recorded.
 */
function substitute(text, lookup) {
  const acc = { used: [], failures: [], malformed: false, oversize: false };
  const run = (nodes) => {
    let out = "";
    for (const node of nodes) {
      if (isVarFunction(node)) {
        const ref = readVar(node);
        if (ref.malformed) {
          acc.malformed = true;
          out += node.toString();
          continue;
        }
        const hit = lookup(ref.name);
        if (hit.status === "resolved") {
          acc.used.push(ref.name);
          out += hit.value;
        } else if (ref.fallback !== null && (hit.status === "missing" || hit.status === "cycle")) {
          // Only a guaranteed-invalid reference uses its fallback. An unsupported
          // reference may well be valid at runtime, so the fallback proves nothing.
          out += run(ref.fallback).trim();
        } else {
          acc.failures.push({ name: ref.name, hit });
          out += node.toString();
        }
      } else if (isFunctionNode(node)) {
        out += `${node.name[1]}${run(node.value)}${node.endToken?.[1] ?? ""}`;
      } else if (isSimpleBlockNode(node)) {
        out += `${node.startToken[1]}${run(node.value)}${node.endToken?.[1] ?? ""}`;
      } else {
        out += node.toString();
      }
      if (out.length > MAX_VALUE_LENGTH) {
        acc.oversize = true;
        return out;
      }
    }
    return out;
  };
  const value = run(parseValue(text)).trim();
  return { value, ...acc };
}

/** Fold substitution output into a Resolution (without chain/source). */
function settle(result) {
  const base = { value: null, reason: null, missing: [], cycleRefs: [], cycle: [], malformed: result.malformed, used: result.used };
  if (result.malformed) {
    return { ...base, status: "unsupported", reason: "malformed var() reference" };
  }
  if (result.oversize) {
    return { ...base, status: "unsupported", reason: `substituted value exceeds ${MAX_VALUE_LENGTH} characters` };
  }
  if (result.failures.length === 0) {
    return { ...base, status: "resolved", value: result.value };
  }
  const cyclic = result.failures.filter(({ hit }) => hit.status === "cycle");
  const missing = result.failures.filter(({ hit }) => hit.status === "missing");
  const direct = (list) => list.filter(({ hit }) => hit.direct).map(({ name }) => name);
  const because = ({ name, hit }) => (hit.direct ? hit.reason : `${name} cannot be resolved (${hit.reason})`);
  if (cyclic.length > 0) {
    return {
      ...base,
      status: "cycle",
      reason: because(cyclic[0]),
      cycleRefs: direct(cyclic),
      cycle: cyclic[0].hit.cycle ?? [],
    };
  }
  if (missing.length > 0) {
    return {
      ...base,
      status: "missing",
      reason: because(missing[0]),
      missing: direct(missing),
    };
  }
  const first = result.failures[0];
  return { ...base, status: "unsupported", reason: first.hit.reason ?? `${first.name} cannot be resolved statically` };
}

// ---- Conditions -------------------------------------------------------------

const RANK = { no: 0, maybe: 1, yes: 2 };
const lesser = (a, b) => (RANK[a.state] <= RANK[b.state] ? a : b);
const greater = (a, b) => (RANK[a.state] >= RANK[b.state] ? a : b);

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

/** Applicability of one media query (no commas) to a screen in `scheme`. */
function evaluateMediaQuery(query, scheme) {
  const text = query.toLowerCase().replace(/\s+/g, " ").trim();
  const maybe = (why) => ({ state: "maybe", reason: `unsupported media condition "${query}"${why ? ` (${why})` : ""}` });
  if (text === "") return { state: "yes", reason: null };
  if (/^not\b/.test(text)) return maybe("negation");
  let rest = text;
  const typed = /^(?:only )?([a-z-]+)(?: and (.*))?$/.exec(text);
  if (typed && !text.startsWith("(")) {
    if (!["all", "screen"].includes(typed[1])) return { state: "no", reason: null };
    rest = typed[2] ?? "";
  }
  if (rest === "") return { state: "yes", reason: null };
  const features = [];
  const remainder = rest.replace(/\(([^()]*)\)/g, (_, feature) => {
    features.push(feature.trim());
    return " ";
  });
  if (features.length === 0 || remainder.replace(/\band\b/g, "").trim() !== "") {
    return maybe("unsupported syntax");
  }
  let outcome = { state: "yes", reason: null };
  for (const feature of features) {
    const colorScheme = /^prefers-color-scheme(?:\s*:\s*([a-z-]+))?$/.exec(feature);
    if (colorScheme) {
      if (colorScheme[1] && colorScheme[1] !== scheme) return { state: "no", reason: null };
      continue;
    }
    outcome = lesser(outcome, maybe(`(${feature})`));
  }
  return outcome;
}

/** Applicability of a media query list. */
export function evaluateMedia(params, scheme) {
  if (params === null || params === undefined || String(params).trim() === "") {
    return { state: "yes", reason: null };
  }
  return splitTopLevel(String(params), ",")
    .map((query) => evaluateMediaQuery(query, scheme))
    .reduce(greater, { state: "no", reason: null });
}

function evaluateAtRule({ name, params }, scheme) {
  switch (name) {
    case "media":
      return evaluateMedia(params, scheme);
    case "supports":
      return { state: "maybe", reason: `@supports ${params} is not evaluated` };
    case "layer":
      return { state: "maybe", reason: `cascade layer ${params || "(anonymous)"} is not resolved` };
    case "container":
      return { state: "maybe", reason: `container query ${params} is not evaluated` };
    case "starting-style":
      return { state: "no", reason: null };
    default:
      return { state: "maybe", reason: `@${name} ${params} is not evaluated`.trim() };
  }
}

/** True when the declaration sits in a descriptor block (e.g. `@font-face`). */
export function isDescriptor(declaration) {
  return (declaration.context ?? []).some((rule) => DESCRIPTOR_AT_RULES.has(rule.name));
}

/**
 * Applicability of a declaration in each scheme, combining the stylesheet's
 * own conditions (link/import media, supports, layer), its theme restriction,
 * and the at-rule context chain.
 * @returns {Record<string, SchemeApplicability>}
 */
export function declarationApplicability(sheet, declaration, schemes) {
  const result = {};
  for (const scheme of schemes) {
    let outcome = { state: "yes", reason: null };
    if (Array.isArray(sheet.themes) && !sheet.themes.includes(scheme)) {
      outcome = { state: "no", reason: null };
    }
    const conditions = sheet.conditions ?? {};
    if (conditions.media) outcome = lesser(outcome, evaluateMedia(conditions.media, scheme));
    if (conditions.supports) outcome = lesser(outcome, { state: "maybe", reason: `stylesheet @supports ${conditions.supports} is not evaluated` });
    if (conditions.layer !== null && conditions.layer !== undefined) {
      outcome = lesser(outcome, { state: "maybe", reason: `stylesheet cascade layer ${conditions.layer || "(anonymous)"} is not resolved` });
    }
    for (const rule of declaration.context ?? []) {
      outcome = lesser(outcome, evaluateAtRule(rule, scheme));
    }
    result[scheme] = outcome;
  }
  return result;
}

// ---- Selectors --------------------------------------------------------------

function specificityOf(tokens) {
  const counts = [0, 0, 0];
  for (const token of tokens) {
    if (token.type === "attribute") {
      counts[token.name === "id" && token.action === "equals" && token.ignoreCase === "quirks" ? 0 : 1] += 1;
    } else if (token.type === "pseudo") {
      if (token.data !== null) return null;
      counts[1] += 1;
    } else if (token.type === "tag" || token.type === "pseudo-element") {
      counts[2] += 1;
    }
  }
  return counts;
}

const compareSpecificity = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function normalizeSelector(text) {
  try {
    return parseSelector(text).map((tokens) => stringifySelector([tokens]));
  } catch {
    return null;
  }
}

/** Configured theme selectors keyed by normalized selector text. */
function themeIndex(themes) {
  const index = new Map();
  for (const [scheme, selectors] of Object.entries(themes ?? {})) {
    for (const selector of selectors ?? []) {
      for (const normalized of normalizeSelector(selector) ?? []) {
        if (!index.has(normalized)) index.set(normalized, []);
        index.get(normalized).push(scheme);
      }
    }
  }
  return index;
}

/** Classify each complex selector in a declaration's selector list. */
function classifySelector(selector, themes) {
  if (selector === null) {
    return [{ kind: "root-capable", text: "(no selector)", specificity: null, schemes: [] }];
  }
  let parsed;
  try {
    parsed = parseSelector(selector);
  } catch {
    return [{ kind: "root-capable", text: selector, specificity: null, schemes: [] }];
  }
  return parsed.map((tokens) => {
    const text = stringifySelector([tokens]);
    if (tokens.length === 1 && tokens[0].type === "pseudo" && tokens[0].name === "root" && tokens[0].data === null) {
      return { kind: "root", text, specificity: [...ROOT_SPECIFICITY], schemes: [] };
    }
    if (themes.has(text)) {
      return { kind: "theme", text, specificity: specificityOf(tokens), schemes: themes.get(text) };
    }
    const descendant = tokens.some(
      (token) => COMBINATORS.has(token.type) || token.type === "pseudo-element" || (token.type === "tag" && token.name !== "html"),
    );
    return { kind: descendant ? "descendant" : "root-capable", text, specificity: null, schemes: [] };
  });
}

/**
 * A `style` attribute applies to exactly its element: element-scoped, except
 * on `<html>`, where it overrides root values without being a `:root` rule.
 */
function inlineScopes(declaration) {
  const text = `style attribute on <${declaration.element}>`;
  return [{ kind: declaration.element === "html" ? "root-capable" : "descendant", text, specificity: null, schemes: [] }];
}

// ---- Graph ------------------------------------------------------------------

/** `{ file, line, column }` provenance of a declaration (1-based, null when unknown). */
export function sourcePoint(declaration, sheet) {
  const start = declaration.source?.start;
  return {
    file: declaration.source?.file ?? sheet.source ?? null,
    line: start?.line ?? null,
    column: start?.column ?? null,
  };
}

/** Escape a token-name glob such as `--color-*` into a RegExp. */
function patternRegExp(pattern) {
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
}

/** True when `name` matches any `--prefix-*` style token pattern. */
export function matchesTokenPattern(name, patterns) {
  return (patterns ?? []).some((pattern) => patternRegExp(pattern).test(name));
}

/** Iterative Tarjan: strongly connected components, dependencies first. */
function stronglyConnected(nodes, edgesOf) {
  let counter = 0;
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];
  const open = (node, work) => {
    index.set(node, counter);
    low.set(node, counter);
    counter += 1;
    stack.push(node);
    onStack.add(node);
    work.push([node, 0]);
  };
  for (const start of nodes) {
    if (index.has(start)) continue;
    const work = [];
    open(start, work);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const [node, position] = frame;
      const edges = edgesOf(node);
      if (position < edges.length) {
        frame[1] += 1;
        const next = edges[position];
        if (!index.has(next)) open(next, work);
        else if (onStack.has(next)) low.set(node, Math.min(low.get(node), index.get(next)));
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent), low.get(node)));
      }
      if (low.get(node) === index.get(node)) {
        const component = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.push(member);
        } while (member !== node);
        components.push(component);
      }
    }
  }
  return components;
}

/**
 * Collect the bounded custom-property graph of a set of stylesheets.
 *
 * @param {object[]} stylesheets StylesheetModel-like objects in cascade order.
 *   Optional per-sheet `conditions` ({ media, supports, layer }) and `themes`
 *   (schemes the sheet is restricted to) are honored.
 * @param {{ schemes?: Scheme[], themes?: Partial<Record<Scheme, string[]>>,
 *   patterns?: string[], unavailable?: { href?: string, resolved?: string,
 *   conditions?: object | null }[] }} [options]
 *   `themes` maps a scheme to selectors that apply at the root element in that
 *   scheme (e.g. `{ dark: [':root[data-theme="dark"]'] }`). `unavailable`
 *   lists stylesheets that could not be loaded; any that may apply to a
 *   scheme make that scheme's results unsupported.
 * @returns {TokenGraph}
 */
export function collectRootTokens(stylesheets, { schemes = SCHEMES, themes = {}, patterns = [], unavailable = [] } = {}) {
  const selected = [...schemes];
  const themeSelectors = themeIndex(themes);
  const declarations = [];
  const registered = new Set();

  stylesheets.forEach((sheet, sheetIndex) => {
    for (const atRule of sheet.atRules ?? []) {
      if (atRule.name === "property" && atRule.params.trim().startsWith("--")) {
        registered.add(atRule.params.trim());
      }
    }
    for (const declaration of sheet.declarations ?? []) {
      if (!declaration.custom || isDescriptor(declaration)) continue;
      declarations.push({
        name: declaration.prop,
        value: declaration.value,
        important: declaration.important,
        selector: declaration.selector,
        scopes: declaration.inline ? inlineScopes(declaration) : classifySelector(declaration.selector, themeSelectors),
        applicability: declarationApplicability(sheet, declaration, selected),
        sheetIndex,
        order: declaration.order,
        source: sourcePoint(declaration, sheet),
        declaration,
        sheet,
      });
    }
  });

  const incomplete = new Map(selected.map((scheme) => [scheme, []]));
  for (const entry of unavailable) {
    for (const scheme of selected) {
      const applies = declarationApplicability({ conditions: entry.conditions ?? null }, { context: [] }, [scheme])[scheme];
      if (applies.state !== "no") {
        incomplete.get(scheme).push(`incomplete input: stylesheet ${entry.resolved ?? entry.href ?? "(unknown)"} is unavailable`);
      }
    }
  }

  const roots = new Map();
  const scoped = new Map();
  for (const scheme of selected) {
    const entries = new Map();
    const scopedNames = new Map();
    for (const record of declarations) {
      const applies = record.applicability[scheme];
      if (applies.state === "no") continue;
      for (const scope of record.scopes) {
        if (scope.kind === "descendant" || scope.kind === "root-capable") {
          if (!scopedNames.has(record.name)) scopedNames.set(record.name, scope.text);
        }
        const atRoot = scope.kind === "root" || scope.kind === "root-capable" || (scope.kind === "theme" && scope.schemes.includes(scheme));
        if (!atRoot) continue;
        if (!entries.has(record.name)) entries.set(record.name, { name: record.name, candidates: [], problems: [] });
        const entry = entries.get(record.name);
        entry.candidates.push({ record, scope });
        if (applies.state === "maybe") entry.problems.push(applies.reason);
        if (scope.kind === "root-capable") entry.problems.push(`selector "${scope.text}" may match the root element`);
        if (scope.kind === "theme" && scope.specificity === null) {
          entry.problems.push(`theme selector "${scope.text}" has unsupported specificity`);
        }
      }
    }
    for (const entry of entries.values()) {
      if (registered.has(entry.name)) entry.problems.push(`${entry.name} is registered with @property`);
      if (entry.problems.length > 0) {
        entry.winner = null;
        continue;
      }
      entry.winner = entry.candidates.reduce((best, candidate) => {
        if (!best) return candidate;
        const a = best.record;
        const b = candidate.record;
        if (a.important !== b.important) return b.important ? candidate : best;
        const bySpecificity = compareSpecificity(candidate.scope.specificity, best.scope.specificity);
        if (bySpecificity !== 0) return bySpecificity > 0 ? candidate : best;
        if (a.sheetIndex !== b.sheetIndex) return b.sheetIndex > a.sheetIndex ? candidate : best;
        return b.order >= a.order ? candidate : best;
      }, null).record;
    }
    roots.set(scheme, entries);
    scoped.set(scheme, scopedNames);
  }

  const graph = {
    schemes: selected,
    patterns: [...patterns],
    declarations,
    registered,
    incomplete,
    roots,
    scoped,
    resolved: new Map(),
  };
  for (const scheme of selected) {
    graph.resolved.set(scheme, resolveScheme(graph, scheme));
  }
  return graph;
}

/** Root-level lookup for a name with no root entry. */
function absentAtRoot(graph, scheme, name) {
  if (graph.scoped.get(scheme).has(name)) {
    return {
      status: "unsupported",
      reason: `${name} is only element-scoped (${graph.scoped.get(scheme).get(name)})`,
      direct: false,
    };
  }
  if (graph.registered.has(name)) {
    return { status: "unsupported", reason: `${name} is registered with @property`, direct: false };
  }
  return { status: "missing", reason: `${name} is not defined`, direct: true };
}

function resolveScheme(graph, scheme) {
  const entries = graph.roots.get(scheme);
  const memo = new Map();
  const edges = new Map();
  for (const [name, entry] of entries) {
    if (!entry.winner) continue;
    // Edges to every root entry, including unsupported ones, so a dependency is
    // always settled (possibly as unsupported) before anything that references it.
    const targets = findVarReferences(entry.winner.value)
      .map((ref) => ref.name)
      .filter((target) => target !== null && entries.has(target));
    edges.set(name, [...new Set(targets)]);
  }
  const lookup = (name) => memo.get(name) ?? absentAtRoot(graph, scheme, name);
  for (const component of stronglyConnected([...entries.keys()], (name) => edges.get(name) ?? [])) {
    const [only] = component;
    if (component.length > 1 || (edges.get(only) ?? []).includes(only)) {
      const members = [...component].sort();
      for (const name of component) {
        memo.set(name, {
          status: "cycle",
          value: null,
          reason: `${name} is in a reference cycle (${members.join(" -> ")})`,
          missing: [],
          cycleRefs: [],
          cycle: members,
          malformed: false,
          used: [],
          direct: true,
          winner: entries.get(name).winner,
        });
      }
      continue;
    }
    const entry = entries.get(only);
    if (!entry.winner) {
      memo.set(only, {
        status: "unsupported",
        value: null,
        reason: entry.problems[0],
        missing: [],
        cycleRefs: [],
        cycle: [],
        malformed: false,
        used: [],
        direct: false,
        winner: null,
      });
      continue;
    }
    memo.set(only, { ...settle(substitute(entry.winner.value, lookup)), direct: false, winner: entry.winner });
  }
  return memo;
}

/** Depth-first chain of substituted tokens, iterative to survive long alias chains. */
function chainFrom(memo, names) {
  const chain = [];
  const seen = new Set();
  const stack = [...names].reverse();
  while (stack.length > 0) {
    const name = stack.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const record = memo.get(name);
    if (!record?.winner) continue;
    chain.push({ name, value: record.winner.value, source: record.winner.source });
    for (let index = record.used.length - 1; index >= 0; index -= 1) {
      stack.push(record.used[index]);
    }
  }
  return chain;
}

function unsupported(reason) {
  return { status: "unsupported", value: null, chain: [], source: null, reason, missing: [], cycleRefs: [], cycle: [], malformed: false };
}

function schemeGuard(graph, scheme) {
  if (!graph.schemes.includes(scheme)) return unsupported(`scheme ${scheme} was not selected`);
  const incomplete = graph.incomplete.get(scheme);
  return incomplete.length > 0 ? unsupported(incomplete[0]) : null;
}

/**
 * Resolve a custom property's computed value at the root element.
 * @returns {Resolution}
 */
export function resolveToken(graph, name, scheme) {
  const guard = schemeGuard(graph, scheme);
  if (guard) return guard;
  const memo = graph.resolved.get(scheme);
  const record = memo.get(name);
  if (!record) {
    const absent = absentAtRoot(graph, scheme, name);
    return { ...unsupported(absent.reason), status: absent.status, missing: absent.status === "missing" ? [name] : [] };
  }
  return {
    status: record.status,
    value: record.value,
    chain: chainFrom(memo, [name]),
    source: record.winner?.source ?? null,
    reason: record.reason,
    missing: record.missing,
    cycleRefs: record.cycleRefs,
    cycle: record.cycle,
    malformed: record.malformed,
  };
}

/**
 * Resolve an arbitrary value. With `at: "element"` (default) the value is
 * evaluated on an arbitrary element, so any directly referenced name that has
 * element-scoped declarations is unsupported. With `at: "root"` it is
 * evaluated on the root element.
 * @returns {Resolution}
 */
export function resolveValue(graph, value, scheme, { at = "element" } = {}) {
  const guard = schemeGuard(graph, scheme);
  if (guard) return guard;
  const memo = graph.resolved.get(scheme);
  const scopedNames = graph.scoped.get(scheme);
  const lookup = (name) => {
    if (at === "element" && scopedNames.has(name)) {
      return { status: "unsupported", reason: `${name} is redefined in element scope (${scopedNames.get(name)})`, direct: false };
    }
    const record = memo.get(name);
    if (!record) return absentAtRoot(graph, scheme, name);
    return { ...record, direct: record.status === "cycle" ? record.cycle.includes(name) : false };
  };
  const settled = settle(substitute(value, lookup));
  return {
    status: settled.status,
    value: settled.value,
    chain: chainFrom(memo, settled.used),
    source: null,
    reason: settled.reason,
    missing: settled.missing,
    cycleRefs: settled.cycleRefs,
    cycle: settled.cycle,
    malformed: settled.malformed,
  };
}

/** Names with a root-level entry in `scheme` (declared at :root or a theme selector). */
export function rootTokenNames(graph, scheme) {
  return [...(graph.roots.get(scheme)?.keys() ?? [])];
}

/** The winning declaration record for `name` at the root in `scheme`, or null. */
export function rootWinner(graph, name, scheme) {
  return graph.roots.get(scheme)?.get(name)?.winner ?? null;
}

/**
 * Names declared in `scheme` only under element (descendant) scopes, never at
 * the root, each with its first such declaration record. Their root value is
 * unknown statically; `resolveToken` reports them `unsupported`.
 * @returns {{ name: string, record: TokenDeclaration }[]}
 */
export function scopedOnlyTokens(graph, scheme) {
  const roots = graph.roots.get(scheme);
  const scoped = graph.scoped.get(scheme);
  if (!roots || !scoped) return [];
  return [...scoped.keys()]
    .filter((name) => !roots.has(name))
    .map((name) => ({
      name,
      record: graph.declarations.find((record) => record.name === name && record.applicability[scheme].state !== "no"),
    }))
    .filter((entry) => entry.record);
}
