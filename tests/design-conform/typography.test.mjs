import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeColors, inventoryColors } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/colors.mjs";
import { parseStylesheet } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/css-model.mjs";
import {
  createDiscoveryDesign,
  loadDesignContract,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/design-loader.mjs";
import { loadTarget } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/document-loader.mjs";
import { nodeId, queryAll } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/dom-utils.mjs";
import {
  analyzeTypography,
  checkFontFace,
  collectFontFaces,
  inventoryTypography,
  typographyChecks,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/typography.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (...parts) => path.join(here, "fixtures", "typography", ...parts);
const contractPath = fixture("design", ".design-conform.json");
const brokenContractPath = fixture("design-broken", ".design-conform.json");
const canonicalCss = fixture("design", "type.css");

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

const BOTH = ["light", "dark"];
const VERDICT_RULES = [
  "typography/off-stack",
  "typography/token-bypass",
  "typography/off-scale",
  "typography/token-value-drift",
  "typography/undeclared-token",
  "typography/missing-font-weight",
  "typography/missing-font-style",
  "typography/font-face-unresolved",
];
const TOKEN_RULES = ["typography/token-bypass", "typography/off-scale", "typography/token-value-drift", "typography/undeclared-token"];
const TYPOGRAPHY_PROPERTIES = new Set([
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "font-stretch",
  "font-variation-settings",
  "font",
  "src",
]);

/**
 * Load a fixture page. Several pages link the canonical design CSS from outside
 * their own directory; local files outside the target root are read only when
 * supplied explicitly, so supply exactly those, as a user would with --stylesheet.
 */
async function loadFixtureTarget(htmlPath) {
  const probe = await loadTarget(htmlPath, { fetchImpl: neverFetch });
  const outside = probe.capabilities.unavailableStylesheets.filter((entry) => entry.reason === "outside-root").map((entry) => entry.resolved);
  return outside.length === 0 ? probe : loadTarget(htmlPath, { fetchImpl: neverFetch, extraStylesheets: [...new Set(outside)] });
}

async function analyze(name, { design, schemes } = {}) {
  const snapshot = design ?? (await loadDesignContract(contractPath));
  const target = await loadFixtureTarget(fixture("site", name));
  const context = { target, design: snapshot, schemes };
  return { target, design: snapshot, context, findings: analyzeTypography(context) };
}

const byRule = (findings, rule) => findings.filter((finding) => finding.rule === rule);

function assertActionable(finding) {
  assert.equal(finding.domain, "typography");
  assert.ok(finding.rule.startsWith("typography/"), finding.rule);
  assert.ok(["error", "warning", "notice"].includes(finding.severity), finding.rule);
  assert.ok(["source", "resolved", "unresolved"].includes(finding.evidence), finding.rule);
  assert.ok(["deterministic", "judgment", "manual"].includes(finding.fixability), finding.rule);
  for (const field of ["message", "impact", "recommendation", "suggestedSkill"]) {
    assert.equal(typeof finding[field], "string", `${finding.rule} ${field}`);
    assert.ok(finding[field].length > 0, `${finding.rule} ${field}`);
  }
  assert.equal(finding.suggestedSkill, "design-typeset");
  for (const field of ["findingId", "change", "component"]) {
    assert.equal(finding[field], null, `${finding.rule} ${field}`);
  }
  assert.ok(finding.nodeId === null || /^n\d+$/.test(finding.nodeId), `${finding.rule} nodeId`);
  assert.ok("expected" in finding && "scheme" in finding && "selector" in finding && "token" in finding);
  assert.equal(typeof finding.actual.value, "string", `${finding.rule} actual.value`);
  assert.equal(typeof finding.actual.source.file, "string", `${finding.rule} actual.source.file`);
  // Typography owns only typography properties, descriptors, and typography tokens; never color properties.
  const property = finding.actual.property;
  assert.ok(property === null || TYPOGRAPHY_PROPERTIES.has(property) || property.startsWith("--"), `${finding.rule} ${property}`);
  assert.ok(!(property ?? "").startsWith("--color-"), `${finding.rule} must not own color tokens`);
}

// ---------------------------------------------------------------------------

test("reports off-stack family only when approved stacks are configured", async () => {
  const { findings, target, design, context } = await analyze("stack.html");
  findings.forEach(assertActionable);
  const html = fixture("site", "stack.html");
  const paragraph = nodeId(queryAll(target.document, "p")[0]);

  const offStack = byRule(findings, "typography/off-stack");
  assert.deepEqual(
    offStack.map((finding) => [finding.selector, finding.scheme, finding.evidence, finding.nodeId, finding.actual.value, finding.actual.family]),
    [
      [".legacy", null, "source", null, 'Georgia, "Times New Roman", serif', "Georgia"],
      [".display", null, "resolved", null, "var(--font-display)", "Comic Neue"],
      [".tint", null, "source", null, "Georgia", "Georgia"],
      ["html > body > p", null, "source", paragraph, "Papyrus, fantasy", "Papyrus"],
    ],
  );
  const legacy = offStack[0];
  assert.deepEqual(legacy.actual.source, { file: html, line: 10, column: 17 });
  assert.equal(legacy.actual.property, "font-family");
  assert.equal(legacy.fixability, "judgment");
  assert.equal(legacy.expected.source.file, design.source, "approved stacks come from the contract");
  assert.deepEqual(legacy.expected.families, ["Brand Sans", "system-ui", "sans-serif", "Brand Mono"]);
  assert.equal(offStack[1].actual.resolved, '"Comic Neue", cursive');
  assert.equal(offStack[3].actual.source.line, 20);

  // Approved first choices (case-insensitive), approved generics, aliases that resolve to approved stacks,
  // and CSS-wide keywords are not off-stack.
  for (const selector of ["body", ".code", ".alias", ".generic", ".reset"]) {
    assert.ok(!offStack.some((finding) => finding.selector === selector), selector);
  }
  assert.deepEqual(
    byRule(findings, "typography/undeclared-token").map((finding) => [finding.token, finding.selector, finding.actual.source.line]),
    [["--font-display", ":root", 13]],
  );

  // Typography never reports the color declaration that shares a rule with a family.
  assert.ok(!findings.some((finding) => finding.actual.property === "color"));
  assert.ok(analyzeColors(context).every((finding) => finding.domain === "colors"));

  const checks = typographyChecks(context);
  assert.equal(checks.mode, "conformance");
  assert.equal(checks.stacks.status, "enforced");
  assert.equal(checks.tokens.status, "canonical");
  assert.deepEqual(checks.tokens.schemes, { light: "canonical", dark: "canonical" });
  assert.equal(checks.fontFaces.findings, true);

  // No configured families: no off-stack verdicts, other conformance checks continue.
  const noStacks = { ...design, typography: { ...design.typography, families: [] } };
  const withoutStacks = analyzeTypography({ target, design: noStacks });
  assert.deepEqual(byRule(withoutStacks, "typography/off-stack"), []);
  assert.equal(byRule(withoutStacks, "typography/undeclared-token").length, 1);
  assert.equal(typographyChecks({ target, design: noStacks }).stacks.status, "not-configured");

  const discovery = analyzeTypography({ target, design: createDiscoveryDesign() });
  assert.deepEqual(byRule(discovery, "typography/off-stack"), []);
});

test("reports size, weight, line-height, and letter-spacing token bypass", async () => {
  const { findings, target } = await analyze("bypass.html");
  findings.forEach(assertActionable);
  const html = fixture("site", "bypass.html");
  const [inline] = target.styleAttributes;

  const bypass = byRule(findings, "typography/token-bypass");
  assert.deepEqual(
    bypass.map((finding) => [finding.selector, finding.scheme, finding.token, finding.actual.property, finding.actual.value, finding.actual.resolved]),
    [
      [".a", null, "--text-lg", "font-size", "1.25rem", "1.25rem"],
      [".c", null, "--font-weight-bold", "font-weight", "bold", "700"],
      [".e", null, "--leading-normal", "line-height", "1.50", "1.5"],
      [".g", null, "--tracking-wide", "letter-spacing", "0.02em", "0.02em"],
      [".stack", null, "--font-sans", "font-family", '"Brand Sans", system-ui, sans-serif', '"brand sans", system-ui, sans-serif'],
      [inline.selector, null, "--text-sm", "font-size", "0.875rem", "0.875rem"],
    ],
  );
  const size = bypass[0];
  assert.equal(size.evidence, "source");
  assert.equal(size.fixability, "deterministic");
  assert.match(size.recommendation, /var\(--text-lg\)/);
  assert.deepEqual(size.actual.source, { file: html, line: 8, column: 12 });
  assert.deepEqual(size.expected, {
    value: "1.25rem",
    resolved: "1.25rem",
    source: { file: canonicalCss, line: 8, column: 3 },
  });
  assert.equal(bypass[1].expected.value, "700");
  assert.equal(bypass[5].nodeId, inline.nodeId);
  assert.equal(bypass[5].actual.source.line, 23);

  const offScale = byRule(findings, "typography/off-scale");
  assert.deepEqual(
    offScale.map((finding) => [finding.selector, finding.scheme, finding.actual.property, finding.actual.value, finding.expected]),
    [
      [".b", null, "font-size", "15px", null],
      [".d", null, "font-weight", "600", null],
      [".f", null, "line-height", "1.35", null],
      [".h", null, "letter-spacing", "1px", null],
    ],
  );
  assert.ok(offScale.every((finding) => finding.fixability === "judgment" && finding.evidence === "source"));

  // Token references, CSS-wide/initial keywords, and properties without a token scale are conforming.
  for (const selector of [".ok", ".keyword", ".style"]) {
    assert.ok(!findings.some((finding) => finding.selector === selector), selector);
  }
  assert.equal(findings.length, 10);
});

test("reports target typography token value drift with dual provenance", async () => {
  const { findings } = await analyze("drift.html");
  findings.forEach(assertActionable);
  const html = fixture("site", "drift.html");

  const drift = byRule(findings, "typography/token-value-drift");
  assert.deepEqual(
    drift.map((finding) => [
      finding.token,
      finding.scheme,
      finding.selector,
      finding.evidence,
      finding.actual.value,
      finding.actual.resolved,
      finding.expected.value,
    ]),
    [
      ["--text-base", null, ":root", "source", "17px", "17px", "1rem"],
      ["--leading-tight", null, ":root", "resolved", "var(--leading-normal)", "1.5", "1.2"],
      ["--tracking-wide", "dark", ":root", "source", "0.05em", "0.05em", "0.02em"],
      ["--text-sm", null, "main .card", "source", "13px", "13px", "0.875rem"],
    ],
  );
  const [base, leading, tracking] = drift;
  assert.deepEqual(base.expected, { value: "1rem", resolved: "1rem", source: { file: canonicalCss, line: 7, column: 3 } });
  assert.deepEqual(base.actual.source, { file: html, line: 9, column: 9 });
  assert.equal(base.actual.property, "--text-base");
  assert.equal(base.fixability, "deterministic");
  assert.deepEqual(leading.expected.source, { file: canonicalCss, line: 9, column: 3 });
  assert.equal(leading.actual.source.line, 11);
  assert.deepEqual(tracking.actual.source, { file: html, line: 16, column: 17 });

  // Normalized equality is not drift: bold === 700, family names compare case-insensitively.
  assert.ok(!drift.some((finding) => finding.token === "--font-weight-bold" || finding.token === "--font-sans"));
  assert.ok(!drift.some((finding) => finding.token === "--tracking-wide" && finding.scheme !== "dark"));

  assert.deepEqual(
    byRule(findings, "typography/undeclared-token").map((finding) => [finding.token, finding.scheme, finding.selector, finding.actual.source.line, finding.expected]),
    [["--font-size-hero", null, ":root", 12, null]],
  );
  assert.equal(findings.length, 5);
});

test("reports missing local weight only when font-face inventory is complete", async () => {
  const { findings, target } = await analyze("faces.html");
  findings.forEach(assertActionable);
  const facesCss = fixture("site", "css", "faces.css");
  const [inline] = target.styleAttributes;

  const inventory = collectFontFaces(target.stylesheets, BOTH);
  assert.deepEqual(inventory.schemes, BOTH);
  assert.deepEqual(inventory.incomplete, { light: [], dark: [] });
  const sans = inventory.families["brand sans"];
  assert.equal(sans.name, "Brand Sans");
  assert.deepEqual(
    sans.faces.map((face) => [face.weight.min, face.weight.max, face.style.kind, face.source.line]),
    [
      [400, 400, "normal", 1],
      [700, 700, "normal", 7],
    ],
  );
  assert.equal(sans.faces[0].source.file, facesCss);
  assert.deepEqual(
    inventory.families["brand mono"].faces.map((face) => [face.weight.min, face.weight.max, face.style.kind]),
    [[100, 900, "oblique"]],
  );
  assert.equal(checkFontFace(inventory, "Brand Sans", { weight: 600, style: null }, "light").status, "missing-weight");
  assert.equal(checkFontFace(inventory, "brand sans", { weight: 700, style: "normal" }, "light").status, "present");
  assert.equal(checkFontFace(inventory, "Brand Sans", { weight: null, style: "italic" }, "dark").status, "missing-style");
  assert.equal(checkFontFace(inventory, "Brand Mono", { weight: 350, style: null }, "light").status, "present");
  assert.equal(checkFontFace(inventory, "Brand Mono", { weight: 400, style: "italic" }, "light").status, "present", "italic falls back to oblique");
  assert.equal(checkFontFace(inventory, "sans-serif", { weight: 400, style: null }, "light").status, "unresolved");

  const weights = byRule(findings, "typography/missing-font-weight");
  assert.deepEqual(
    weights.map((finding) => [finding.selector, finding.scheme, finding.nodeId, finding.actual.family, finding.actual.property, finding.actual.value]),
    [
      ["h1", null, null, "Brand Sans", "font-weight", "600"],
      [inline.selector, null, inline.nodeId, "Brand Sans", "font-weight", "300"],
    ],
  );
  const [h1] = weights;
  assert.equal(h1.evidence, "source");
  assert.equal(h1.severity, "warning");
  assert.deepEqual(h1.actual.source, { file: fixture("site", "faces.html"), line: 8, column: 51 });
  assert.equal(h1.expected.source.file, facesCss);
  assert.deepEqual(
    h1.expected.faces.map((face) => [face.weight, face.style]),
    [
      ["400", "normal"],
      ["bold", "normal"],
    ],
  );
  assert.doesNotMatch(h1.message, /\bloaded\b|\brendered\b/i);

  assert.deepEqual(
    byRule(findings, "typography/missing-font-style").map((finding) => [finding.selector, finding.actual.family, finding.actual.property, finding.actual.value]),
    [["em.x", "Brand Sans", "font-style", "italic"]],
  );
  // Covered requests, ranges, oblique fallback, inherited families, and split rules are not absence claims.
  for (const selector of ["h2", "code", ".inherit", ".mono-italic", "h3"]) {
    assert.ok(!findings.some((finding) => finding.selector === selector && finding.rule.startsWith("typography/missing-font")), selector);
  }
  assert.deepEqual(byRule(findings, "typography/font-face-unresolved"), []);
});

test("marks external, system, or incomplete font inventory unresolved", async () => {
  const unresolvedSummary = (findings) =>
    byRule(findings, "typography/font-face-unresolved").map((finding) => [finding.selector, finding.actual.family, finding.evidence, finding.severity]);

  const external = await analyze("external.html");
  external.findings.forEach(assertActionable);
  assert.equal(external.target.capabilities.unavailableStylesheets.length, 1);
  assert.equal(external.target.capabilities.unavailableStylesheets[0].reason, "cross-origin");
  assert.deepEqual(unresolvedSummary(external.findings), [["h1", "Brand Sans", "unresolved", "notice"]]);
  assert.match(byRule(external.findings, "typography/font-face-unresolved")[0].message, /fonts\.example\.com/);
  assert.deepEqual(byRule(external.findings, "typography/missing-font-weight"), []);
  const externalInventory = collectFontFaces(external.target.stylesheets, BOTH, {
    unavailable: external.target.capabilities.unavailableStylesheets,
  });
  assert.equal(externalInventory.incomplete.light.length, 1);
  assert.equal(
    checkFontFace(externalInventory, "Brand Sans", { weight: 600, style: null }, "light").status,
    "unresolved",
    "an unavailable stylesheet may declare the face",
  );

  const system = await analyze("system.html");
  system.findings.forEach(assertActionable);
  assert.deepEqual(unresolvedSummary(system.findings), [
    ["body", "system-ui", "unresolved", "notice"],
    [".arial", "Arial", "unresolved", "notice"],
    [".apple", "-apple-system", "unresolved", "notice"],
  ]);
  assert.deepEqual(byRule(system.findings, "typography/missing-font-weight"), []);
  assert.deepEqual(byRule(system.findings, "typography/missing-font-style"), []);

  const conditional = await analyze("conditional.html");
  conditional.findings.forEach(assertActionable);
  assert.deepEqual(unresolvedSummary(conditional.findings), [
    ["h1", "Brand Sans", "unresolved", "notice"],
    ["em", "Brand Sans", "unresolved", "notice"],
  ]);
  // A conditional face that cannot cover the request does not block an absence proof; print-only faces never apply.
  assert.deepEqual(
    byRule(conditional.findings, "typography/missing-font-weight").map((finding) => [finding.selector, finding.actual.value]),
    [["h4", "300"]],
  );
});

test("validates variation-axis syntax without claiming the font loaded", async () => {
  const summary = (findings) => findings.map((finding) => [finding.rule, finding.selector, finding.actual.property, finding.actual.value]);
  const expected = [
    ["typography/contradictory-variation", ".v2", "font-variation-settings", '"wght" 650, "wght" 700'],
    ["typography/invalid-value", ".v3", "font-variation-settings", '"wgt" 400'],
    ["typography/invalid-value", ".v4", "font-variation-settings", "wght 400"],
    ["typography/contradictory-variation", ".v5", "font-variation-settings", '"wght" 700'],
    ["typography/invalid-value", ".v8", "font-variation-settings", '"wght" 400,'],
    ["typography/invalid-font-face", "@font-face", "font-variation-settings", '"wdth"'],
    ["typography/invalid-font-face", "@font-face", "font-weight", "heavy"],
    ["typography/invalid-font-face", "@font-face", "src", ""],
  ];

  const discovery = await analyze("variation.html", { design: createDiscoveryDesign() });
  discovery.findings.forEach(assertActionable);
  assert.deepEqual(summary(discovery.findings), expected);

  const conformance = await analyze("variation.html");
  conformance.findings.forEach(assertActionable);
  const validation = conformance.findings.filter((finding) => !TOKEN_RULES.includes(finding.rule));
  assert.deepEqual(summary(validation), expected);

  for (const finding of discovery.findings) {
    assert.equal(finding.evidence, "source");
    assert.doesNotMatch(`${finding.message} ${finding.recommendation}`, /\bis loaded\b|\bwas loaded\b|\brendered\b/i);
    for (const key of ["loaded", "rendered", "geometry", "metrics"]) {
      assert.ok(!(key in finding) && !(key in finding.actual), key);
    }
  }
  const [duplicate, malformed] = discovery.findings;
  assert.equal(duplicate.severity, "warning");
  assert.match(duplicate.message, /wght/);
  assert.match(duplicate.impact, /not verified/);
  assert.equal(malformed.severity, "error");
  assert.match(malformed.impact, /not verified/);
  // Unregistered custom axes are valid syntax; the analyzer does not claim the font lacks them.
  assert.ok(!discovery.findings.some((finding) => [".v1", ".v6", ".v7", ".v9"].includes(finding.selector)));
});

test("applies dynamic, scale, and variation checks after var() resolution", async () => {
  const design = await loadDesignContract(contractPath);
  const source = "/virtual/resolved-typography.css";
  const stylesheet = parseStylesheet({
    id: "resolved-typography",
    source,
    text: `:root {
  --value-dynamic: env(safe-area-inset-top);
  --value-off-scale: 15px;
  --value-copy: 1.25rem;
  --value-axes: "wght" 650;
}
.dynamic { font-size: var(--value-dynamic); }
.off { font-size: var(--value-off-scale); }
.copy { font-size: var(--value-copy); }
.axes { font-weight: 700; font-variation-settings: var(--value-axes); }
`,
  });
  const target = {
    stylesheets: [stylesheet],
    styleAttributes: [],
    capabilities: { unavailableStylesheets: [], applicationShell: { probable: false } },
  };
  const findings = analyzeTypography({ target, design });
  findings.forEach(assertActionable);

  assert.deepEqual(
    findings
      .filter((finding) => [".dynamic", ".off", ".copy"].includes(finding.selector) || finding.rule === "typography/contradictory-variation")
      .map((finding) => [
        finding.rule,
        finding.selector,
        finding.scheme,
        finding.evidence,
        finding.actual.value,
        finding.actual.resolved,
      ]),
    [
      ["typography/unresolved-value", ".dynamic", null, "unresolved", "var(--value-dynamic)", "env(safe-area-inset-top)"],
      ["typography/off-scale", ".off", null, "resolved", "var(--value-off-scale)", "15px"],
      ["typography/token-bypass", ".copy", null, "resolved", "var(--value-copy)", "1.25rem"],
      ["typography/contradictory-variation", ".axes", null, "resolved", "var(--value-axes)", '"wght" 650'],
    ],
  );
  assert.equal(byRule(findings, "typography/token-bypass")[0].token, "--text-lg");
});

test("discovery mode inventories typography without off-design verdicts", async () => {
  const design = createDiscoveryDesign();
  for (const name of ["stack.html", "bypass.html", "drift.html", "faces.html", "conditional.html", "system.html", "discovery.html"]) {
    const { findings } = await analyze(name, { design });
    findings.forEach(assertActionable);
    for (const rule of VERDICT_RULES) {
      assert.deepEqual(byRule(findings, rule), [], `${name}: ${rule} is not a discovery finding`);
    }
    assert.ok(findings.every((finding) => finding.expected === null), `${name}: no canonical expectation in discovery`);
  }

  const { findings, context } = await analyze("discovery.html", { design });
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.selector, finding.actual.property, finding.actual.value, finding.evidence]),
    [
      ["typography/missing-reference", ".a", "font-size", "var(--nope)", "unresolved"],
      ["typography/invalid-value", ".b", "font-weight", "heavy", "source"],
      ["typography/unresolved-value", ".d", "font", "italic 700 1rem/1.4 Georgia", "unresolved"],
    ],
  );
  assert.equal(findings[0].token, "--nope");

  const inventory = inventoryTypography(context);
  assert.equal(inventory.mode, "discovery");
  assert.deepEqual(inventory.schemes, BOTH);
  assert.equal(inventory.checks.stacks.status, "discovery");
  assert.equal(inventory.checks.tokens.status, "discovery");
  assert.equal(inventory.checks.fontFaces.findings, false);

  const familyNames = inventory.families.map((row) => row.name);
  for (const name of ["Brand Sans", "Georgia", "serif"]) assert.ok(familyNames.includes(name), name);
  assert.equal(inventory.families.find((row) => row.name === "serif").generic, true);
  assert.equal(inventory.families.find((row) => row.name === "Georgia").firstChoice, true);

  assert.ok(
    inventory.declarations.some((row) => row.selector === ".c" && row.property === "font-family" && row.value === "Georgia, serif"),
  );
  assert.ok(inventory.declarations.every((row) => typeof row.source.line === "number"));

  assert.deepEqual(
    inventory.tokens.map((row) => [row.name, row.scheme, row.status, row.value]),
    [
      ["--font-size-x", "dark", "resolved", "15px"],
      ["--font-size-x", "light", "resolved", "15px"],
      ["--text-body", "dark", "resolved", "15px"],
      ["--text-body", "light", "resolved", "15px"],
    ],
  );
  assert.deepEqual(inventory.suggestedTokenPatterns, ["--font-*", "--text-*"]);

  // Face absence is inventoried, not reported, in discovery mode.
  assert.deepEqual(
    inventory.requests.map((row) => [row.selector, row.family, row.weight, row.style, row.scheme, row.status]),
    [
      ["h1", "Brand Sans", 600, null, "dark", "missing-weight"],
      ["h1", "Brand Sans", 600, null, "light", "missing-weight"],
    ],
  );
  assert.equal(inventory.fontFaces.families["brand sans"].faces.length, 2);
});

