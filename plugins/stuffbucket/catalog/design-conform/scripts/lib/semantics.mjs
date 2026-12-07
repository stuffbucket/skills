import { MARKUP_RULES } from "./markup.mjs";
import {
  discoverComponents,
  explicitRole,
  inputType,
  isAbstractRole,
  isCustomElementName,
  isKnownRole,
  matchContractComponents,
} from "./component-discovery.mjs";
import { getAttribute, getAttributeSource, nodeId, sourceOf, walkElements } from "./dom-utils.mjs";

/**
 * Semantic findings: accessible names, ARIA misuse, interactive semantics,
 * landmarks, headings and document language, plus project component verdicts
 * from reviewed design-contract mappings.
 *
 * Ownership is disjoint from markup:
 *
 * - html-validate messages are mapped only for `SEMANTIC_RULES`, which never
 *   intersects `MARKUP_RULES` (`valid-autocomplete` and `no-dup-id` stay with
 *   markup). Reference checks (`html/broken-*`) stay with markup too: the
 *   accessible-name computation here silently skips missing ids and never
 *   reports them, and no rule here reports a `label[for]`.
 * - Custom rules cover what the fixed validator configuration does not, and
 *   skip any node where a markup-owned validator message already states the
 *   same fact (native nested interactive content, a missing `lang`).
 *
 * Static only: no script runs, and names, roles and focusability come from
 * source attributes and the parsed tree. When content that could provide a
 * name is outside static evidence (custom-element shadow trees, slots), the
 * finding is downgraded to a `notice` with `unresolved` evidence.
 *
 * Project component findings come only from explicit `allowedElements` and
 * `requires` fields on reviewed contract mappings. Inferred candidates never
 * produce one.
 */

const CATEGORY = {
  name: {
    severity: "warning",
    impact: "Assistive technology announces the element without a name, so users cannot tell what it is or does.",
    recommendation: "Give the element visible text, a label, or an aria-label or aria-labelledby that names its purpose.",
    fixability: "judgment",
    suggestedSkill: "design-check",
  },
  aria: {
    severity: "error",
    impact: "The ARIA usage contradicts the element's semantics, so assistive technology exposes it incorrectly or not at all.",
    recommendation: "Remove the conflicting ARIA attribute or role, or change the element so its native semantics match.",
    fixability: "judgment",
    suggestedSkill: "design-check",
  },
  landmark: {
    severity: "warning",
    impact: "Landmark navigation lists ambiguous or duplicate regions, so assistive-technology users cannot jump to the right one.",
    recommendation: "Keep a single main landmark and give repeated landmarks distinct accessible names.",
    fixability: "judgment",
    suggestedSkill: "design-harden",
  },
  native: {
    severity: "warning",
    impact: "Generic elements given widget roles must re-implement focus, keyboard and state handling that native elements provide.",
    recommendation: "Use the native element suggested instead of the ARIA role.",
    fixability: "judgment",
    suggestedSkill: "design-harden",
  },
  behavior: {
    severity: "warning",
    impact: "Content changes without user control, which disorients users and interrupts assistive technology.",
    recommendation: "Let the user start media and navigation explicitly.",
    fixability: "judgment",
    suggestedSkill: "design-harden",
  },
  advisory: {
    severity: "notice",
    impact: "The markup works but relies on defaults or redundancy that make behavior easy to misread or change by accident.",
    recommendation: "Apply the validator's suggestion so intent is explicit.",
    fixability: "deterministic",
    suggestedSkill: "design-harden",
  },
};

/** Semantic html-validate rules this analyzer maps to `semantics/<id>` findings. */
const RULE_CATEGORY = new Map([
  ["text-content", "name"],
  ["wcag/h30", "name"],
  ["wcag/h36", "name"],
  ["wcag/h37", "name"],
  ["area-alt", "name"],
  ["empty-heading", "name"],
  ["empty-title", "name"],
  ["wcag/h67", "name"],
  ["multiple-labeled-controls", "name"],
  ["no-abstract-role", "aria"],
  ["aria-label-misuse", "aria"],
  ["aria-hidden-body", "aria"],
  ["hidden-focusable", "aria"],
  ["unique-landmark", "landmark"],
  ["no-multiple-main", "landmark"],
  ["prefer-native-element", "native"],
  ["meta-refresh", "behavior"],
  ["no-autoplay", "behavior"],
  ["prefer-button", "advisory"],
  ["no-redundant-role", "advisory"],
  ["no-redundant-for", "advisory"],
  ["no-redundant-aria-label", "advisory"],
  ["no-implicit-button-type", "advisory"],
  ["no-implicit-input-type", "advisory"],
  ["wcag/h32", "advisory"],
  ["wcag/h63", "advisory"],
  ["wcag/h71", "advisory"],
  ["long-title", "advisory"],
]);

