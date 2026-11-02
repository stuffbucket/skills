import { selectAll } from "css-select";

const TAG_TYPES = new Set(["tag", "script", "style"]);
const isTag = (node) => TAG_TYPES.has(node.type);

/**
 * Source span. Lines and columns are 1-based. `end` is exclusive.
 * Offsets are UTF-16 code-unit offsets into the BOM-stripped source text.
 * @typedef {{ line: number, column: number, offset: number }} SourcePoint
 * @typedef {{ file: string | null, start: SourcePoint, end: SourcePoint }} SourceSpan
 */

const documentSources = new WeakMap();
const elementIndexes = new WeakMap();

/**
 * Associate a parsed document with the identity (absolute path or URL) of the
 * text it was parsed from, so that `sourceOf` can report it.
 * @param {object} document
 * @param {string | null} file
 */
export function setDocumentSource(document, file) {
  documentSources.set(document, file);
}

function rootOf(node) {
  let current = node;
  while (current.parent) {
    current = current.parent;
  }
  return current;
}

function visit(node, callback) {
  for (const child of node.children ?? []) {
    if (isTag(child)) {
      callback(child);
      // Template contents are inert; they are not part of the rendered DOM.
      if (child.name !== "template") {
        visit(child, callback);
      }
    } else if (child.children) {
      visit(child, callback);
    }
  }
}

function indexFor(document) {
  let index = elementIndexes.get(document);
  if (!index) {
    const elements = [];
    const ids = new Map();
    visit(document, (element) => {
      ids.set(element, `n${elements.length}`);
      elements.push(element);
    });
    index = { elements, ids };
    elementIndexes.set(document, index);
  }
  return index;
}

/**
 * Elements of the rendered (non-template) tree in document order.
 * @param {object} document
 * @returns {object[]}
 */
export function walkElements(document) {
  return [...indexFor(rootOf(document)).elements];
}

/**
 * Attribute value by case-insensitive name; `null` when absent.
 * A valueless attribute returns the empty string.
 */
export function getAttribute(node, name) {
  const attribs = node?.attribs;
  if (!attribs) {
    return null;
  }
  const key = String(name).toLowerCase();
  return Object.hasOwn(attribs, key) ? attribs[key] : null;
}

function toSpan(file, location) {
  if (!location) {
    return null;
  }
  return {
    file,
    start: { line: location.startLine, column: location.startCol, offset: location.startOffset },
    end: { line: location.endLine, column: location.endCol, offset: location.endOffset },
  };
}

/**
 * Source span of a node, or null when the parser recorded none.
 * @returns {SourceSpan | null}
 */
export function sourceOf(node) {
  const file = documentSources.get(rootOf(node)) ?? null;
  return toSpan(file, node?.sourceCodeLocation);
}

/**
 * Source span of a single attribute on an element's start tag.
 * @returns {SourceSpan | null}
 */
export function getAttributeSource(node, name) {
  const file = documentSources.get(rootOf(node)) ?? null;
  const attrs = node?.sourceCodeLocation?.attrs;
  const key = String(name).toLowerCase();
  return attrs && Object.hasOwn(attrs, key) ? toSpan(file, attrs[key]) : null;
}

/**
 * Concatenated text of a node's descendants.
 */
export function textContent(node) {
  if (node.type === "text") {
    return node.data;
  }
  return (node.children ?? []).map(textContent).join("");
}

/**
 * Select rendered elements matching a CSS selector. Selectors the matcher does
 * not support throw; callers decide whether that is an unresolved finding.
 * @returns {object[]}
 */
export function queryAll(document, selector) {
  const root = rootOf(document);
  const { ids } = indexFor(root);
  return selectAll(selector, root).filter((node) => ids.has(node));
}

/**
 * Stable identifier for an element: its zero-based document-order position
 * among rendered elements, such as `n12`. Deterministic for identical input.
 * @returns {string | null} null for nodes outside the rendered tree.
 */
export function nodeId(node) {
  return indexFor(rootOf(node)).ids.get(node) ?? null;
}

/**
 * CSS child-combinator path to an element, such as `html > body > p:nth-child(2)`.
 * `:nth-child` is added only where same-named siblings would make it ambiguous.
 * @returns {string | null}
 */
export function selectorPath(node) {
  const parts = [];
  for (let current = node; current && current.type !== "root"; current = current.parent) {
    if (!current.name) {
      continue;
    }
    const siblings = (current.parent?.children ?? []).filter((child) => child.name);
    const sameName = siblings.filter((sibling) => sibling.name === current.name);
    parts.unshift(sameName.length > 1 ? `${current.name}:nth-child(${siblings.indexOf(current) + 1})` : current.name);
  }
  return parts.length > 0 ? parts.join(" > ") : null;
}
