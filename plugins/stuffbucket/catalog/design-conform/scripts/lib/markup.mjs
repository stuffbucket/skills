import { getAttribute, getAttributeSource, nodeId, queryAll, sourceOf, walkElements } from "./dom-utils.mjs";

/**
 * Objective markup findings.
 *
 * Two sources feed this analyzer:
 *
 * 1. Messages from the normalized html-validate report (`html-validation.mjs`),
 *    restricted to `MARKUP_RULES`. Every other validator rule is semantic
 *    (accessible names, ARIA, headings, labels), stylistic (quoting, case,
 *    whitespace) or project policy (inline styles), and is deliberately not
 *    mapped here. Semantic analysis owns the semantic subset and nothing in
 *    this file reports it, so no finding is produced twice.
 *    `no-implicit-close` is also unmapped: it flags optional end tags
 *    (`p`, `li`, `td`, `tr`, `dt`, `dd`), which the HTML standard permits.
 *    Genuine repairs surface through `close-order` and `element-permitted-*`.
 * 2. Deterministic local-reference checks owned by this file. html-validate's
 *    own `no-missing-references` rule is not enabled, so references are never
 *    double reported.
 *
 * Static only: references resolve against ids present in the parsed source.
 * IDs that script might create at runtime are never assumed or invented.
 *
 * Finding rule ids are `html/<validator-rule>` or `html/broken-*`. Fields the
 * report schema defines but markup does not use are present as `null`.
 */

const SUGGESTED_SKILL = "design-harden";

const CATEGORY = {
  syntax: {
    severity: "error",
    impact: "Browsers repair malformed syntax in implementation-defined ways, so the parsed tree can differ from the authored one.",
    recommendation: "Correct the markup so the source parses to the structure that was intended.",
    fixability: "judgment",
  },
  content: {
    severity: "error",
    impact: "Elements outside their permitted content model are repaired or handled inconsistently by browsers and assistive technology.",
    recommendation: "Use an element that is permitted in this context, or restructure the markup to satisfy the content model.",
    fixability: "judgment",
  },
  attribute: {
    severity: "error",
    impact: "Invalid attributes or values are ignored or reinterpreted by browsers, so authored behavior may not apply.",
    recommendation: "Use a valid attribute and value for this element, or remove the attribute.",
    fixability: "judgment",
  },
  recoverable: {
    severity: "warning",
    impact: "The source is nonconforming but browsers recover predictably; the risk is inconsistent tooling and surprising edits.",
    recommendation: "Update the source to the conforming form.",
    fixability: "deterministic",
  },
};

/**
 * Objective html-validate rules this analyzer owns, with the severity
 * category each maps to. The validator reports every recommended rule as an
 * error, so severity is assigned here instead of copied.
 */
const RULE_CATEGORY = new Map([
  // tokenization and tree-construction problems
  ["parser-error", "syntax"],
  ["close-attr", "syntax"],
  ["close-order", "syntax"],
  ["void-content", "syntax"],
  ["no-self-closing", "syntax"],
  ["script-element", "syntax"],
  ["attr-delimiter", "syntax"],
  ["attr-spacing", "syntax"],
  ["no-dup-attr", "syntax"],
  ["missing-doctype", "syntax"],
  // content models and structure (tables, lists, forms, nesting)
  ["element-permitted-content", "content"],
  ["element-permitted-occurrences", "content"],
  ["element-permitted-order", "content"],
  ["element-permitted-parent", "content"],
  ["element-required-ancestor", "content"],
  ["element-required-content", "content"],
  ["element-name", "content"],
  // attributes, ids, and element/attribute combinations
  ["no-dup-id", "attribute"],
  ["valid-id", "attribute"],
  ["element-required-attributes", "attribute"],
  ["attribute-allowed-values", "attribute"],
  ["attribute-misuse", "attribute"],
  ["input-attributes", "attribute"],
  ["valid-autocomplete", "attribute"],
  ["map-id-name", "attribute"],
  ["map-dup-name", "attribute"],
  // nonconforming but predictably recovered
  ["no-raw-characters", "recoverable"],
  ["unrecognized-char-ref", "recoverable"],
  ["no-dup-class", "recoverable"],
  ["no-deprecated-attr", "recoverable"],
  ["deprecated", "recoverable"],
  ["doctype-html", "recoverable"],
]);

/** html-validate rule ids mapped to `html/<id>` findings by this analyzer. */
export const MARKUP_RULES = new Set(RULE_CATEGORY.keys());