/** html-validate rule ids owned by semantics. Disjoint from `MARKUP_RULES`. */
export const SEMANTIC_RULES = new Set(RULE_CATEGORY.keys());

/** Validator rules whose message means "this element has no accessible name". */
const NAME_RULES = new Set(["text-content", "wcag/h30", "wcag/h36", "wcag/h37", "area-alt", "empty-heading"]);

/** Rules whose category text does not describe the fact precisely. */
const MESSAGE_OVERRIDES = new Map([
  [
    "empty-title",
    {
      impact: "The document has no usable title, so tabs, bookmarks, history and screen readers cannot identify the page.",
      recommendation: "Give <title> a short description of the page's purpose.",
    },
  ],
  [
    "multiple-labeled-controls",
    {
      impact: "Only one of the labels becomes the control's name, so the others are not announced and the name may be the wrong one.",
      recommendation: "Associate exactly one <label> with the control, and use aria-describedby for extra text.",
    },
  ],
  [
    "wcag/h67",
    {
      impact: "An empty alt marks the image decorative while title exposes text for it, so assistive technology gets contradictory signals.",
      recommendation: "Remove the title from the decorative image, or give it a meaningful alt instead.",
    },
  ],
]);

const CUSTOM = {
  "missing-accessible-name": {
    ...CATEGORY.name,
    recommendation: "Associate a <label>, or add aria-label or aria-labelledby that names the control's purpose.",
  },
  "document-language": {
    severity: "warning",
    impact: "Screen readers pick pronunciation rules from the document language; without a valid one they may read content incorrectly.",
    recommendation: 'Set lang on <html> to the BCP 47 tag of the content, for example lang="en".',
    fixability: "judgment",
    suggestedSkill: "design-check",
  },
  "heading-level-skip": {
    severity: "notice",
    impact: "Skipped heading levels make the outline look like missing sections to users who navigate by headings.",
    recommendation: "Use the next heading level in sequence, and change the visual size with CSS instead of the level.",
    fixability: "judgment",
    suggestedSkill: "design-harden",
  },
  "nested-interactive": {
    severity: "warning",
    impact: "Nested controls give conflicting click and focus targets, and assistive technology may expose only the outer one.",
    recommendation: "Move the inner control outside the outer one, or make one of them non-interactive.",
    fixability: "judgment",
    suggestedSkill: "design-harden",
  },
  "clickable-generic": {
    severity: "warning",
    impact: "The element handles input but exposes no interactive role, so keyboard and assistive-technology users cannot discover or operate it.",
    recommendation: "Use a <button> or <a href> for the behavior instead of a handler on a generic element.",
    fixability: "judgment",
    suggestedSkill: "design-harden",
  },
  "interactive-role-not-focusable": {
    severity: "warning",
    impact: "The role announces a control that keyboard users cannot reach with Tab.",
    recommendation: 'Use the native element, or add tabindex="0" and the keyboard handling the role requires.',
    fixability: "judgment",
    suggestedSkill: "design-harden",
  },
  "invalid-role": {
    severity: "error",
    impact: "Browsers ignore unrecognized roles, so the element is exposed with its native semantics instead of the intended role.",
    recommendation: "Use a valid WAI-ARIA role token, or remove the role attribute.",
    fixability: "judgment",
    suggestedSkill: "design-check",
  },
};

const COMPONENT = {
  "disallowed-element": {
    severity: "warning",
    impact: "The component is built on an element the design contract does not allow, so its semantics and behavior drift from the reviewed implementation.",
    recommendation: "Rebuild the component on one of the allowed elements.",
    fixability: "judgment",
    suggestedSkill: "design-normalize",
  },
  "missing-accessible-name": {
    severity: "warning",
    impact: "The design contract requires this component to be named, and assistive technology announces it without one.",
    recommendation: "Name the component with visible text, aria-label or aria-labelledby, on an element whose role supports a name.",
    fixability: "judgment",
    suggestedSkill: "design-check",
  },
  "unresolved-selector": {
    severity: "notice",
    impact: "The reviewed mapping cannot be evaluated statically, so its requirements are not checked.",
    recommendation: "Rewrite the contract selector using standard CSS selectors.",
    fixability: "manual",
    suggestedSkill: "design-normalize",
  },
};

// ---- Shared helpers ---------------------------------------------------------