test("keeps configured stack policy separate from blocked token authority", async () => {
  const design = await loadDesignContract(brokenContractPath);
  assert.equal(design.typography.status, "blocked");
  assert.deepEqual(design.typography.families, ["Brand Sans, system-ui, sans-serif", "Brand Mono"]);

  const { findings, context } = await analyze("stack.html", { design });
  findings.forEach(assertActionable);
  assert.deepEqual(
    byRule(findings, "typography/off-stack").map((finding) => finding.selector),
    [".legacy", ".display", ".tint", "html > body > p"],
    "explicit contract families are still enforced",
  );
  for (const rule of TOKEN_RULES) {
    assert.deepEqual(byRule(findings, rule), [], `${rule} needs canonical token authority`);
  }
  const notices = byRule(findings, "typography/unresolved-value").filter((finding) => finding.actual.source.file.endsWith("broken.css"));
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /canonical typography source "broken-type"/i);

  const checks = typographyChecks(context);
  assert.equal(checks.stacks.status, "enforced");
  assert.equal(checks.tokens.status, "blocked");
  assert.deepEqual(checks.tokens.schemes, { light: "blocked", dark: "blocked" });

  const bypass = await analyze("bypass.html", { design });
  for (const rule of TOKEN_RULES) {
    assert.deepEqual(byRule(bypass.findings, rule), [], `${rule} withheld for bypass.html`);
  }
});