const MESSAGE_OVERRIDES = new Map([
  [
    "no-dup-id",
    {
      impact: "Fragment links, label associations, ARIA references and scripts resolve to only the first element with the id.",
      recommendation: "Give each element a unique id and update references that should target the others.",
    },
  ],
]);

function findingFor(fields) {
  return {
    findingId: null,
    domain: "markup",
    rule: fields.rule,
    severity: fields.severity,
    evidence: fields.evidence ?? "source",
    change: null,
    message: fields.message,
    impact: fields.impact,
    recommendation: fields.recommendation,
    fixability: fields.fixability,
    suggestedSkill: SUGGESTED_SKILL,
    token: null,
    expected: null,
    actual: { value: fields.value ?? null, source: fields.source },
    scheme: null,
    selector: fields.selector ?? null,
    nodeId: fields.nodeId ?? null,
    component: null,
  };
}

/** CSS-path selector in html-validate's style, so both finding kinds read alike. */
function selectorFor(node) {
  const parts = [];
  for (let current = node; current && current.type !== "root"; current = current.parent) {
    if (!current.name) {
      continue;
    }
    const siblings = (current.parent?.children ?? []).filter((child) => child.name);
    const sameName = siblings.filter((sibling) => sibling.name === current.name);
    parts.unshift(
      sameName.length > 1 ? `${current.name}:nth-child(${siblings.indexOf(current) + 1})` : current.name,
    );
  }
  return parts.length > 0 ? parts.join(" > ") : null;
}

