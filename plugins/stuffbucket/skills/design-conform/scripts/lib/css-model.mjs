import postcss from "postcss";

/**
 * Source span; see dom-utils. Lines and columns are 1-based, `end` is exclusive,
 * offsets index the BOM-stripped source text.
 * @typedef {{ line: number, column: number, offset: number }} SourcePoint
 * @typedef {{ file: string | null, start: SourcePoint, end: SourcePoint }} SourceSpan
 *
 * @typedef {{ name: string, params: string, source: SourceSpan }} AtRuleContext
 * @typedef {{
 *   prop: string, value: string, important: boolean, custom: boolean,
 *   selector: string | null, context: AtRuleContext[], order: number, source: SourceSpan
 * }} Declaration
 * @typedef {{
 *   name: string, params: string, hasBlock: boolean,
 *   context: AtRuleContext[], source: SourceSpan
 * }} AtRule
 * @typedef {{ selector: string, context: AtRuleContext[], source: SourceSpan }} Rule
 * @typedef {{ severity: string, code: string, message: string, source: SourceSpan | null }} Diagnostic
 * @typedef {{
 *   id: string, source: string | null, text: string, bom: boolean, parsed: boolean,
 *   root: import("postcss").Root | null, declarations: Declaration[], rules: Rule[],
 *   atRules: AtRule[], diagnostics: Diagnostic[]
 * }} StylesheetModel
 */

/**
 * The parser's reason without echoed input. PostCSS quotes the offending
 * token in "Unknown word <token>"; when a supplied file is not CSS (a dotenv
 * file, say) that token can be a secret, so only the line and column locate it.
 */
function parseErrorMessage(error) {
  const reason = String(error?.reason ?? error?.message ?? "CSS syntax error");
  return /^Unknown word\b/.test(reason) ? "Unknown word" : reason;
}

/**
 * Parse CSS text into a `StylesheetModel`. Never throws on malformed CSS: a
 * syntax error yields `parsed: false` with a `css-parse-error` diagnostic.
 *
 * `offset` positions the text inside a larger file (an inline `<style>`
 * element): every span is then reported in that file's coordinates.
 *
 * @param {{ id: string, text: string, source?: string | null,
 *           offset?: SourcePoint | null }} input
 * @returns {StylesheetModel}
 */
export function parseStylesheet({ id, text, source = null, offset = null }) {
  const bom = text.charCodeAt(0) === 0xfeff;
  const body = bom ? text.slice(1) : text;

  // postcss columns are inclusive but its offsets are already exclusive at `end`.
  const place = (point, endOfNode) => {
    const line = point.line;
    const column = point.column + (endOfNode ? 1 : 0);
    const at = point.offset;
    if (!offset) {
      return { line, column, offset: at };
    }
    return {
      line: line + offset.line - 1,
      column: line === 1 ? column + offset.column - 1 : column,
      offset: at + offset.offset,
    };
  };
  const spanOf = (node) => {
    const start = node.source?.start;
    if (!start) {
      return null;
    }
    const end = node.source.end ?? start;
    return { file: source, start: place(start, false), end: place(end, true) };
  };

  const model = {
    id,
    source,
    text: body,
    bom,
    parsed: true,
    root: null,
    declarations: [],
    rules: [],
    atRules: [],
    diagnostics: [],
  };

  let root;
  try {
    root = postcss.parse(body, { from: source ?? undefined });
  } catch (error) {
    const start = { line: error.line ?? 1, column: error.column ?? 1, offset: 0 };
    model.parsed = false;
    model.diagnostics.push({
      severity: "error",
      code: "css-parse-error",
      message: parseErrorMessage(error),
      source: { file: source, start: place(start, false), end: place(start, false) },
    });
    return model;
  }
  model.root = root;

  const contextOf = (node) => {
    const chain = [];
    for (let parent = node.parent; parent && parent.type !== "root"; parent = parent.parent) {
      if (parent.type === "atrule") {
        chain.unshift({ name: parent.name.toLowerCase(), params: parent.params, source: spanOf(parent) });
      }
    }
    return chain;
  };
  const selectorOf = (node) => {
    for (let parent = node.parent; parent && parent.type !== "root"; parent = parent.parent) {
      if (parent.type === "rule") {
        return parent.selector;
      }
    }
    return null;
  };

  root.walk((node) => {
    if (node.type === "decl") {
      model.declarations.push({
        prop: node.prop,
        value: node.value.trim(),
        important: Boolean(node.important),
        custom: node.prop.startsWith("--"),
        selector: selectorOf(node),
        context: contextOf(node),
        order: model.declarations.length,
        source: spanOf(node),
      });
    } else if (node.type === "rule") {
      model.rules.push({ selector: node.selector, context: contextOf(node), source: spanOf(node) });
    } else if (node.type === "atrule") {
      model.atRules.push({
        name: node.name.toLowerCase(),
        params: node.params,
        hasBlock: node.nodes !== undefined,
        context: contextOf(node),
        source: spanOf(node),
      });
    }
  });

  return model;
}

