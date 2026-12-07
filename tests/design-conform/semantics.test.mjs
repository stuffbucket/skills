import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  discoverComponents,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/component-discovery.mjs";
import {
  createDiscoveryDesign,
  loadDesignContract,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/design-loader.mjs";
import { loadTarget } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/document-loader.mjs";
import { nodeId, queryAll } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/dom-utils.mjs";
import { validateHtmlSource } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/html-validation.mjs";
import { MARKUP_RULES, analyzeMarkup } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/markup.mjs";
import {
  SEMANTIC_RULES,
  analyzeSemantics,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/semantics.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, "fixtures", "semantics", name);
const contractPath = fixture(path.join("contract", ".design-conform.json"));

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

async function analyze(name, design = createDiscoveryDesign()) {
  const target = await loadTarget(fixture(name), { fetchImpl: neverFetch });
  const htmlValidation = await validateHtmlSource({ source: target.html, file: target.input.identity });
  const components = discoverComponents(target, design);
  const findings = analyzeSemantics({ target, htmlValidation, design, components });
  return { target, htmlValidation, design, components, findings };
}

async function analyzeSource(source, design) {
  const target = await loadTarget("https://fixture.invalid/semantics.html", {
    fetchImpl: async () => ({ status: 200, ok: true, headers: { get: () => null }, text: async () => source }),
  });
  const htmlValidation = await validateHtmlSource({ source: target.html, file: target.input.identity });
  const components = discoverComponents(target, design);
  const findings = analyzeSemantics({ target, htmlValidation, design, components });
  return { target, findings };
}

const one = (target, selector) => {
  const nodes = queryAll(target.document, selector);
  assert.equal(nodes.length, 1, `expected exactly one match for ${selector}`);
  return nodes[0];
};
const idOf = (target, selector) => nodeId(one(target, selector));
const byRule = (findings, rule) => findings.filter((finding) => finding.rule === rule);
const atNode = (findings, id) => findings.filter((finding) => finding.nodeId === id);
const candidateFor = (components, id) => components.candidates.find((candidate) => candidate.nodeId === id);

function assertActionable(finding) {
  assert.equal(finding.domain, "semantics");
  assert.ok(["error", "warning", "notice"].includes(finding.severity), finding.rule);
  assert.ok(["source", "resolved", "inferred", "unresolved"].includes(finding.evidence), finding.rule);
  for (const field of ["message", "impact", "recommendation", "fixability", "suggestedSkill"]) {
    assert.equal(typeof finding[field], "string", `${finding.rule} ${field}`);
    assert.ok(finding[field].length > 0, `${finding.rule} ${field}`);
  }
  for (const field of ["findingId", "change", "token", "scheme"]) {
    assert.equal(finding[field], null, `${finding.rule} ${field}`);
  }
  assert.ok("component" in finding && "expected" in finding && "selector" in finding);
}

test("reports nested interactive elements and clickable generic elements", async () => {
  const { target, htmlValidation, findings } = await analyze("interactive.html");
  findings.forEach(assertActionable);
  // Inferred (strong) candidates such as div[role=button] never attach a component to findings.
  assert.ok(findings.every((finding) => finding.component === null));

  // Ownership is disjoint from markup and never claims reference or autocomplete rules.
  for (const rule of SEMANTIC_RULES) {
    assert.ok(!MARKUP_RULES.has(rule), `${rule} is owned by markup`);
  }
  assert.ok(!SEMANTIC_RULES.has("no-missing-references"));

  const clickable = byRule(findings, "semantics/clickable-generic");
  assert.deepEqual(
    clickable.map((finding) => [finding.nodeId, finding.severity, finding.evidence, finding.actual.value]),
    [
      [idOf(target, "div[onclick]"), "warning", "source", "onclick"],
      [idOf(target, "span[onkeydown]"), "warning", "source", "onkeydown"],
    ],
  );
  assert.deepEqual(clickable[0].actual.source, { file: target.input.identity, line: 9, column: 10 });
  assert.equal(clickable[0].selector, "html > body > main > div:nth-child(2)");

  const nested = byRule(findings, "semantics/nested-interactive");
  assert.deepEqual(
    nested.map((finding) => finding.nodeId),
    [idOf(target, 'a[href="/cart"] > div'), idOf(target, 'div[role="link"] > button')],
  );
  assert.match(nested[0].message, /inside <a>/);
  assert.match(nested[1].message, /role="link"/);

  // A native-in-native pair is a content-model error that markup owns; semantics does not repeat it.
  const nativePair = idOf(target, 'a[href="/native"] > button');
  assert.deepEqual(atNode(findings, nativePair), []);
  const markup = analyzeMarkup({ target, htmlValidation });
  assert.equal(byRule(atNode(markup, nativePair), "html/element-permitted-content").length, 1);

  assert.deepEqual(
    byRule(findings, "semantics/interactive-role-not-focusable").map((finding) => finding.nodeId),
    [idOf(target, 'div[role="button"]:not([tabindex])')],
  );
  const invalidRole = byRule(findings, "semantics/invalid-role");
  assert.deepEqual(invalidRole.map((finding) => [finding.nodeId, finding.severity, finding.actual.value]), [
    [idOf(target, '[role="buton"]'), "error", "buton"],
  ]);
  assert.equal(byRule(findings, "semantics/prefer-native-element").length, 3);

  // Valid generic containers, native controls with handlers, and roving-tabindex tabs are not findings.
  for (const selector of ["div.layout", "span.note", 'button[onclick="save()"]', '[role="tab"][tabindex="-1"]', 'input[type="checkbox"]', "label"]) {
    assert.deepEqual(atNode(findings, idOf(target, selector)), [], selector);
  }
});

test("reports missing labels, accessible names, document language, and empty controls", async () => {
  const { target, htmlValidation, findings } = await analyze("names.html");
  findings.forEach(assertActionable);

  const lang = byRule(findings, "semantics/document-language");
  assert.equal(lang.length, 1);
  assert.equal(lang[0].nodeId, idOf(target, "html"));
  assert.equal(lang[0].severity, "warning");
  assert.equal(lang[0].actual.value, " ");

  assert.deepEqual(
    byRule(findings, "semantics/heading-level-skip").map((finding) => [finding.nodeId, finding.actual.value]),
    [[idOf(target, "h3"), "h3"]],
  );

  const unnamed = byRule(findings, "semantics/missing-accessible-name");
  assert.deepEqual(
    unnamed.map((finding) => finding.nodeId),
    ["#email", "#plan", "#bio", "#nickname", '[role="checkbox"]', "#empty-ref-input", "svg.untitled"].map((selector) => idOf(target, selector)),
  );
  assert.ok(unnamed.every((finding) => finding.severity === "warning" && finding.evidence === "source"));

  // When every aria-labelledby id is missing and nothing else names the node, markup's
  // html/broken-aria-labelledby is the one finding; an existing but empty reference is not markup's.
  const markupFindings = analyzeMarkup({ target, htmlValidation });
  for (const selector of ["#broken-ref", "#broken-button"]) {
    const id = idOf(target, selector);
    assert.deepEqual(byRule(atNode(findings, id), "semantics/missing-accessible-name"), [], selector);
    assert.equal(byRule(atNode(markupFindings, id), "html/broken-aria-labelledby").length, 1, selector);
  }
  assert.deepEqual(byRule(atNode(markupFindings, idOf(target, "#empty-ref-input")), "html/broken-aria-labelledby"), []);

  // Labelled controls are named; hidden inputs and submit buttons need no label.
  for (const selector of ["#first", "label > input", '[aria-label="Search"]', '[aria-labelledby="phone-label"]', "input[title]", '[type="hidden"]', '[type="submit"]', '[role="switch"]', "svg.titled"]) {
    assert.deepEqual(byRule(atNode(findings, idOf(target, selector)), "semantics/missing-accessible-name"), [], selector);
  }

  // The broken label reference belongs to markup only.
  const brokenLabel = idOf(target, 'label[for="missing-input"]');
  assert.deepEqual(atNode(findings, brokenLabel), []);
  const markup = analyzeMarkup({ target, htmlValidation });
  assert.equal(byRule(atNode(markup, brokenLabel), "html/broken-label-for").length, 1);

  // Invalid autocomplete is a markup attribute finding, not a semantic one.
  assert.ok(MARKUP_RULES.has("valid-autocomplete"));
  assert.ok(!SEMANTIC_RULES.has("valid-autocomplete"));
  assert.deepEqual(atNode(findings, idOf(target, "#email")).map((finding) => finding.rule), ["semantics/missing-accessible-name"]);

  // Empty controls come from the mapped validator rules.
  const emptyButtons = byRule(findings, "semantics/text-content");
  assert.deepEqual(
    emptyButtons.map((finding) => [finding.nodeId, finding.severity, finding.evidence]),
    [
      [idOf(target, "button:empty"), "warning", "source"],
      // Content of an undefined custom element is not static evidence of an empty name.
      [idOf(target, "button:has(my-icon)"), "notice", "unresolved"],
    ],
  );
  assert.equal(byRule(findings, "semantics/wcag/h30")[0].nodeId, idOf(target, 'a[href="/help"]'));
  assert.equal(byRule(findings, "semantics/wcag/h37")[0].nodeId, idOf(target, "img"));

  // A missing lang attribute is already a markup finding, so semantics does not repeat it.
  const missing = await analyze("no-lang.html");
  assert.deepEqual(byRule(missing.findings, "semantics/document-language"), []);
  const missingMarkup = analyzeMarkup({ target: missing.target, htmlValidation: missing.htmlValidation });
  assert.equal(byRule(missingMarkup, "html/element-required-attributes").length, 1);
});

test("treats custom elements and data-ui markers as authoritative identities", async () => {
  const { target, components, findings } = await analyze("markers.html");

  const header = candidateFor(components, idOf(target, "site-header"));
  assert.equal(header.identity, "site-header");
  assert.equal(header.confidence, "authoritative");
  assert.equal(header.authoritative, true);
  assert.deepEqual(header.evidence, [{ kind: "custom-element", value: "site-header" }]);

  const button = candidateFor(components, idOf(target, '[data-ui="button"]'));
  assert.equal(button.identity, "button");
  assert.equal(button.authoritative, true);
  assert.ok(button.evidence.some((entry) => entry.kind === "marker" && entry.value === 'data-ui="button"'));

  const card = candidateFor(components, idOf(target, '[data-component="product-card"]'));
  assert.equal(card.identity, "product-card");
  assert.equal(card.confidence, "authoritative");

  // An empty marker is not an identity.
  const empty = candidateFor(components, idOf(target, '[data-ui=""]'));
  assert.ok(!empty || (empty.authoritative === false && empty.identity === null));

  // Text content is never identity evidence; a class vocabulary hit alone is weak.
  const textual = candidateFor(components, idOf(target, "div.card"));
  assert.equal(textual.authoritative, false);
  assert.equal(textual.identity, null);
  assert.equal(textual.confidence, "weak");
  assert.equal(textual.archetype, "card");
  for (const candidate of components.candidates) {
    assert.ok(candidate.evidence.every((entry) => entry.kind !== "text"));
    assert.match(candidate.fingerprint, /^fp:[0-9a-f]{16}$/);
  }

  // Markers group standards findings but no contract exists, so there are no component verdicts.
  assert.deepEqual(findings.filter((finding) => finding.rule.startsWith("component/")), []);
  const grouped = atNode(findings, idOf(target, '[data-ui="icon-button"]'));
  assert.deepEqual(grouped.map((finding) => finding.rule), ["semantics/text-content"]);
  assert.deepEqual(grouped[0].component, {
    name: "icon-button",
    archetype: "button",
    confidence: "authoritative",
    source: "marker",
    selector: null,
  });
  // Unmapped authoritative identities are suggested for review.
  assert.deepEqual(
    components.suggestions.map((suggestion) => suggestion.selector),
    ['[data-component="product-card"]', '[data-ui="button"]', '[data-ui="icon-button"]', "site-header"],
  );
});

test("infers native semantic archetypes with strong evidence", async () => {
  const { target, components } = await analyze("native.html");
  const expectations = [
    ["body > header", "banner", { kind: "element", value: "header" }],
    ["nav", "navigation", { kind: "element", value: "nav" }],
    ['form[role="search"]', "search", { kind: "role", value: "search" }],
    ["[aria-expanded]", "disclosure-button", { kind: "aria-state", value: "aria-expanded" }],
    ["[aria-haspopup]", "menu-button", { kind: "aria-state", value: "aria-haspopup" }],
    ['input[type="checkbox"]', "checkbox", { kind: "element", value: 'input[type="checkbox"]' }],
    ['[role="dialog"]', "dialog", { kind: "role", value: "dialog" }],
    ['[role="tab"]', "tab", { kind: "role", value: "tab" }],
  ];
  for (const [selector, archetype, evidence] of expectations) {
    const candidate = candidateFor(components, idOf(target, selector));
    assert.ok(candidate, selector);
    assert.equal(candidate.archetype, archetype, selector);
    assert.equal(candidate.confidence, "strong", selector);
    assert.equal(candidate.authoritative, false, selector);
    assert.equal(candidate.identity, null, selector);
    assert.ok(
      candidate.evidence.some((entry) => entry.kind === evidence.kind && entry.value === evidence.value),
      `${selector} evidence ${JSON.stringify(candidate.evidence)}`,
    );
  }
  // Plain generic containers are not candidates.
  for (const selector of ["div.wrapper", "div.wrapper > span"]) {
    assert.equal(candidateFor(components, idOf(target, selector)), undefined, selector);
  }
  // Candidates are in document order and deterministic.
  const again = discoverComponents(target, createDiscoveryDesign());
  assert.deepEqual(again, components);
  const order = components.candidates.map((candidate) => Number(candidate.nodeId.slice(1)));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("clusters repeated structural fingerprints and reports an outlier", async () => {
  const { target, components, findings } = await analyze("cluster.html");
  const cards = queryAll(target.document, "article").map(nodeId);
  assert.equal(cards.length, 4);

  const cluster = components.clusters.find((entry) => entry.members.includes(cards[0]));
  assert.ok(cluster);
  assert.equal(cluster.stable, true);
  assert.deepEqual(cluster.members, cards);
  assert.equal(cluster.size, 4);
  assert.equal(cluster.signature, "article.product-card");
  assert.deepEqual(cluster.outliers.map((outlier) => outlier.nodeId), [cards[3]]);
  assert.deepEqual(cluster.outliers[0].differences, [
    { aspect: "children", expected: ["img", "h3", "p", "a"], actual: ["img", "h3", "p"] },
  ]);

  // Framework attributes, state classes, BEM modifiers and repeated runs do not change the fingerprint.
  const prints = cards.map((id) => candidateFor(components, id).fingerprint);
  assert.equal(new Set(prints.slice(0, 3)).size, 1);
  assert.notEqual(prints[3], prints[0]);
  assert.equal(cluster.fingerprint, prints[0]);

  for (const id of cards) {
    const candidate = candidateFor(components, id);
    assert.equal(candidate.archetype, "card");
    assert.equal(candidate.confidence, "probable");
    assert.equal(candidate.authoritative, false);
    assert.ok(candidate.evidence.some((entry) => entry.kind === "class" && entry.value === "product-card"));
    assert.ok(candidate.evidence.some((entry) => entry.kind === "cluster"));
  }

  const suggestion = components.suggestions.find((entry) => entry.selector === ".product-card");
  assert.deepEqual(
    { ...suggestion, members: undefined },
    { name: "product-card", selector: ".product-card", archetype: "card", confidence: "probable", cluster: cluster.id, matches: 4, members: undefined },
  );
  assert.deepEqual(suggestion.members, cards);

  // Outliers are discovery output, not findings.
  assert.deepEqual(findings, []);

  // React and Vue private runtime properties are never read.
  for (const node of queryAll(target.document, "article")) {
    node.__reactFiber$abc = { elementType: { name: "FeaturedCard" } };
    node.__reactProps$abc = { variant: "featured" };
    node.__vueParentComponent = { type: { name: "ProductCard" } };
  }
  assert.deepEqual(discoverComponents(target, createDiscoveryDesign()), components);
});

test("suggests selectors that match case-sensitive and CSS-module classes", async () => {
  const { target, components } = await analyze("modules.html");
  const members = (selector) => queryAll(target.document, selector).map(nodeId);
  const bySelector = new Map(components.suggestions.map((suggestion) => [suggestion.selector, suggestion]));

  const tile = bySelector.get('[class*="ProductTile_root__"]');
  assert.ok(tile, JSON.stringify([...bySelector.keys()]));
  assert.equal(tile.name, "product-tile-root");
  assert.equal(tile.archetype, "card");
  assert.deepEqual(tile.members, members("main > div:nth-child(-n+2)"));

  const promo = bySelector.get(".PromoCard");
  assert.ok(promo);
  assert.equal(promo.name, "promo-card");
  assert.equal(promo.matches, 2);

  // A semantic class sharing a utility prefix is kept.
  assert.equal(bySelector.get(".content-card")?.archetype, "card");

  // Repeated phrasing content is not a component structure.
  for (const id of members("p")) {
    assert.equal(candidateFor(components, id), undefined);
  }
  for (const suggestion of components.suggestions) {
    assert.match(suggestion.name, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
  }
});

test("keeps hashed utility-only structures unknown", async () => {
  const { target, components, findings } = await analyze("hashed.html");
  const blocks = queryAll(target.document, "main > div").map(nodeId);
  assert.equal(blocks.length, 3);

  for (const id of blocks) {
    const candidate = candidateFor(components, id);
    assert.ok(candidate, id);
    assert.equal(candidate.confidence, "unknown");
    assert.equal(candidate.identity, null);
    assert.equal(candidate.archetype, null);
    assert.equal(candidate.authoritative, false);
    assert.ok(candidate.evidence.every((entry) => entry.kind !== "class"));
  }
  const cluster = components.clusters.find((entry) => entry.members.includes(blocks[0]));
  assert.equal(cluster.stable, false);
  assert.deepEqual(cluster.members, blocks);
  assert.deepEqual(cluster.outliers, []);

  // No stable selector exists, so nothing is suggested and no verdict is possible.
  assert.deepEqual(components.suggestions, []);
  assert.deepEqual(findings, []);
});

test("does not emit project component verdicts from probable inference", async () => {
  const contract = {
    ...createDiscoveryDesign(),
    mode: "conformance",
    components: [{ name: "button", selector: '[data-ui="button"]', allowedElements: ["button"], requires: ["accessible-name"] }],
  };
  for (const design of [createDiscoveryDesign(), contract]) {
    const { target, components, findings } = await analyze("probable.html", design);

    const buttons = queryAll(target.document, "div.btn").map((node) => candidateFor(components, nodeId(node)));
    assert.deepEqual(buttons.map((candidate) => [candidate.archetype, candidate.confidence, candidate.authoritative]), [
      ["button", "weak", false],
      ["button", "weak", false],
    ]);
    const cards = queryAll(target.document, "div.card").map((node) => candidateFor(components, nodeId(node)));
    assert.deepEqual(cards.map((candidate) => [candidate.archetype, candidate.confidence, candidate.authoritative]), [
      ["card", "probable", false],
      ["card", "probable", false],
    ]);
    assert.ok(components.candidates.every((candidate) => candidate.authoritative === false && candidate.identity === null));

    // Neither component verdicts nor standards findings are invented from inferred identity.
    assert.deepEqual(findings, []);
  }
});

test("emits project component verdicts for reviewed contract mappings", async () => {
  const design = await loadDesignContract(contractPath);
  const { target, components, findings } = await analyze("contract.html", design);
  findings.forEach(assertActionable);

  const divButton = idOf(target, 'div[data-ui="button"]');
  const emptyButton = idOf(target, 'button[data-ui="button"]:empty');
  const unnamedPromo = idOf(target, ".promo-panel:not([aria-label])");

  const disallowed = byRule(findings, "component/disallowed-element");
  assert.equal(disallowed.length, 1);
  assert.equal(disallowed[0].nodeId, divButton);
  assert.equal(disallowed[0].severity, "warning");
  assert.equal(disallowed[0].evidence, "source");
  assert.equal(disallowed[0].suggestedSkill, "design-normalize");
  assert.equal(disallowed[0].actual.value, "div");
  assert.deepEqual(disallowed[0].expected, { value: "button", source: { file: design.source, line: null, column: null } });
  assert.deepEqual(disallowed[0].component, {
    name: "button",
    archetype: null,
    confidence: "authoritative",
    source: "contract",
    selector: '[data-ui="button"]',
  });

  const unnamed = byRule(findings, "component/missing-accessible-name");
  assert.deepEqual(unnamed.map((finding) => finding.nodeId), [divButton, unnamedPromo]);
  assert.ok(unnamed.every((finding) => finding.component.source === "contract"));
  assert.equal(unnamed[1].component.name, "promo-panel");

  // The standards finding for the same missing name carries the component instead of a second finding.
  const empty = atNode(findings, emptyButton);
  assert.deepEqual(empty.map((finding) => finding.rule), ["semantics/text-content"]);
  assert.equal(empty[0].component.name, "button");

  // Satisfied mappings and inferred cards produce nothing.
  for (const selector of ['button[data-ui="button"]:not(:empty)', '.promo-panel[aria-label]', "nav.breadcrumbs"]) {
    assert.deepEqual(atNode(findings, idOf(target, selector)), [], selector);
  }
  for (const node of queryAll(target.document, "div.card")) {
    assert.deepEqual(atNode(findings, nodeId(node)), []);
    assert.equal(candidateFor(components, nodeId(node)).authoritative, false);
  }

  // Reviewed mappings make the matched nodes authoritative identities.
  const mapped = candidateFor(components, emptyButton);
  assert.equal(mapped.identity, "button");
  assert.equal(mapped.authoritative, true);
  assert.ok(mapped.evidence.some((entry) => entry.kind === "contract" && entry.value === '[data-ui="button"]'));
  assert.equal(candidateFor(components, unnamedPromo).identity, "promo-panel");

  // A contract selector the matcher cannot evaluate is reported as unresolved, never guessed.
  const unresolved = byRule(findings, "component/unresolved-selector");
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].severity, "notice");
  assert.equal(unresolved[0].evidence, "unresolved");
  assert.equal(unresolved[0].nodeId, null);
  assert.equal(unresolved[0].component.name, "legacy-widget");
  assert.deepEqual(components.unresolved.map((entry) => entry.name), ["legacy-widget"]);
  // Mapped selectors are not re-suggested.
  assert.ok(!components.suggestions.some((suggestion) => suggestion.selector === ".promo-panel"));
});

test("rejects component names prohibited by the element's effective role", async () => {
  const design = {
    ...createDiscoveryDesign(),
    mode: "conformance",
    source: "/virtual/.design-conform.json",
    components: [
      { name: "generic", selector: ".named-generic", requires: ["accessible-name"] },
      { name: "presentational", selector: ".named-none", requires: ["accessible-name"] },
      { name: "true-presentational", selector: ".true-presentational", requires: ["accessible-name"] },
      { name: "presentational-anchor", selector: ".presentational-anchor", requires: ["accessible-name"] },
      { name: "presentational-button", selector: ".presentational-button", requires: ["accessible-name"] },
      { name: "presentational-select", selector: ".presentational-select", requires: ["accessible-name"] },
      { name: "presentational-nav", selector: ".presentational-nav", requires: ["accessible-name"] },
      { name: "region", selector: ".named-region", requires: ["accessible-name"] },
    ],
  };
  const { target, findings } = await analyzeSource(`<!doctype html>
<html lang="en"><head><title>Names</title></head><body><main>
  <div class="named-generic" aria-label="Ignored generic name"></div>
  <div class="named-none" role="none" aria-labelledby="none-label"></div>
  <span id="none-label">Ignored generic name after role conflict</span>
  <div class="true-presentational" role="presentation">Visible but unnamed</div>
  <a class="presentational-anchor" role="none" aria-label="Label"></a>
  <button class="presentational-button" role="none" aria-label="Save"></button>
  <select class="presentational-select" role="none" aria-label="Plan"><option>Basic</option></select>
  <nav class="presentational-nav" role="none" aria-label="Primary"></nav>
  <section class="named-region" aria-label="Supported region name"></section>
</main></body></html>`, design);
  findings.forEach(assertActionable);

  assert.deepEqual(
    byRule(findings, "component/missing-accessible-name").map((finding) => [finding.nodeId, finding.component.name]),
    [
      [idOf(target, ".named-generic"), "generic"],
      [idOf(target, ".named-none"), "presentational"],
      [idOf(target, ".true-presentational"), "true-presentational"],
      [idOf(target, ".presentational-anchor"), "presentational-anchor"],
    ],
  );
  for (const selector of [".presentational-button", ".presentational-select", ".presentational-nav", ".named-region"]) {
    assert.deepEqual(byRule(atNode(findings, idOf(target, selector)), "component/missing-accessible-name"), [], selector);
  }
});

test("restores authoritative implicit roles after presentational-role conflicts", async () => {
  const cases = [
    ["datalist", '<datalist class="case-datalist" role="none" aria-label="Choices"><option value="one"></option></datalist>', false],
    ["address", '<address class="case-address" role="none" aria-label="Contact"></address>', false],
    ["separator", '<hr class="case-separator" role="none" aria-label="Topics">', false],
    ["math", '<math class="case-math" role="none" aria-label="Equation"></math>', false],
    ["listitem", '<ul><li class="case-listitem" role="none" aria-label="Entry"></li></ul>', false],
    ["optgroup", '<select aria-label="Plan"><optgroup class="case-optgroup" role="none" aria-label="Paid"><option>Pro</option></optgroup></select>', false],
    ["gridcell", '<table role="grid" aria-label="Grid"><tbody><tr><td class="case-gridcell" role="none" aria-label="Value"></td></tr></tbody></table>', false],
    ["treegridcell", '<table role="treegrid" aria-label="Tree"><tbody><tr><td class="case-treegridcell" role="none" aria-label="Value"></td></tr></tbody></table>', false],
    ["ignored-table-presentation", '<table role="none" aria-label="Data"><tbody><tr><td class="case-ignored-table-presentation" role="none" aria-label="Value"></td></tr></tbody></table>', false],
    ["effective-table-presentation", '<table role="none"><tbody><tr><td class="case-effective-table-presentation" role="none" aria-label="Ignored"></td></tr></tbody></table>', true],
    ["rowheader", '<table aria-label="Rows"><tbody><tr><th class="case-rowheader" scope="row" role="none" aria-label="Name"></th></tr></tbody></table>', false],
    ["listed-input", '<datalist id="values"><option value="one"></option></datalist><input class="case-listed-input" type="color" list="values" role="none" aria-label="Value">', false],
    ["password-input", '<input class="case-password-input" type="password" role="none" aria-label="Password">', false],
    ["multiple-select", '<select class="case-multiple-select" multiple role="none" aria-label="Plans"><option>Pro</option></select>', false],
    ["sized-select", '<select class="case-sized-select" size="2" role="none" aria-label="Plans"><option>Pro</option></select>', false],
    ["linked-anchor", '<a class="case-linked-anchor" href="/target" role="none" aria-label="Target"></a>', false],
    ["named-section", '<section class="case-named-section" role="none" aria-label="Updates"></section>', false],
    ["scoped-header", '<article><header class="case-scoped-header" role="none" aria-label="Article"></header></article>', true],
    ["role-scoped-footer", '<div role="region"><footer class="case-role-scoped-footer" role="none" aria-label="Region"></footer></div>', true],
    ["unlinked-anchor", '<a class="case-unlinked-anchor" role="none" aria-label="Ignored"></a>', true],
    ["orphan-listitem", '<li class="case-orphan-listitem" role="none" aria-label="Ignored"></li>', true],
    ["unnamed-section", '<section class="case-unnamed-section" role="none" tabindex="0" title="Ignored"></section>', true],
  ];
  const design = {
    ...createDiscoveryDesign(),
    mode: "conformance",
    source: "/virtual/.design-conform.json",
    components: cases.map(([name]) => ({
      name,
      selector: `.case-${name}`,
      requires: ["accessible-name"],
    })),
  };
  const source = `<!doctype html><html lang="en"><head><title>Roles</title></head><body><main>${cases.map(([, html]) => html).join("")}</main></body></html>`;
  const { target, findings } = await analyzeSource(source, design);
  findings.forEach(assertActionable);

  const missing = new Set(byRule(findings, "component/missing-accessible-name").map((finding) => finding.component.name));
  for (const [name, , expectedMissing] of cases) {
    assert.equal(missing.has(name), expectedMissing, name);
    const selector = `.case-${name}`;
    assert.equal(queryAll(target.document, selector).length, 1, selector);
  }
});

test("accepts only static standard CSS as contract selector authority", async () => {
  const mapping = (name, selector, extra = {}) => ({ name, selector, ...extra });
  const design = {
    ...createDiscoveryDesign(),
    mode: "conformance",
    source: "/virtual/.design-conform.json",
    components: [
      // Runtime-state pseudos match zero nodes statically, which would silently check nothing.
      mapping("hover-button", "button:hover", { requires: ["accessible-name"] }),
      mapping("focus-region", "main:focus-within", { allowedElements: ["main"] }),
      mapping("visited-link", "a:visited"),
      mapping("target-panel", "section:target"),
      // css-select text and jQuery extensions currently match and would become authoritative.
      mapping("text-card", 'div:contains("Inferred only")', { allowedElements: ["section"] }),
      mapping("jquery-button", ":button", { allowedElements: ["div"] }),
      mapping("nested-text", 'main :is(div:icontains("inferred"))', { allowedElements: ["section"] }),
      // Malformed or relative selectors.
      mapping("dangling", "nav >", { allowedElements: ["div"] }),
      mapping("leading", "> a", { allowedElements: ["div"] }),
      mapping("trailing-list", "nav,"),
      mapping("blank", "   "),
      mapping("pseudo-element", "p::before"),
      mapping("nth-of", "div:nth-child(2 of .card)"),
      // Supported static structural selectors.
      mapping("first-promo", ".promo-panel:first-of-type", { requires: ["accessible-name"] }),
      mapping("crumbs", "nav:has(> a):not([hidden])", { allowedElements: ["nav"] }),
    ],
  };
  const { target, components, findings } = await analyze("contract.html", design);

  const rejected = [
    "hover-button", "focus-region", "visited-link", "target-panel", "text-card", "jquery-button",
    "nested-text", "dangling", "leading", "trailing-list", "blank", "pseudo-element", "nth-of",
  ];
  assert.deepEqual(components.unresolved.map((entry) => entry.name), rejected);
  const unresolved = byRule(findings, "component/unresolved-selector");
  assert.deepEqual(unresolved.map((finding) => finding.component.name).sort(), [...rejected].sort());
  assert.ok(unresolved.every((finding) => finding.evidence === "unresolved" && finding.nodeId === null));
  assert.match(unresolved.find((finding) => finding.component.name === "hover-button").message, /:hover/);
  // Rejection happens before css-select, so the reason is the static validator's.
  assert.match(unresolved.find((finding) => finding.component.name === "nth-of").message, /An\+B/);
  assert.match(unresolved.find((finding) => finding.component.name === "dangling").message, /dangling combinator/);

  // Rejected selectors never match: the inferred cards stay non-authoritative with no verdicts.
  for (const node of queryAll(target.document, "div.card")) {
    const candidate = candidateFor(components, nodeId(node));
    assert.equal(candidate.authoritative, false);
    assert.ok(candidate.evidence.every((entry) => entry.kind !== "contract"));
    assert.deepEqual(atNode(findings, nodeId(node)), []);
  }
  assert.deepEqual(byRule(findings, "component/disallowed-element"), []);

  // Supported structural pseudos resolve and produce verdicts.
  const firstPromo = idOf(target, ".promo-panel:not([aria-label])");
  assert.equal(candidateFor(components, firstPromo).identity, "first-promo");
  assert.deepEqual(
    byRule(findings, "component/missing-accessible-name").map((finding) => [finding.nodeId, finding.component.name]),
    [[firstPromo, "first-promo"]],
  );
  assert.equal(candidateFor(components, idOf(target, "nav.breadcrumbs")).identity, "crumbs");
});