test("owns canonical tokens without typography patterns only when their kind is typographic", async () => {
  const design = await loadDesignContract(fixture("design-mixed", ".design-conform.json"));
  assert.deepEqual(design.tokenPatterns, { color: [], typography: [] });
  const { findings } = await analyze("mixed.html", { design });
  findings.forEach(assertActionable);

  // Spacing, radius, shadow, z-index, duration, and (unresolved) color tokens in a shared
  // color/typography source never become typography drift, bypass, or canonical notices.
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.token, finding.selector, finding.scheme]),
    [
      ["typography/token-value-drift", "--font-size-base", ":root", null],
      ["typography/token-value-drift", "--font-sans", ":root", null],
      ["typography/token-bypass", "--font-size-base", ".a", null],
    ],
  );
  for (const name of ["--color-bg", "--color-text", "--space-4", "--radius-sm", "--shadow-1", "--z-modal", "--duration-fast"]) {
    assert.ok(!findings.some((finding) => finding.token === name || finding.actual.property === name), name);
  }
});

test("reports undeclared typography tokens only in canonical schemes", async () => {
  const design = await loadDesignContract(fixture("design-light-only", ".design-conform.json"));
  assert.equal(design.themes.find((theme) => theme.name === "dark").authority.typography.status, "not-configured");
  const { findings, context } = await analyze("light-only.html", { design });
  findings.forEach(assertActionable);
  assert.deepEqual(
    byRule(findings, "typography/undeclared-token").map((finding) => [finding.token, finding.scheme]),
    [["--font-size-extra", "light"]],
    "dark has no canonical typography authority, so no dark verdict",
  );
  assert.deepEqual(typographyChecks(context).tokens.schemes, { light: "canonical", dark: "not-configured" });
  assert.equal(typographyChecks(context).tokens.status, "partial");
});

test("keeps family tokens named after color keywords out of color analysis", async () => {
  const { findings, target, context } = await analyze("named-colors.html");
  findings.forEach(assertActionable);
  assert.deepEqual(
    byRule(findings, "typography/off-stack").map((finding) => [finding.selector, finding.actual.family]),
    [
      [".display", "Coral"],
      [".alt", "Tomato Sans"],
    ],
  );
  assert.deepEqual(analyzeColors(context), []);
  const discovery = { target, design: createDiscoveryDesign() };
  assert.deepEqual(analyzeColors(discovery), []);
  assert.deepEqual(inventoryColors(discovery).literals, [], "Coral and Tomato are family names, not color literals");
});