/**
 * @typedef {Declaration & { inline: true, nodeId: string | null, element: string }} InlineDeclaration
 * @typedef {{
 *   id: string, kind: "style-attribute", source: string | null, text: string,
 *   nodeId: string | null, element: string, selector: string | null, span: SourceSpan | null,
 *   parsed: boolean, conditions: null, atRules: [], rules: [],
 *   declarations: InlineDeclaration[], diagnostics: Diagnostic[]
 * }} StyleAttributeModel
 */

/**
 * Parse an element's `style` attribute (a declaration list) once, keeping the
 * element's node id, a selector path standing in for the element, and spans in
 * file coordinates. Never throws; malformed text yields `parsed: false`.
 *
 * @param {{ id: string, text: string, source?: string | null, offset?: SourcePoint | null,
 *           nodeId: string | null, element: string, selector: string | null,
 *           span?: SourceSpan | null }} input
 * @returns {StyleAttributeModel}
 */
export function parseStyleAttribute({ id, text, source = null, offset = null, nodeId, element, selector, span = null }) {
  const sheet = parseStylesheet({ id, text, source, offset });
  const declarations = sheet.declarations
    // A declaration list cannot contain rules or at-rules; ignore anything nested.
    .filter((declaration) => declaration.selector === null && declaration.context.length === 0)
    .map((declaration, order) => ({ ...declaration, order, selector, inline: true, nodeId, element }));
  return {
    id,
    kind: "style-attribute",
    source,
    text: sheet.text,
    nodeId,
    element,
    selector,
    span,
    parsed: sheet.parsed,
    conditions: null,
    atRules: [],
    rules: [],
    declarations,
    diagnostics: sheet.diagnostics,
  };
}

function skipString(text, index) {
  const quote = text[index];
  let i = index + 1;
  while (i < text.length && text[i] !== quote) {
    i += text[i] === "\\" ? 2 : 1;
  }
  return i;
}

/** Index of the `)` closing the `(` at `index`, or -1. Honors quoted strings. */
function matchParen(text, index) {
  let depth = 0;
  for (let i = index; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = skipString(text, i);
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Parse the prelude of an `@import` rule:
 * `<url> [layer[(name)]] [supports(...)] [media-query-list]`.
 * @param {string} params
 * @returns {{ href: string, media: string | null, supports: string | null, layer: string | null } | null}
 *   null when no URL can be read.
 */
export function parseImportParams(params) {
  const text = params.trim();
  let href;
  let rest;
  if (/^url\(/i.test(text)) {
    const close = matchParen(text, 3);
    if (close < 0) {
      return null;
    }
    href = text.slice(4, close).trim();
    rest = text.slice(close + 1);
  } else if (text[0] === '"' || text[0] === "'") {
    const close = skipString(text, 0);
    if (close >= text.length) {
      return null;
    }
    href = text.slice(0, close + 1);
    rest = text.slice(close + 1);
  } else {
    return null;
  }
  if (href[0] === '"' || href[0] === "'") {
    href = href.slice(1, href[href.length - 1] === href[0] ? -1 : undefined);
  }
  if (!href) {
    return null;
  }

  let layer = null;
  let supports = null;
  let remaining = rest.trim();
  for (;;) {
    const functional = /^(layer|supports)\(/i.exec(remaining);
    if (functional) {
      const open = functional[0].length - 1;
      const close = matchParen(remaining, open);
      if (close < 0) {
        break;
      }
      const inner = remaining.slice(open + 1, close).trim();
      if (functional[1].toLowerCase() === "layer") {
        layer = inner;
      } else {
        supports = inner;
      }
      remaining = remaining.slice(close + 1).trim();
    } else if (/^layer(\s|$)/i.test(remaining)) {
      layer = "";
      remaining = remaining.slice(5).trim();
    } else {
      break;
    }
  }
  return { href, media: remaining || null, supports, layer };
}