function findingFor(fields) {
  return {
    findingId: null,
    domain: "semantics",
    rule: fields.rule,
    severity: fields.severity,
    evidence: fields.evidence ?? "source",
    change: null,
    message: fields.message,
    impact: fields.impact,
    recommendation: fields.recommendation,
    fixability: fields.fixability,
    suggestedSkill: fields.suggestedSkill,
    token: null,
    expected: fields.expected ?? null,
    actual: { value: fields.value ?? null, source: fields.source },
    scheme: null,
    selector: fields.selector ?? null,
    nodeId: fields.nodeId ?? null,
    component: fields.component ?? null,
  };
}

/** CSS path in html-validate's style, so validator and custom findings read alike. */
function selectorFor(node) {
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

/** Map a validator offset to the element whose start or end tag contains it. */
function tagIndex(elements) {
  const ranges = [];
  for (const element of elements) {
    for (const tag of [element.sourceCodeLocation?.startTag, element.sourceCodeLocation?.endTag]) {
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

function locate(element, attribute, file) {
  const span = (attribute ? getAttributeSource(element, attribute) : null) ?? sourceOf(element);
  return { file: span?.file ?? file, line: span?.start.line ?? 1, column: span?.start.column ?? 1 };
}

const tokens = (value) => (value ?? "").split(/[\t\n\f\r ]+/).filter(Boolean);
const collapse = (text) => text.replace(/\s+/g, " ").trim();

function hiddenSelf(element) {
  return getAttribute(element, "hidden") !== null || getAttribute(element, "aria-hidden")?.trim().toLowerCase() === "true";
}

function isHidden(element) {
  for (let current = element; current && current.type !== "root"; current = current.parent) {
    if (current.name && hiddenSelf(current)) {
      return true;
    }
  }
  return false;
}

/** Interactive by the HTML content model. */
function isNativeInteractive(element) {
  switch (element.name) {
    case "a":
    case "area":
      return getAttribute(element, "href") !== null;
    case "button":
    case "select":
    case "textarea":
    case "iframe":
    case "embed":
      return true;
    case "input":
      return inputType(element) !== "hidden";
    case "audio":
    case "video":
      return getAttribute(element, "controls") !== null;
    case "img":
    case "object":
      return getAttribute(element, "usemap") !== null;
    case "summary":
      return element.parent?.name === "details";
    default: {
      const editable = getAttribute(element, "contenteditable");
      return editable !== null && editable.trim().toLowerCase() !== "false";
    }
  }
}

const WIDGET_ROLES = new Set([
  "button", "checkbox", "combobox", "link", "menuitem", "menuitemcheckbox", "menuitemradio",
  "option", "radio", "searchbox", "slider", "spinbutton", "switch", "tab", "textbox", "treeitem",
]);
const COMPOSITE_ROLES = new Set(["grid", "listbox", "menu", "menubar", "radiogroup", "tablist", "toolbar", "tree", "treegrid"]);
/** Roles that need their own tab stop; composite children may use roving tabindex or aria-activedescendant. */
const FOCUSABLE_ROLES = new Set(["button", "checkbox", "combobox", "link", "searchbox", "slider", "spinbutton", "switch", "textbox"]);
const NAME_REQUIRED_ROLES = new Set([
  "alertdialog", "button", "checkbox", "combobox", "dialog", "heading", "img", "image", "link",
  "listbox", "menuitem", "menuitemcheckbox", "menuitemradio", "meter", "option", "radio",
  "radiogroup", "searchbox", "slider", "spinbutton", "switch", "textbox", "tree", "treeitem",
]);
const NAME_FROM_CONTENT = new Set([
  "button", "cell", "checkbox", "columnheader", "gridcell", "heading", "link", "menuitem",
  "menuitemcheckbox", "menuitemradio", "option", "radio", "row", "rowheader", "switch", "tab",
  "tooltip", "treeitem",
]);
/** WAI-ARIA roles whose accessible-name source is prohibited. */
const NAME_PROHIBITED_ROLES = new Set([
  "caption", "code", "definition", "deletion", "emphasis", "generic", "insertion", "none",
  "paragraph", "presentation", "strong", "subscript", "superscript", "term", "time",
]);
/** Global ARIA states and properties trigger presentational-role conflict resolution. */
const GLOBAL_ARIA_ATTRIBUTES = new Set([
  "aria-atomic", "aria-busy", "aria-controls", "aria-current", "aria-describedby", "aria-description",
  "aria-details", "aria-disabled", "aria-dropeffect", "aria-errormessage", "aria-flowto", "aria-grabbed",
  "aria-haspopup", "aria-hidden", "aria-invalid", "aria-keyshortcuts", "aria-label", "aria-labelledby",
  "aria-live", "aria-owns", "aria-relevant", "aria-roledescription",
]);
const POINTER_HANDLERS = [
  "onclick", "ondblclick", "onmousedown", "onmouseup", "onpointerdown", "onpointerup",
  "onkeydown", "onkeyup", "onkeypress", "ontouchstart", "ontouchend",
];
const LABELABLE = new Set(["button", "meter", "output", "progress", "select", "textarea"]);

/** Unconditional implicit roles from the HTML accessibility mappings. */
const IMPLICIT_ROLES = new Map([
  ["address", "group"],
  ["article", "article"],
  ["aside", "complementary"],
  ["blockquote", "blockquote"],
  ["button", "button"],
  ["caption", "caption"],
  ["code", "code"],
  ["datalist", "listbox"],
  ["dd", "definition"],
  ["del", "deletion"],
  ["details", "group"],
  ["dfn", "term"],
  ["dialog", "dialog"],
  ["em", "emphasis"],
  ["fieldset", "group"],
  ["figure", "figure"],
  ["form", "form"],
  ["hgroup", "group"],
  ["hr", "separator"],
  ["html", "document"],
  ["ins", "insertion"],
  ["main", "main"],
  ["math", "math"],
  ["menu", "list"],
  ["meter", "meter"],
  ["nav", "navigation"],
  ["ol", "list"],
  ["optgroup", "group"],
  ["option", "option"],
  ["output", "status"],
  ["p", "paragraph"],
  ["progress", "progressbar"],
  ["s", "deletion"],
  ["search", "search"],
  ["strong", "strong"],
  ["sub", "subscript"],
  ["summary", "button"],
  ["sup", "superscript"],
  ["svg", "graphics-document"],
  ["table", "table"],
  ["tbody", "rowgroup"],
  ["textarea", "textbox"],
  ["tfoot", "rowgroup"],
  ["thead", "rowgroup"],
  ["time", "time"],
  ["tr", "row"],
  ["ul", "list"],
]);
const LANDMARK_SCOPING_ELEMENTS = new Set(["article", "aside", "main", "nav", "section"]);
const LANDMARK_SCOPING_ROLES = new Set(["article", "complementary", "main", "navigation", "region"]);

function isLabelable(element) {
  return LABELABLE.has(element.name) || (element.name === "input" && inputType(element) !== "hidden");
}

function closestAncestor(element, predicate) {
  for (let current = element.parent; current && current.type !== "root"; current = current.parent) {
    if (predicate(current)) return current;
  }
  return null;
}

function tableRole(element) {
  const table = closestAncestor(element, (ancestor) => ancestor.name === "table");
  return table ? effectiveRole(table) : null;
}

function implicitRole(element) {
  const tag = element.name;
  if (/^h[1-6]$/.test(tag)) {
    return "heading";
  }
  switch (tag) {
    case "a":
    case "area":
      return getAttribute(element, "href") === null ? "generic" : "link";
    case "header":
    case "footer": {
      const scoped = closestAncestor(element, (ancestor) => (
        LANDMARK_SCOPING_ELEMENTS.has(ancestor.name)
        || LANDMARK_SCOPING_ROLES.has(explicitRole(ancestor))
      ));
      return scoped ? "generic" : tag === "header" ? "banner" : "contentinfo";
    }
    case "img": {
      const decorative = getAttribute(element, "alt") === ""
        && !getAttribute(element, "aria-label")
        && !getAttribute(element, "aria-labelledby")
        && !getAttribute(element, "title");
      return decorative ? "none" : "img";
    }
    case "input": {
      if (getAttribute(element, "list") !== null) return "combobox";
      return {
        button: "button",
        checkbox: "checkbox",
        email: "textbox",
        image: "button",
        number: "spinbutton",
        radio: "radio",
        range: "slider",
        reset: "button",
        search: "searchbox",
        submit: "button",
        tel: "textbox",
        text: "textbox",
        url: "textbox",
      }[inputType(element)] ?? null;
    }
    case "li":
      return closestAncestor(element, (ancestor) => ["ul", "ol", "menu"].includes(ancestor.name)) ? "listitem" : "generic";
    case "select": {
      const size = Number.parseInt(getAttribute(element, "size") ?? "", 10);
      return getAttribute(element, "multiple") !== null || size > 1 ? "listbox" : "combobox";
    }
    case "section":
      return getAttribute(element, "aria-label")?.trim() || tokens(getAttribute(element, "aria-labelledby")).length > 0 ? "region" : "generic";
    case "td": {
      const parentRole = tableRole(element);
      if (parentRole === "table") return "cell";
      return ["grid", "treegrid"].includes(parentRole) ? "gridcell" : null;
    }
    case "th": {
      const parentRole = tableRole(element);
      if (!["table", "grid", "treegrid"].includes(parentRole)) return null;
      const scope = getAttribute(element, "scope")?.trim().toLowerCase();
      if (scope === "col") return "columnheader";
      if (scope === "row") return "rowheader";
      return parentRole === "table" ? "cell" : "gridcell";
    }
    case "div":
    case "span":
      return "generic";
    case "dt":
      return "term";
    default:
      return IMPLICIT_ROLES.get(tag) ?? null;
  }
}

/** Whether ARIA presentational-role conflict resolution restores native semantics. */
function ignoresPresentationalRole(element) {
  if (isNativeInteractive(element)) return true;
  const tabindex = getAttribute(element, "tabindex");
  if (tabindex !== null && /^[-+]?\d+$/.test(tabindex.trim())) return true;
  return Object.keys(element.attribs ?? {}).some((name) => GLOBAL_ARIA_ATTRIBUTES.has(name.toLowerCase()));
}

/** First effective explicit role, else the implicit role relevant to naming and interactivity. */
function effectiveRole(element) {
  const role = explicitRole(element);
  if ((role === "none" || role === "presentation") && ignoresPresentationalRole(element)) {
    // Standard non-interactive elements whose more specific mapping is absent
    // fall back to generic semantics, not to a nameable role-less state. Native
    // controls and custom elements keep null because host semantics may still
    // provide their naming behavior.
    const implicit = implicitRole(element);
    if (implicit !== null || isCustomElementName(element.name) || isNativeInteractive(element)) {
      return implicit;
    }
    return "generic";
  }
  return role ?? implicitRole(element);
}

function isInteractiveRole(role) {
  return role !== null && (WIDGET_ROLES.has(role) || COMPOSITE_ROLES.has(role) || role === "application");
}

/**
 * Static accessible-name computation for the subset this analyzer needs. It is
 * deliberately not exhaustive. `unresolved` is true when content that could
 * contribute a name lies outside static evidence (custom elements, slots).
 */
function createNamer(elements) {
  const byId = new Map();
  for (const element of elements) {
    const id = getAttribute(element, "id");
    if (id && !byId.has(id)) {
      byId.set(id, element);
    }
  }
  const labelsOf = new Map();
  const addLabel = (control, label) => {
    if (!labelsOf.has(control)) {
      labelsOf.set(control, []);
    }
    labelsOf.get(control).push(label);
  };
  for (const label of elements.filter((element) => element.name === "label")) {
    const target = getAttribute(label, "for");
    if (target !== null) {
      const control = byId.get(target);
      if (control && isLabelable(control)) {
        addLabel(control, label);
      }
    } else {
      const control = walkDescendants(label).find(isLabelable);
      if (control) {
        addLabel(control, label);
      }
    }
  }

  function contentText(node, state) {
    let out = "";
    for (const child of node.children ?? []) {
      if (child.type === "text") {
        out += child.data;
        continue;
      }
      if (!child.name || ["script", "style", "template", "noscript"].includes(child.name) || hiddenSelf(child)) {
        continue;
      }
      if (child.name === "slot" || isCustomElementName(child.name)) {
        state.unresolved = true;
      }
      const label = getAttribute(child, "aria-label")?.trim();
      if (label) {
        out += ` ${label} `;
      } else if (child.name === "img" || child.name === "area") {
        out += ` ${getAttribute(child, "alt") ?? ""} `;
      } else if (child.name === "input") {
        const type = inputType(child);
        out += ["button", "submit", "reset"].includes(type) ? ` ${getAttribute(child, "value") ?? ""} ` : "";
      } else if (child.name === "svg") {
        const title = (child.children ?? []).find((grandchild) => grandchild.name === "title");
        out += title ? ` ${contentText(title, state)} ` : "";
      } else {
        out += ` ${contentText(child, state)} `;
      }
    }
    return out;
  }

  function nativeName(element, state) {
    const tag = element.name;
    if (tag === "input") {
      const type = inputType(element);
      if (["button", "submit", "reset"].includes(type)) {
        const value = getAttribute(element, "value");
        return value ?? (type === "button" ? "" : type);
      }
      if (type === "image") {
        return getAttribute(element, "alt") ?? "";
      }
    }
    if (tag === "img" || tag === "area") {
      return getAttribute(element, "alt") ?? "";
    }
    const caption = { fieldset: "legend", figure: "figcaption", table: "caption", svg: "title" }[tag];
    if (caption) {
      const child = (element.children ?? []).find((candidate) => candidate.name === caption);
      return child ? contentText(child, state) : "";
    }
    if (isLabelable(element)) {
      return (labelsOf.get(element) ?? []).map((label) => contentText(label, state)).join(" ");
    }
    return "";
  }

  return function nameOf(element) {
    const state = { unresolved: false };
    // `brokenLabelledby`: aria-labelledby is non-empty and every id is missing,
    // which markup reports as html/broken-aria-labelledby on this same node.
    const ids = tokens(getAttribute(element, "aria-labelledby"));
    const brokenLabelledby = ids.length > 0 && ids.every((id) => !byId.has(id));
    const result = (text) => ({ name: collapse(text), unresolved: state.unresolved, brokenLabelledby });

    // ARIA naming attributes do not create an accessible name when the
    // element's effective role prohibits naming.
    if (NAME_PROHIBITED_ROLES.has(effectiveRole(element))) {
      return result("");
    }

    // Missing ids are a markup finding; here they simply contribute nothing.
    const referenced = ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((reference) => getAttribute(reference, "aria-label")?.trim() || contentText(reference, state));
    if (collapse(referenced.join(" "))) {
      return result(referenced.join(" "));
    }
    const label = getAttribute(element, "aria-label")?.trim();
    if (label) {
      return result(label);
    }
    const native = nativeName(element, state);
    if (collapse(native)) {
      return result(native);
    }
    if (NAME_FROM_CONTENT.has(effectiveRole(element))) {
      const content = contentText(element, state);
      if (collapse(content)) {
        return result(content);
      }
    }
    const title = getAttribute(element, "title")?.trim();
    if (title) {
      return result(title);
    }
    if (element.name === "input" || element.name === "textarea") {
      const placeholder = getAttribute(element, "placeholder")?.trim();
      if (placeholder) {
        return result(placeholder);
      }
    }
    return result("");
  };
}

function walkDescendants(node) {
  const out = [];
  for (const child of node.children ?? []) {
    if (child.name && child.name !== "template") {
      out.push(child, ...walkDescendants(child));
    }
  }
  return out;
}

function needsName(element) {
  if (element.name === "input") {
    return !["hidden", "submit", "reset", "image"].includes(inputType(element));
  }
  if (element.name === "select" || element.name === "textarea") {
    return true;
  }
  const role = explicitRole(element);
  return role !== null && NAME_REQUIRED_ROLES.has(role);
}

function describeElement(element) {
  const role = explicitRole(element);
  if (role) {
    return `<${element.name} role="${role}">`;
  }
  if (element.name === "input") {
    return `<input type="${inputType(element)}">`;
  }
  return `<${element.name}>`;
}

// ---- Analyzer ---------------------------------------------------------------

function componentFor(candidate, entry = null) {
  return {
    name: entry?.name ?? candidate.identity,
    archetype: candidate?.archetype ?? null,
    confidence: "authoritative",
    source: entry ? "contract" : candidate.evidence.find((item) => ["marker", "custom-element"].includes(item.kind))?.kind ?? "contract",
    selector: entry?.selector ?? null,
  };
}

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function compareFindings(a, b) {
  return (
    (a.actual.source.line ?? 0) - (b.actual.source.line ?? 0) ||
    (a.actual.source.column ?? 0) - (b.actual.source.column ?? 0) ||
    compareText(a.rule, b.rule) ||
    compareText(a.message, b.message)
  );
}

/**
 * Semantic and component-contract findings for one static target.
 *
 * @param {{
 *   target: import("./document-loader.mjs").TargetSnapshot,
 *   htmlValidation: import("./html-validation.mjs").HtmlValidation,
 *   design?: import("./design-loader.mjs").DesignSnapshot,
 *   components?: import("./component-discovery.mjs").ComponentDiscovery
 * }} context `htmlValidation` is the same single validator run that markup
 *   consumes. `components` defaults to `discoverComponents(target, design)`
 *   and is used only to group findings by authoritative identity. Contract
 *   verdicts are matched from `design.components` directly.
 * @returns {object[]} findings ordered by source position, then rule id.
 */
export function analyzeSemantics(context) {
  const { target, htmlValidation, design } = context ?? {};
  if (!target || !htmlValidation) {
    throw new TypeError("analyzeSemantics requires context.target and context.htmlValidation");
  }
  const components = context.components ?? discoverComponents(target, design);
  const contract = matchContractComponents(target.document, design?.components);
  const file = target.input.identity;
  const elements = walkElements(target.document);
  const elementAt = tagIndex(elements);
  const nameOf = createNamer(elements);
  const findings = [];

  // Markup-owned validator messages by node, so custom rules never restate them.
  const markupMessages = new Map();
  for (const message of htmlValidation.messages) {
    const ruleId = message.ruleId ?? "parser-error";
    const node = elementAt(message.offset);
    if (node && MARKUP_RULES.has(ruleId)) {
      if (!markupMessages.has(node)) {
        markupMessages.set(node, []);
      }
      markupMessages.get(node).push({ ruleId, message: message.message });
    }
  }
  const markupSays = (node, predicate) => (markupMessages.get(node) ?? []).some(predicate);

  // 1. Mapped validator rules.
  const namedByValidator = new Set();
  for (const message of htmlValidation.messages) {
    const category = CATEGORY[RULE_CATEGORY.get(message.ruleId)];
    if (!category) {
      continue;
    }
    const node = elementAt(message.offset);
    let { severity } = category;
    let evidence = "source";
    let text = message.message;
    if (node && NAME_RULES.has(message.ruleId)) {
      namedByValidator.add(node);
      if (nameOf(node).unresolved) {
        severity = "notice";
        evidence = "unresolved";
        text += "; its content includes custom elements or slots whose rendered text is not statically known";
      }
    }
    findings.push(
      findingFor({
        ...category,
        ...MESSAGE_OVERRIDES.get(message.ruleId),
        rule: `semantics/${message.ruleId}`,
        severity,
        evidence,
        message: text,
        value: target.html.slice(message.offset, message.offset + message.size) || null,
        source: { file: htmlValidation.file ?? file, line: message.line, column: message.column },
        selector: message.selector ?? (node ? selectorFor(node) : null),
        nodeId: node ? nodeId(node) : null,
      }),
    );
  }

  const custom = (rule, element, fields) =>
    findings.push(
      findingFor({
        ...CUSTOM[rule],
        ...fields,
        rule: `semantics/${rule}`,
        source: locate(element, fields.attribute, file),
        selector: selectorFor(element),
        nodeId: nodeId(element),
      }),
    );

  // 2. Document language. A missing attribute is reported by markup when it owns that message.
  const html = elements.find((element) => element.name === "html");
  if (html) {
    const lang = getAttribute(html, "lang");
    if (lang === null) {
      if (!markupSays(html, (entry) => /"lang"/.test(entry.message))) {
        custom("document-language", html, { message: "<html> has no lang attribute", value: null });
      }
    } else if (!lang.trim()) {
      custom("document-language", html, { message: "lang on <html> is empty", value: lang, attribute: "lang" });
    } else if (!/^(?:[A-Za-z]{2,8}|[iIxX])(-[A-Za-z0-9]{1,8})*$/.test(lang.trim())) {
      custom("document-language", html, { message: `lang="${lang}" on <html> is not a well-formed BCP 47 language tag`, value: lang, attribute: "lang" });
    }
  }

  let previousHeading = null;
  for (const element of elements) {
    const role = explicitRole(element);
    const hidden = isHidden(element);

    // 3. Invalid role tokens (abstract roles are the validator's).
    const roleValue = getAttribute(element, "role");
    if (roleValue !== null) {
      const roleTokens = tokens(roleValue.toLowerCase());
      if (roleTokens.length > 0 && !roleTokens.some((token) => isKnownRole(token) || isAbstractRole(token))) {
        custom("invalid-role", element, {
          message: `role="${roleValue}" on <${element.name}> contains no valid WAI-ARIA role`,
          value: roleValue,
          attribute: "role",
        });
      }
    }

    if (hidden) {
      continue;
    }

    // 4. Heading hierarchy.
    const headingLevel = /^h[1-6]$/.test(element.name) && (role === null || role === "heading")
      ? Number(getAttribute(element, "aria-level") ?? element.name.slice(1)) || Number(element.name.slice(1))
      : role === "heading"
        ? Number(getAttribute(element, "aria-level")) || 2
        : null;
    if (headingLevel !== null) {
      if (previousHeading !== null && headingLevel > previousHeading + 1) {
        custom("heading-level-skip", element, {
          message: `Heading level ${headingLevel} follows level ${previousHeading}, skipping level ${previousHeading + 1}`,
          value: /^h[1-6]$/.test(element.name) ? element.name : `aria-level=${headingLevel}`,
        });
      }
      previousHeading = headingLevel;
    }

    const native = isNativeInteractive(element);
    const interactiveRole = isInteractiveRole(role);

    // 5. Input handlers on elements with no interactive semantics.
    const handlers = POINTER_HANDLERS.filter((name) => getAttribute(element, name) !== null);
    if (handlers.length > 0 && !native && !interactiveRole && !["html", "body", "label"].includes(element.name)) {
      custom("clickable-generic", element, {
        message: `${describeElement(element)} has ${handlers.join(", ")} but no interactive role`,
        value: handlers.join(" "),
        attribute: handlers[0],
      });
    }

    // 6. Widget roles that need a tab stop but have none.
    if (role && FOCUSABLE_ROLES.has(role) && !native && getAttribute(element, "tabindex") === null) {
      let managed = false;
      for (let current = element.parent; current && current.type !== "root"; current = current.parent) {
        managed ||= current.name ? getAttribute(current, "aria-activedescendant") !== null : false;
      }
      if (!managed) {
        custom("interactive-role-not-focusable", element, {
          message: `${describeElement(element)} is not focusable`,
          value: role,
          attribute: "role",
        });
      }
    }

    // 7. Nested interactive content. Native pairs are content-model errors owned by markup.
    const tabindex = Number.parseInt(getAttribute(element, "tabindex") ?? "", 10);
    if (native || (role && WIDGET_ROLES.has(role)) || tabindex >= 0) {
      for (let outer = element.parent; outer && outer.type !== "root"; outer = outer.parent) {
        if (!outer.name) {
          continue;
        }
        const outerRole = explicitRole(outer);
        if (isNativeInteractive(outer) || (outerRole && WIDGET_ROLES.has(outerRole))) {
          if (!markupSays(element, (entry) => entry.ruleId.startsWith("element-permitted-"))) {
            custom("nested-interactive", element, {
              message: `${describeElement(element)} is an interactive element nested inside ${describeElement(outer)}`,
              value: element.name,
            });
          }
          break;
        }
      }
    }

    // 8. Accessible names the validator configuration does not check. A name that is
    //    missing only because every aria-labelledby id is absent is markup's finding.
    if (needsName(element) && !namedByValidator.has(element)) {
      const { name, unresolved, brokenLabelledby } = nameOf(element);
      if (!name && !brokenLabelledby) {
        custom("missing-accessible-name", element, {
          message: `${describeElement(element)} has no accessible name`,
          value: describeElement(element),
          ...(unresolved ? { severity: "notice", evidence: "unresolved" } : {}),
        });
      }
    }
  }

  // 9. Project component verdicts, from explicit contract fields only.
  const candidates = new Map(components.candidates.map((candidate) => [candidate.nodeId, candidate]));
  const byNodeId = new Map(elements.map((element) => [nodeId(element), element]));
  const nameFindings = new Map();
  for (const finding of findings) {
    if (finding.nodeId && (NAME_RULES.has(finding.rule.slice("semantics/".length)) || finding.rule === "semantics/missing-accessible-name")) {
      nameFindings.set(finding.nodeId, finding);
    }
  }
  const verdict = (rule, element, entry, fields) =>
    findings.push(
      findingFor({
        ...COMPONENT[rule],
        ...fields,
        rule: `component/${rule}`,
        source: locate(element, null, file),
        selector: selectorFor(element),
        nodeId: nodeId(element),
        component: componentFor(candidates.get(nodeId(element)), entry),
        expected: fields.expected ?? null,
      }),
    );
  for (const [id, entries] of contract.matches) {
    const element = byNodeId.get(id);
    if (!element || isHidden(element)) {
      continue;
    }
    for (const entry of entries) {
      if (entry.allowedElements && !entry.allowedElements.includes(element.name)) {
        verdict("disallowed-element", element, entry, {
          message: `Component "${entry.name}" (${entry.selector}) uses <${element.name}>; the contract allows ${entry.allowedElements.map((name) => `<${name}>`).join(", ")}`,
          value: element.name,
          expected: { value: entry.allowedElements.join(" "), source: { file: design?.source ?? null, line: null, column: null } },
        });
      }
      if (entry.requires?.includes("accessible-name")) {
        const existing = nameFindings.get(id);
        if (existing) {
          // One fact, one finding: the standards finding carries the component.
          existing.component = componentFor(candidates.get(id), entry);
          continue;
        }
        const { name, unresolved } = nameOf(element);
        if (!name) {
          verdict("missing-accessible-name", element, entry, {
            message: `Component "${entry.name}" (${entry.selector}) requires an accessible name; ${describeElement(element)} has none`,
            value: describeElement(element),
            ...(unresolved ? { severity: "notice", evidence: "unresolved" } : {}),
          });
        }
      }
    }
  }
  for (const entry of contract.unresolved) {
    findings.push(
      findingFor({
        ...COMPONENT["unresolved-selector"],
        rule: "component/unresolved-selector",
        evidence: "unresolved",
        message: `Contract selector for "${entry.name}" cannot be evaluated statically (${entry.reason})`,
        value: entry.selector,
        source: { file: design?.source ?? null, line: null, column: null },
        component: { name: entry.name, archetype: null, confidence: null, source: "contract", selector: entry.selector },
      }),
    );
  }

  // Authoritative identities group the remaining findings; inferred ones never do.
  for (const finding of findings) {
    const candidate = finding.nodeId ? candidates.get(finding.nodeId) : null;
    if (!finding.component && candidate?.authoritative) {
      const entry = contract.matches.get(finding.nodeId)?.[0] ?? null;
      finding.component = componentFor(candidate, entry);
    }
  }
  return findings.sort(compareFindings);
}