/** Index of start/end tags by source offset, so validator messages can be tied to a node id. */
function buildTagIndex(elements) {
  const ranges = [];
  for (const element of elements) {
    const location = element.sourceCodeLocation;
    for (const tag of [location?.startTag, location?.endTag]) {
      if (tag) {
        ranges.push({ start: tag.startOffset, end: tag.endOffset, node: element });
      }
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  return (offset) => {
    let low = 0;
    let high = ranges.length - 1;
    let found = null;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (ranges[mid].start <= offset) {
        found = ranges[mid];
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return found && offset < found.end ? found.node : null;
  };
}

function spanStart(span, fallbackFile) {
  return { file: span?.file ?? fallbackFile, line: span?.start.line ?? 1, column: span?.start.column ?? 1 };
}

/**
 * html-validate keeps its own element stack and implements optional end tags
 * only one level deep. When a table element's end tag is omitted and a later
 * tag closes it together with its parent (`<td>a<td>b<tr>`, or `</table>`
 * after an open `<td>`), its stack keeps those elements open. The result is
 * false `close-order` and `element-permitted-content` messages on conforming
 * markup, followed by a cascade of end-tag messages. `walkElements` and the
 * source ranges come from parse5, which implements the standard's tree
 * construction, so they decide what is an artifact. Only these shapes are
 * dropped, and only when the parse5 tree proves it:
 *
 * - `Unclosed element '<T>'` for a table element whose end tag is optional and
 *   absent from the source.
 * - `<E> element is not permitted as content under|a descendant of <P>` for a
 *   table-family `P` that does not textually enclose `E`. A real misplacement
 *   (such as a `<div>` in a `<tr>`) is enclosed by its `P` and is kept.
 * - `Unclosed element '<E>'` for any element that parse5 closed with its own
 *   end tag, when every element the validator left open beneath it is one of
 *   these artifacts (table leftovers make later siblings nest under them).
 * - `End tag '</X>' seen but there were open elements` for any element (a
 *   table element, or an ancestor such as `main`, `section`, or `div`) when
 *   every open element beneath it is an artifact, or for `</body>` / `</html>`
 *   when a root cause is already reported.
 *   Genuine roots keep their own messages, so no independent error is hidden.
 */
const TABLE_OPTIONAL = new Set(["caption", "colgroup", "thead", "tbody", "tfoot", "tr", "td", "th"]);
const UNCLOSED = /^Unclosed element '<([^>]+)>'$/;
const END_TAG_SEEN = /^End tag '<\/([^>]+)>' seen but there were open elements$/;
const NOT_PERMITTED = /^<([^>]+)> element is not permitted as (?:content under|a descendant of) <([^>]+)>$/;

function isDescendant(node, ancestor) {
  for (let current = node.parent; current; current = current.parent) {
    if (current === ancestor) {
      return true;
    }
  }
  return false;
}

function withoutTableArtifacts(messages, elements, elementAt) {
  const startOf = (node) => node.sourceCodeLocation?.startOffset;
  const encloses = (node, offset) =>
    node.sourceCodeLocation !== undefined &&
    node.sourceCodeLocation.startOffset <= offset &&
    offset < node.sourceCodeLocation.endOffset;

  const unclosed = [];
  for (const message of messages) {
    const match = message.ruleId === "close-order" ? UNCLOSED.exec(message.message) : null;
    if (match) {
      const node = elementAt(message.offset);
      const matched = node?.name === match[1] ? node : null;
      const omitted = Boolean(matched) && TABLE_OPTIONAL.has(matched.name) && !matched.sourceCodeLocation?.endTag;
      unclosed.push({ message, node: matched, artifact: omitted });
    }
  }
  // An open element that cannot be attributed to a parse5 node blocks every end-tag drop below.
  const openUnder = (ancestor) =>
    unclosed.filter((entry) => entry.node === null || isDescendant(entry.node, ancestor));
  // Once table leftovers stay on the validator's stack, later elements nest under them, so an
  // element that parse5 closed with its own end tag can be reported unclosed. That report is
  // derivative only when everything left open beneath the element is itself an artifact.
  // Deepest first, so a derivative element can explain its ancestors in turn.
  const byDepth = [...unclosed].sort((a, b) => (startOf(b.node) ?? -1) - (startOf(a.node) ?? -1));
  for (const entry of byDepth) {
    if (entry.artifact || !entry.node?.sourceCodeLocation?.endTag) {
      continue;
    }
    const open = openUnder(entry.node);
    entry.artifact = open.length > 0 && open.every((inner) => inner.artifact);
  }
  const artifacts = new Set(unclosed.filter((entry) => entry.artifact).map((entry) => entry.message));

  for (const message of messages) {
    if (message.ruleId === "element-permitted-content") {
      const match = NOT_PERMITTED.exec(message.message);
      const node = match ? elementAt(message.offset) : null;
      if (
        match &&
        node?.name === match[1] &&
        TABLE_OPTIONAL.has(match[2]) &&
        !elements.some((element) => element.name === match[2] && encloses(element, startOf(node)))
      ) {
        artifacts.add(message);
      }
    } else if (message.ruleId === "close-order") {
      const match = END_TAG_SEEN.exec(message.message);
      const node = match ? elementAt(message.offset) : null;
      if (!match || node?.name !== match[1]) {
        continue;
      }
      const open = openUnder(node);
      if (node.name === "body" || node.name === "html") {
        // html-validate reports the end of the document once for every earlier root cause.
        if (open.length > 0) {
          artifacts.add(message);
        }
      } else if (open.length > 0 && open.every((entry) => entry.artifact)) {
        // Any ancestor (table, main, section, div, ...) whose open contents are all artifacts.
        artifacts.add(message);
      }
    }
  }
  return messages.filter((message) => !artifacts.has(message));
}

function validatorFindings(target, htmlValidation, elements, elementAt) {
  const file = target.input.identity;
  const findings = [];
  for (const message of withoutTableArtifacts(htmlValidation.messages, elements, elementAt)) {
    const ruleId = message.ruleId ?? "parser-error";
    const category = CATEGORY[RULE_CATEGORY.get(ruleId)];
    if (!category) {
      continue;
    }
    const element = elementAt(message.offset);
    const override = MESSAGE_OVERRIDES.get(ruleId) ?? {};
    findings.push(
      findingFor({
        rule: `html/${ruleId}`,
        severity: category.severity,
        message: message.message,
        impact: override.impact ?? category.impact,
        recommendation: override.recommendation ?? category.recommendation,
        fixability: category.fixability,
        value: target.html.slice(message.offset, message.offset + message.size) || null,
        source: { file: htmlValidation.file ?? file, line: message.line, column: message.column },
        selector: message.selector ?? (element ? selectorFor(element) : null),
        nodeId: element ? nodeId(element) : null,
      }),
    );
  }
  return findings;
}

const ASCII_WHITESPACE = /[\t\n\f\r ]+/;
const tokens = (value) => value.split(ASCII_WHITESPACE).filter(Boolean);

const IDREF_ATTRIBUTES = [
  { element: "label", attribute: "for", rule: "html/broken-label-for", severity: "error", single: true },
  { element: "output", attribute: "for", rule: "html/broken-output-for", severity: "error" },
  { attribute: "aria-labelledby", rule: "html/broken-aria-labelledby", severity: "error" },
  { attribute: "aria-describedby", rule: "html/broken-aria-describedby", severity: "error" },
  { attribute: "aria-controls", rule: "html/broken-aria-controls", severity: "warning" },
];

function percentDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function referenceFindings(target) {
  const { document, input } = target;
  const elements = walkElements(document);
  const ids = new Set();
  const anchorNames = new Set();
  for (const element of elements) {
    const id = getAttribute(element, "id");
    if (id) {
      ids.add(id);
    }
    const name = getAttribute(element, "name");
    if (element.name === "a" && name) {
      anchorNames.add(name);
    }
  }

  const findings = [];
  const make = (element, attribute, fields) => {
    const span = getAttributeSource(element, attribute) ?? sourceOf(element);
    findings.push(
      findingFor({
        ...fields,
        source: spanStart(span, input.identity),
        selector: selectorFor(element),
        nodeId: nodeId(element),
      }),
    );
  };

  for (const element of elements) {
    for (const spec of IDREF_ATTRIBUTES) {
      if (spec.element && spec.element !== element.name) {
        continue;
      }
      const value = getAttribute(element, spec.attribute);
      if (value === null) {
        continue;
      }
      const referenced = spec.single ? (value === "" ? [] : [value]) : tokens(value);
      const missing = referenced.filter((id) => !ids.has(id));
      if (missing.length === 0) {
        continue;
      }
      make(element, spec.attribute, {
        rule: spec.rule,
        severity: spec.severity,
        message: `${spec.attribute} on <${element.name}> references ${missing.map((id) => `"${id}"`).join(", ")}, which no element in this document declares as an id`,
        impact: "The reference resolves to nothing, so the intended association, name, description or control relationship is not exposed.",
        recommendation: "Point the attribute at an id that exists in this document, or remove the reference.",
        fixability: "judgment",
        value: missing.join(" "),
      });
    }
  }

  const fragmentLinks = elements.filter(
    (element) => (element.name === "a" || element.name === "area") && getAttribute(element, "href")?.trim().startsWith("#"),
  );
  const base = queryAll(document, "base[href]")[0];
  if (base && fragmentLinks.length > 0) {
    // A <base href> makes "#x" resolve against another URL, so no local verdict is possible.
    const span = getAttributeSource(base, "href") ?? sourceOf(base);
    findings.push(
      findingFor({
        rule: "html/fragment-references-unresolved",
        severity: "notice",
        evidence: "unresolved",
        message: `${fragmentLinks.length} fragment link${fragmentLinks.length === 1 ? "" : "s"} resolve against <base href="${getAttribute(base, "href")}"> and cannot be checked against this document`,
        impact: "Fragment links are not verified because the base URL redirects them away from this document.",
        recommendation: "Link to in-page targets with an absolute URL that names this document, or remove the base element if it is not needed.",
        fixability: "judgment",
        value: getAttribute(base, "href"),
        source: spanStart(span, input.identity),
        selector: selectorFor(base),
        nodeId: nodeId(base),
      }),
    );
  } else {
    for (const element of fragmentLinks) {
      const href = getAttribute(element, "href").trim();
      const fragment = href.slice(1);
      const decoded = percentDecode(fragment);
      const resolved =
        fragment === "" ||
        fragment.toLowerCase() === "top" ||
        ids.has(fragment) ||
        ids.has(decoded) ||
        anchorNames.has(fragment) ||
        anchorNames.has(decoded);
      if (!resolved) {
        make(element, "href", {
          rule: "html/broken-fragment-href",
          severity: "warning",
          message: `href "${href}" on <${element.name}> does not match any id or <a name> in this document`,
          impact: "The link does not move focus or scroll position to a target in this document.",
          recommendation: "Point the link at an id that exists in this document, or remove the link.",
          fixability: "judgment",
          value: href,
        });
      }
    }
  }
  return findings;
}

function compareFindings(a, b) {
  return (
    a.actual.source.line - b.actual.source.line ||
    a.actual.source.column - b.actual.source.column ||
    a.rule.localeCompare(b.rule) ||
    a.message.localeCompare(b.message)
  );
}

/**
 * Objective markup findings for one static target.
 * @param {{ target: object, htmlValidation: object }} context `target` is the
 *   Task 2 `TargetSnapshot`; `htmlValidation` is the result of one
 *   `validateHtmlSource({ source: target.html, file: target.input.identity })`.
 * @returns {object[]} findings ordered by source position, then rule id.
 */
export function analyzeMarkup(context) {
  const { target, htmlValidation } = context ?? {};
  if (!target || !htmlValidation) {
    throw new TypeError("analyzeMarkup requires context.target and context.htmlValidation");
  }
  const elements = walkElements(target.document);
  const elementAt = buildTagIndex(elements);
  return [...validatorFindings(target, htmlValidation, elements, elementAt), ...referenceFindings(target)].sort(compareFindings);
}
