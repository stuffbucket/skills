import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFile as fsReadFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeColors, inventoryColors, parseCssColor } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/colors.mjs";
import { parseStylesheet } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/css-model.mjs";
import {
  createDiscoveryDesign,
  loadDesignContract,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/design-loader.mjs";
import { loadTarget } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/document-loader.mjs";
import { nodeId, queryAll } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/dom-utils.mjs";
import {
  collectRootTokens,
  resolveToken,
  resolveValue,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/token-resolver.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (...parts) => path.join(here, "fixtures", "colors", ...parts);
const contractPath = fixture("design", ".design-conform.json");
const canonicalCss = fixture("design", "tokens.css");

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

const VIRTUAL = "/virtual/tokens.css";
let sheetCounter = 0;
const sheet = (text, extra = {}) =>
  Object.assign(parseStylesheet({ id: `virtual-${sheetCounter++}`, text, source: VIRTUAL }), extra);

const BOTH = ["light", "dark"];
const VERDICT_RULES = ["colors/off-design", "colors/undeclared-token", "colors/token-value-drift", "colors/token-bypass"];
const GEOMETRY_KEYS = ["coverage", "area", "viewport", "bounds", "rect", "geometry", "width", "height", "pixels"];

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

async function analyze(name, { design, identityToken = null, schemes } = {}) {
  const snapshot = design ?? (await loadDesignContract(contractPath));
  const target = await loadFixtureTarget(fixture("site", name));
  const context = { target, design: snapshot, identityToken, schemes };
  return { target, design: snapshot, context, findings: analyzeColors(context) };
}

const byRule = (findings, rule) => findings.filter((finding) => finding.rule === rule);
const chainNames = (result) => result.chain.map((link) => link.name);

function assertActionable(finding) {
  assert.equal(finding.domain, "colors");
  assert.ok(finding.rule.startsWith("colors/"), finding.rule);
  assert.ok(["error", "warning", "notice"].includes(finding.severity), finding.rule);
  assert.ok(["source", "resolved", "unresolved"].includes(finding.evidence), finding.rule);
  assert.ok(["deterministic", "judgment", "manual"].includes(finding.fixability), finding.rule);
  for (const field of ["message", "impact", "recommendation", "suggestedSkill"]) {
    assert.equal(typeof finding[field], "string", `${finding.rule} ${field}`);
    assert.ok(finding[field].length > 0, `${finding.rule} ${field}`);
  }
  for (const field of ["findingId", "change", "component"]) {
    assert.equal(finding[field], null, `${finding.rule} ${field}`);
  }
  assert.ok(finding.nodeId === null || /^n\d+$/.test(finding.nodeId), `${finding.rule} nodeId`);
  assert.ok("expected" in finding && "scheme" in finding && "selector" in finding && "token" in finding);
  assert.equal(typeof finding.actual.value, "string", `${finding.rule} actual.value`);
  assert.equal(typeof finding.actual.source.file, "string", `${finding.rule} actual.source.file`);
  assert.equal(typeof finding.actual.source.line, "number", `${finding.rule} actual.source.line`);
}

// ---------------------------------------------------------------------------

test("resolves nested root var aliases and fallback values by scheme", () => {
  const graph = collectRootTokens(
    [
      sheet(`:root {
  --base: #0b5fff;
  --alias: var(--base);
  --deep: var( --alias );
  --fallback: var(--absent, var(--deep));
  --win: red !important;
}
:root { --win: blue; --late: #000000; }
:root { --late: #ffffff; }
@media (prefers-color-scheme: dark) { :root { --base: #7aa2ff; } }
@media screen and (prefers-color-scheme: light), print { :root { --only-light: #eeeeee; } }
:root[data-theme="dark"] { --theme: #222222; }
:root { --theme: #eeeeee; }
`),
    ],
    { schemes: BOTH, themes: { dark: [':root[data-theme="dark"]'] }, patterns: [] },
  );

  const deepLight = resolveToken(graph, "--deep", "light");
  assert.equal(deepLight.status, "resolved");
  assert.equal(deepLight.value, "#0b5fff");
  assert.deepEqual(chainNames(deepLight), ["--deep", "--alias", "--base"]);
  assert.deepEqual(deepLight.source, { file: VIRTUAL, line: 4, column: 3 });
  assert.equal(deepLight.chain[0].value, "var( --alias )", "chain keeps authored values");

  const deepDark = resolveToken(graph, "--deep", "dark");
  assert.equal(deepDark.status, "resolved");
  assert.equal(deepDark.value, "#7aa2ff");
  assert.equal(deepDark.chain.at(-1).source.line, 10, "dark branch provenance");

  for (const scheme of BOTH) {
    const fallback = resolveToken(graph, "--fallback", scheme);
    assert.equal(fallback.status, "resolved", scheme);
    assert.equal(fallback.value, scheme === "light" ? "#0b5fff" : "#7aa2ff");
    assert.deepEqual(chainNames(fallback), ["--fallback", "--deep", "--alias", "--base"]);
  }

  assert.equal(resolveToken(graph, "--win", "light").value, "red", "!important beats later normal declarations");
  assert.equal(resolveToken(graph, "--late", "light").value, "#ffffff", "later source order wins");
  assert.deepEqual(resolveToken(graph, "--late", "light").source, { file: VIRTUAL, line: 9, column: 9 });

  assert.equal(resolveToken(graph, "--only-light", "light").value, "#eeeeee");
  assert.equal(resolveToken(graph, "--only-light", "dark").status, "missing");

  assert.equal(resolveToken(graph, "--theme", "light").value, "#eeeeee");
  assert.equal(resolveToken(graph, "--theme", "dark").value, "#222222", "configured theme selector applies in its scheme");

  const expression = resolveValue(graph, "1px solid var(--missing, var(--base))", "dark");
  assert.equal(expression.status, "resolved");
  assert.equal(expression.value, "1px solid #7aa2ff");
});

test("detects missing references and alias cycles without recursion failure", () => {
  const chainLength = 5000;
  const longChain = Array.from({ length: chainLength }, (_, index) =>
    index === chainLength - 1 ? `--t${index}: #123456;` : `--t${index}: var(--t${index + 1});`,
  ).join("\n");
  const longCycle = Array.from({ length: 3000 }, (_, index) => `--c${index}: var(--c${(index + 1) % 3000});`).join("\n");
  const graph = collectRootTokens(
    [
      sheet(`:root {
  --a: var(--b);
  --b: var(--a);
  --self: var(--self);
  --guarded: var(--a, #00ff00);
  --dependent: var(--a);
  --gone: var(--nowhere);
  --gone-guarded: var(--nowhere, #010203);
${longChain}
${longCycle}
}`),
    ],
    { schemes: ["light"], patterns: [] },
  );

  for (const name of ["--a", "--b", "--self", "--dependent", "--c0", "--c2999"]) {
    const result = resolveToken(graph, name, "light");
    assert.equal(result.status, "cycle", name);
    assert.equal(result.value, null, name);
  }
  assert.deepEqual(resolveToken(graph, "--a", "light").cycle.slice().sort(), ["--a", "--b"]);

  const guarded = resolveToken(graph, "--guarded", "light");
  assert.equal(guarded.status, "resolved", "a cyclic reference with a fallback uses the fallback");
  assert.equal(guarded.value, "#00ff00");

  const gone = resolveToken(graph, "--gone", "light");
  assert.equal(gone.status, "missing");
  assert.deepEqual(gone.missing, ["--nowhere"]);
  assert.equal(resolveToken(graph, "--gone-guarded", "light").value, "#010203");
  assert.equal(resolveToken(graph, "--never-declared", "light").status, "missing");

  const head = resolveToken(graph, "--t0", "light");
  assert.equal(head.status, "resolved");
  assert.equal(head.value, "#123456");
  assert.equal(head.chain.length, chainLength);
});

test("normalizes hex, rgb, oklch, lab, and statically known color-mix", () => {
  const key = (value) => {
    const parsed = parseCssColor(value);
    assert.ok(parsed, `expected ${value} to parse`);
    return parsed.key;
  };
  const same = (values) => {
    const keys = values.map(key);
    assert.equal(new Set(keys).size, 1, `${values.join(" | ")} -> ${keys.join(" | ")}`);
    return keys[0];
  };

  const action = same(["#0b5fff", "#0B5FFF", "rgb(11 95 255)", "rgb(11, 95, 255)", "RGB(11 95 255 / 100%)"]);
  const white = same(["#fff", "#ffffff", "white", "oklch(100% 0 0)", "lab(100 0 0)", "hsl(0 0% 100%)"]);
  const purple = same(["color-mix(in srgb, #ff0000, #0000ff)", "color-mix(in srgb, red 50%, blue)", "rgb(127.5 0 127.5)"]);
  const oklchMix = key("color-mix(in oklch, #ff0000, #0000ff)");
  const wide = key("oklch(70% 0.4 150)");
  assert.equal(new Set([action, white, purple, oklchMix, wide, key("rgb(0 214 0)"), key("rgb(0 0 0 / 50%)")]).size, 7);

  assert.deepEqual(parseCssColor("#0b5fff"), { key: action, serialized: "rgb(11, 95, 255)" });
  assert.equal(parseCssColor("rgb(0 0 0 / 50%)").serialized, "rgba(0, 0, 0, 0.5)");
  assert.match(parseCssColor("oklch(70% 0.4 150)").serialized, /^color\(display-p3 /, "wide-gamut colors are not clamped");

  for (const value of ["var(--x)", "currentColor", "inherit", "banana", "#ggg", "", "color-mix(in srgb, var(--a), red)", "light-dark(red, blue)"]) {
    assert.equal(parseCssColor(value), null, value);
  }

  // A statically known color-mix built from resolved tokens normalizes to the literal mix.
  const graph = collectRootTokens(
    [sheet(":root { --red: #ff0000; --blue: rgb(0 0 255); --mix: color-mix(in srgb, var(--red), var(--blue) 50%); }")],
    { schemes: ["light"], patterns: [] },
  );
  const mix = resolveToken(graph, "--mix", "light");
  assert.equal(mix.status, "resolved");
  assert.equal(key(mix.value), purple);
});

test("marks color-mix with missing or cyclic input unresolved", async () => {
  const graph = collectRootTokens(
    [
      sheet(`:root {
  --cyc-a: var(--cyc-b);
  --cyc-b: var(--cyc-a);
  --mix-missing: color-mix(in srgb, var(--absent) 50%, white);
  --mix-cycle: color-mix(in oklch, var(--cyc-a), white);
  --mix-fallback: color-mix(in srgb, var(--absent, #000000) 50%, white);
}`),
    ],
    { schemes: ["light"], patterns: [] },
  );
  const missing = resolveToken(graph, "--mix-missing", "light");
  assert.equal(missing.status, "missing");
  assert.equal(missing.value, null);
  const cyclic = resolveToken(graph, "--mix-cycle", "light");
  assert.equal(cyclic.status, "cycle");
  assert.equal(cyclic.value, null);
  const fallback = resolveToken(graph, "--mix-fallback", "light");
  assert.equal(fallback.status, "resolved");
  assert.ok(parseCssColor(fallback.value), "nested fallback makes the mix statically known");

  const { findings } = await analyze("unresolved.html");
  findings.forEach(assertActionable);
  for (const rule of VERDICT_RULES) {
    assert.deepEqual(byRule(findings, rule), [], `${rule} must not be issued for unresolved inputs`);
  }

  const missingRefs = byRule(findings, "colors/missing-reference");
  assert.deepEqual(
    missingRefs.map((finding) => [finding.token, finding.selector, finding.evidence, finding.scheme]),
    [
      ["--color-missing", ":root", "unresolved", null],
      ["--nope", ".note", "unresolved", null],
    ],
  );
  assert.equal(missingRefs[0].actual.value, "color-mix(in srgb, var(--color-missing) 50%, white)");

  const cycles = byRule(findings, "colors/reference-cycle");
  assert.deepEqual(
    cycles.map((finding) => [finding.token, finding.selector, finding.evidence]),
    [["--loop-a", ":root", "unresolved"]],
  );

  // Canonical tokens that depend on the broken target token are unresolved, never drift.
  const unresolved = byRule(findings, "colors/unresolved-value");
  assert.deepEqual(unresolved.map((finding) => finding.token).sort(), ["--color-hover", "--color-link"]);
  assert.ok(unresolved.every((finding) => finding.evidence === "unresolved" && finding.severity === "notice"));
});

test("reports undeclared target tokens and canonical token value drift", async () => {
  const { findings } = await analyze("drift.html");
  findings.forEach(assertActionable);
  const targetCss = fixture("site", "css", "drift.css");

  const undeclared = byRule(findings, "colors/undeclared-token");
  assert.equal(undeclared.length, 1);
  assert.equal(undeclared[0].token, "--color-promo");
  assert.equal(undeclared[0].actual.value, "#ff9900");
  assert.deepEqual(undeclared[0].actual.source, { file: targetCss, line: 8, column: 3 });
  assert.equal(undeclared[0].evidence, "source");
  assert.equal(undeclared[0].expected, null);

  const drift = byRule(findings, "colors/token-value-drift");
  const summary = drift.map((finding) => [finding.token, finding.scheme, finding.selector, finding.evidence, finding.actual.value]);
  // Findings follow source order; identical outcomes in every selected scheme merge to scheme null.
  assert.deepEqual(summary, [
    ["--color-action", null, ":root", "source", "#287cff"],
    ["--color-link", null, ":root", "resolved", "var(--color-action)"],
    ["--color-hover", null, ":root", "resolved", "color-mix(in srgb, var(--color-action) 80%, black)"],
    ["--color-bg", "dark", ":root", "source", "#000000"],
    ["--color-action", null, "main .promo", "source", "#287cff"],
  ]);
  const [action, link, , bgDark] = drift;

  // Dual provenance: canonical expectation and target actual keep their authored values.
  assert.deepEqual(action.expected, {
    value: "oklch(58% 0.18 255)",
    resolved: parseCssColor("oklch(58% 0.18 255)").serialized,
    source: { file: canonicalCss, line: 4, column: 3 },
  });
  assert.equal(action.actual.source.file, targetCss);
  assert.equal(action.actual.source.line, 4);
  assert.equal(action.actual.resolved, "rgb(40, 124, 255)");
  assert.equal(action.fixability, "deterministic");
  assert.equal(action.suggestedSkill, "design-normalize");
  assert.equal(bgDark.expected.value, "#111111");
  assert.deepEqual(bgDark.expected.source, { file: canonicalCss, line: 12, column: 5 });
  assert.deepEqual(bgDark.actual.source, { file: targetCss, line: 15, column: 5 });
  assert.equal(link.expected.value, "var(--color-action)");
  assert.equal(link.actual.resolved, "rgb(40, 124, 255)");

  // Equal-after-normalization values (#fff vs #ffffff, rgb(17 17 17) vs #111111) are not drift.
  assert.ok(!drift.some((finding) => finding.token === "--color-fg" || (finding.token === "--color-bg" && finding.scheme === "light")));
  // Non-color tokens never enter color analysis.
  assert.ok(!findings.some((finding) => finding.token === "--font-body" || finding.token === "--space-1"));

  // An element-scoped alias cannot be resolved without a cascade: unresolved, not drift.
  const unresolved = byRule(findings, "colors/unresolved-value");
  assert.deepEqual(
    unresolved.map((finding) => [finding.token, finding.selector, finding.evidence]),
    [["--color-bg", "main .panel", "unresolved"]],
  );
});

test("reports direct literal token bypass even when the value equals a token", async () => {
  const { findings } = await analyze("bypass.html");
  findings.forEach(assertActionable);
  const html = fixture("site", "bypass.html");

  const bypass = byRule(findings, "colors/token-bypass");
  assert.deepEqual(
    bypass.map((finding) => [finding.selector, finding.scheme, finding.token, finding.actual.value]),
    [
      [".card", "light", "--color-fg", "#111111"],
      [".card", "dark", "--color-bg", "#111111"],
      [".cta", null, "--color-brand", "rgb(255 51 102)"],
      [".hover", null, "--color-hover", "color-mix(in srgb, oklch(58% 0.18 255) 80%, black)"],
    ],
  );
  const card = bypass[0];
  assert.equal(card.evidence, "source");
  assert.equal(card.fixability, "deterministic");
  assert.match(card.recommendation, /var\(--color-fg\)/);
  assert.deepEqual(card.actual.source, { file: html, line: 8, column: 15 });
  assert.equal(card.actual.property, "color");
  assert.deepEqual(card.expected, {
    value: "#111111",
    resolved: "rgb(17, 17, 17)",
    source: { file: canonicalCss, line: 3, column: 3 },
  });
  assert.equal(bypass[3].expected.value, "color-mix(in srgb, var(--color-action) 80%, black)");

  const offDesign = byRule(findings, "colors/off-design");
  assert.deepEqual(
    offDesign.map((finding) => [finding.selector, finding.scheme, finding.token, finding.actual.value, finding.actual.property]),
    [[".alert", null, null, "#ff0000", "border"]],
  );
  assert.equal(offDesign[0].expected, null);

  // Token references, literal fallbacks inside var(), and token-only mixes are conforming.
  assert.ok(!findings.some((finding) => finding.selector === ".ok" || finding.selector === ".mixed"));
  assert.equal(findings.length, 5);
});

test("validates resolved var() colors and compares them to the canonical palette once", async () => {
  const design = await loadDesignContract(contractPath);
  const stylesheet = sheet(`:root {
  --color-bg: #ffffff;
  --value-copy: #111111;
  --value-off: #123456;
  --value-bad: #ggg;
  --value-nonsense: nonsense;
}
.copy { color: var(--value-copy); }
.off { color: var(--value-off); }
.bad { color: var(--value-bad); }
.direct-bad { color: nonsense; }
.resolved-bad { color: var(--value-nonsense); }
.fallback { color: var(--missing, #ff00ff); }
.mixed { background: linear-gradient(#123456, var(--color-bg)); }
.valid-gradient { background-image: linear-gradient(red, blue); }
.valid-multi { border-color: red blue; }
`);
  const target = { stylesheets: [stylesheet], styleAttributes: [], capabilities: { unavailableStylesheets: [] } };
  const findings = analyzeColors({ target, design });
  findings.forEach(assertActionable);
  const usage = findings.filter((finding) =>
    [".copy", ".off", ".bad", ".direct-bad", ".resolved-bad", ".fallback", ".mixed"].includes(finding.selector),
  );

  assert.deepEqual(
    usage.map((finding) => [finding.rule, finding.selector, finding.scheme, finding.evidence, finding.actual.value, finding.actual.resolved]),
    [
      ["colors/token-bypass", ".copy", "light", "resolved", "var(--value-copy)", "rgb(17, 17, 17)"],
      ["colors/token-bypass", ".copy", "dark", "resolved", "var(--value-copy)", "rgb(17, 17, 17)"],
      ["colors/off-design", ".off", null, "resolved", "var(--value-off)", "rgb(18, 52, 86)"],
      ["colors/invalid-color", ".bad", null, "resolved", "var(--value-bad)", "#ggg"],
      ["colors/invalid-color", ".direct-bad", null, "source", "nonsense", null],
      ["colors/invalid-color", ".resolved-bad", null, "resolved", "var(--value-nonsense)", "nonsense"],
      ["colors/off-design", ".fallback", null, "resolved", "var(--missing, #ff00ff)", "rgb(255, 0, 255)"],
      ["colors/off-design", ".mixed", null, "source", "#123456", "rgb(18, 52, 86)"],
    ],
  );
  assert.equal(usage.filter((finding) => finding.selector === ".fallback").length, 1, "a used var() fallback is validated exactly once");
  assert.equal(usage.filter((finding) => finding.selector === ".mixed").length, 1, "the authored literal is not reported again after resolution");
  assert.ok(!findings.some((finding) => [".valid-gradient", ".valid-multi"].includes(finding.selector) && finding.rule === "colors/invalid-color"));
  assert.deepEqual(usage.slice(0, 2).map((finding) => finding.token), ["--color-fg", "--color-bg"]);
});

test("reports configured identity token backgrounds without geometry", async () => {
  for (const design of [undefined, createDiscoveryDesign()]) {
    const { findings } = await analyze("identity.html", { design, identityToken: "--color-brand" });
    findings.forEach(assertActionable);
    const identity = byRule(findings, "colors/identity-background");
    assert.deepEqual(
      identity.map((finding) => [finding.selector, finding.evidence, finding.actual.property, finding.token, finding.scheme]),
      [
        [".hero", "source", "background-color", "--color-brand", null],
        [".banner", "source", "background", "--color-brand", null],
        [".tile", "resolved", "background", "--color-brand", null],
      ],
    );
    for (const finding of identity) {
      assert.equal(finding.severity, "notice");
      assert.equal(finding.nodeId, null);
      assert.match(finding.message, /declaration/i);
      assert.match(finding.impact, /no (viewport|coverage|geometry)/i);
      for (const key of GEOMETRY_KEYS) {
        assert.ok(!(key in finding), `identity findings carry no ${key}`);
        assert.ok(!(key in finding.actual), `identity findings carry no actual.${key}`);
      }
    }
    assert.equal(findings.length, identity.length, "no other color findings for token-only styles");
  }

  // Without an identity token the rule is silent; an unprefixed name is accepted.
  assert.deepEqual(byRule((await analyze("identity.html")).findings, "colors/identity-background"), []);
  const bare = await analyze("identity.html", { identityToken: "color-brand" });
  assert.equal(byRule(bare.findings, "colors/identity-background").length, 3);
});

test("discovery mode inventories colors without off-design verdicts", async () => {
  const { findings, context } = await analyze("discovery.html", { design: createDiscoveryDesign() });
  findings.forEach(assertActionable);
  for (const rule of VERDICT_RULES) {
    assert.deepEqual(byRule(findings, rule), [], `${rule} is a conformance verdict`);
  }
  assert.ok(findings.every((finding) => finding.expected === null), "no canonical expectation in discovery");
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.selector, finding.actual.value]),
    [
      ["colors/missing-reference", ".b", "var(--missing-color)"],
      ["colors/invalid-color", ".c", "#ggg"],
      ["colors/invalid-color", ".d", "rgb(1 2)"],
      ["colors/malformed-reference", ".e", "var()"],
    ],
  );

  const inventory = inventoryColors(context);
  assert.equal(inventory.mode, "discovery");
  assert.deepEqual(inventory.schemes, BOTH);
  const tokenRows = inventory.tokens.map((row) => [row.name, row.scheme, row.status, row.serialized]);
  assert.deepEqual(tokenRows, [
    ["--color-alias", "dark", "resolved", "rgb(255, 51, 102)"],
    ["--color-alias", "light", "resolved", "rgb(255, 51, 102)"],
    ["--color-brand", "dark", "resolved", "rgb(255, 51, 102)"],
    ["--color-brand", "light", "resolved", "rgb(255, 51, 102)"],
    ["--color-text", "dark", "resolved", "rgb(245, 245, 245)"],
    ["--color-text", "light", "resolved", "rgb(17, 17, 17)"],
  ]);
  const text = inventory.tokens.find((row) => row.name === "--color-text" && row.scheme === "dark");
  assert.equal(text.authored, "#f5f5f5");
  assert.equal(text.source.line, 14);
  assert.deepEqual(
    inventory.literals.map((row) => [row.selector, row.property, row.authored, row.serialized]),
    [[".a", "color", "#123456", "rgb(18, 52, 86)"]],
  );
  assert.deepEqual(inventory.suggestedTokenPatterns, ["--color-*"]);
});

test("treats element-scoped, layered, conditional, and incomplete token inputs as unsupported", () => {
  const graph = collectRootTokens(
    [
      sheet(`:root { --x: #111111; --plain: #000000; --uses-scoped: var(--scoped); }
@media (min-width: 40em) { :root { --x: #222222; } }
@supports (color: oklch(0 0 0)) { :root { --s: #333333; } }
@layer base { :root { --l: #444444; } }
@container (min-width: 1px) { :root { --q: #454545; } }
main .card { --scoped: #555555; }
html { --h: #666666; }
:root { --h: #777777; }
@media print { :root { --plain: #ffffff; } }
@property --reg { syntax: "<color>"; inherits: false; initial-value: red; }
:root { --reg: blue; }
`),
      sheet(":root { --layered-sheet: #888888; }", { conditions: { media: null, supports: null, layer: "vendor" } }),
      sheet(":root { --dark-sheet: #999999; }", { conditions: { media: "(prefers-color-scheme: dark)", supports: null, layer: null } }),
    ],
    { schemes: BOTH, patterns: [] },
  );

  const unsupported = (name, scheme = "light") => {
    const result = resolveToken(graph, name, scheme);
    assert.equal(result.status, "unsupported", `${name} ${scheme}`);
    assert.equal(result.value, null);
    assert.equal(typeof result.reason, "string");
    return result.reason;
  };
  assert.match(unsupported("--x"), /media/);
  assert.match(unsupported("--s"), /supports/);
  assert.match(unsupported("--l"), /layer/);
  assert.match(unsupported("--q"), /container/);
  assert.match(unsupported("--scoped"), /element-scoped/);
  assert.match(unsupported("--uses-scoped"), /element-scoped/);
  assert.match(unsupported("--h"), /selector/);
  assert.match(unsupported("--reg"), /@property/);
  assert.match(unsupported("--layered-sheet"), /layer/);
  assert.equal(resolveToken(graph, "--plain", "light").value, "#000000", "print-only rules never apply to a screen scheme");
  assert.equal(resolveToken(graph, "--dark-sheet", "dark").value, "#999999");
  assert.equal(resolveToken(graph, "--dark-sheet", "light").status, "missing");

  // A usage directly referencing an element-scoped token is unresolved at element level.
  const usage = resolveValue(graph, "var(--scoped)", "light");
  assert.equal(usage.status, "unsupported");

  const incomplete = collectRootTokens([sheet(":root { --ok: #000000; }")], {
    schemes: BOTH,
    patterns: [],
    unavailable: [
      { href: "https://cdn.example/theme.css", conditions: null },
      { href: "print.css", conditions: { media: "print", supports: null, layer: null } },
    ],
  });
  const blocked = resolveToken(incomplete, "--ok", "dark");
  assert.equal(blocked.status, "unsupported");
  assert.match(blocked.reason, /incomplete/);
  const printOnly = collectRootTokens([sheet(":root { --ok: #000000; }")], {
    schemes: BOTH,
    patterns: [],
    unavailable: [{ href: "print.css", conditions: { media: "print", supports: null, layer: null } }],
  });
  assert.equal(resolveToken(printOnly, "--ok", "light").status, "resolved");
});

test("applies configured dark theme selectors from the design contract", async () => {
  const virtualContract = fixture("theme", ".design-conform.json");
  const virtualTokens = fixture("theme", "tokens.css");
  const tokens = ':root { --color-bg: #ffffff; --color-fg: #111111; }\n[data-theme="dark"] { --color-bg: #111111; --color-fg: #f5f5f5; }\n';
  const contract = {
    schemaVersion: 1,
    name: "Theme selectors",
    themes: ["light", "dark"],
    sources: [{ id: "core-colors", role: "canonical", type: "css", path: "tokens.css", domains: ["color"] }],
    tokenPatterns: { color: ["--color-*"] },
    themeSelectors: { dark: ['[data-theme="dark"]'] },
  };
  const load = (value) =>
    loadDesignContract(virtualContract, {
      readFile: async (file) => Buffer.from(file === virtualTokens ? tokens : JSON.stringify(value)),
    });

  const configured = await load(contract);
  assert.deepEqual(configured.themeSelectors, { dark: ['[data-theme="dark"]'] });
  const { findings } = await analyze("theme.html", { design: configured });
  findings.forEach(assertActionable);
  assert.deepEqual(
    byRule(findings, "colors/token-value-drift").map((finding) => [finding.token, finding.scheme, finding.selector, finding.actual.value, finding.expected.value]),
    [["--color-bg", "dark", '[data-theme="dark"]', "#000000", "#111111"]],
    "the configured selector supplies both the canonical and the target dark value",
  );
  assert.deepEqual(byRule(findings, "colors/token-value-drift")[0].expected.source, { file: virtualTokens, line: 2, column: 23 });
  assert.deepEqual(
    byRule(findings, "colors/token-bypass").map((finding) => [finding.selector, finding.scheme, finding.token]),
    [
      [".x", "light", "--color-fg"],
      [".x", "dark", "--color-bg"],
    ],
  );
  assert.deepEqual(byRule(findings, "colors/unresolved-value"), []);

  // Control: without the selector map the same rule may match the root, so values are unresolved, not verdicts.
  const unconfigured = { ...contract };
  delete unconfigured.themeSelectors;
  const control = await analyze("theme.html", { design: await load(unconfigured) });
  assert.deepEqual(byRule(control.findings, "colors/token-value-drift"), []);
  assert.deepEqual(byRule(control.findings, "colors/token-bypass"), []);
  assert.ok(byRule(control.findings, "colors/unresolved-value").length > 0);
});

test("analyzes inline style attribute colors with node provenance", async () => {
  const conformance = await analyze("inline.html");
  conformance.findings.forEach(assertActionable);
  const { target } = conformance;
  const html = fixture("site", "inline.html");
  const lead = nodeId(queryAll(target.document, "p.lead")[0]);
  const local = nodeId(queryAll(target.document, "div.local")[0]);
  const summary = (findings) =>
    findings.map((finding) => [finding.rule, finding.scheme, finding.nodeId, finding.selector, finding.token, finding.actual.value]);

  assert.deepEqual(summary(conformance.findings), [
    ["colors/token-bypass", "light", lead, "html > body > p", "--color-fg", "#111111"],
    ["colors/token-bypass", "dark", lead, "html > body > p", "--color-bg", "#111111"],
    ["colors/missing-reference", null, lead, "html > body > p", "--color-nope", "var(--color-nope)"],
    ["colors/undeclared-token", null, local, "html > body > div", "--color-local", "#ff9900"],
    ["colors/invalid-color", null, local, "html > body > div", null, "#ggg"],
  ]);
  const bypass = conformance.findings[0];
  assert.equal(bypass.actual.source.file, html);
  assert.equal(bypass.actual.source.line, 9);
  assert.equal(bypass.actual.property, "color");

  const discovery = await analyze("inline.html", { design: createDiscoveryDesign() });
  discovery.findings.forEach(assertActionable);
  assert.deepEqual(summary(discovery.findings), [
    ["colors/missing-reference", null, lead, "html > body > p", "--color-nope", "var(--color-nope)"],
    ["colors/invalid-color", null, local, "html > body > div", null, "#ggg"],
  ]);
  const literals = inventoryColors(discovery.context).literals.map((row) => [row.selector, row.nodeId, row.property, row.authored]);
  assert.deepEqual(literals, [
    ["html > body > p", lead, "color", "#111111"],
    ["html > body > div", local, "--color-local", "#ff9900"],
  ]);
});

test("withholds color verdicts with unresolved evidence when canonical CSS is malformed", async () => {
  const broken = await loadDesignContract(contractPath, {
    readFile: async (file, ...rest) => (file === canonicalCss ? Buffer.from(":root {\n  --color-bg: #ffffff;\n}}\n") : fsReadFile(file, ...rest)),
  });
  assert.ok(broken.themes.every((theme) => theme.authority.color.status === "blocked"));

  const { findings } = await analyze("bypass.html", { design: broken });
  findings.forEach(assertActionable);
  for (const rule of VERDICT_RULES) {
    assert.deepEqual(byRule(findings, rule), [], `${rule} needs canonical authority`);
  }
  const unresolved = byRule(findings, "colors/unresolved-value");
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].evidence, "unresolved");
  assert.equal(unresolved[0].scheme, null);
  assert.equal(unresolved[0].actual.source.file, canonicalCss);
  assert.equal(unresolved[0].actual.source.line, 3);
  assert.match(unresolved[0].message, /could not be parsed/);
});

// ---- Fix round 1 regressions ------------------------------------------------

/** Design snapshot from an in-memory contract and canonical CSS text. */
function virtualDesign(contract, tokensCss) {
  const contractFile = fixture("virtual", ".design-conform.json");
  const tokensFile = fixture("virtual", "tokens.css");
  return loadDesignContract(contractFile, {
    readFile: async (file) => Buffer.from(file === tokensFile ? tokensCss : JSON.stringify(contract)),
  });
}

test("uses var() fallbacks only when the reference is guaranteed invalid", async () => {
  const doubling = Array.from({ length: 15 }, (_, index) =>
    index === 0 ? "--d0: #000000;" : `--d${index}: var(--d${index - 1}) var(--d${index - 1});`,
  ).join("\n");
  const graph = collectRootTokens(
    [
      sheet(`:root {
  --via-scoped: var(--scoped, #000001);
  --via-supports: var(--sup, #000002);
  --via-registered: var(--reg, #000003);
  --via-missing: var(--nope, #000004);
  --via-cycle: var(--loop, #000005);
  --loop: var(--loop);
  --via-oversize: var(--d14, #000006);
${doubling}
}
main .x { --scoped: #ff0000; }
@supports (color: red) { :root { --sup: #ff0000; } }
@property --reg { syntax: "<color>"; inherits: true; initial-value: red; }
:root { --reg: #0000ff; }
`),
    ],
    { schemes: ["light"], patterns: [] },
  );
  for (const name of ["--via-scoped", "--via-supports", "--via-registered", "--via-oversize"]) {
    const result = resolveToken(graph, name, "light");
    assert.equal(result.status, "unsupported", `${name} must not fall back past an unknown value`);
    assert.equal(result.value, null, name);
  }
  assert.equal(resolveToken(graph, "--via-missing", "light").value, "#000004", "missing references still use the fallback");
  assert.equal(resolveToken(graph, "--via-cycle", "light").value, "#000005", "cyclic references still use the fallback");
  assert.equal(resolveValue(graph, "var(--scoped, #ffffff)", "light").status, "unsupported");
  assert.equal(resolveValue(graph, "var(--never, #ffffff)", "light").value, "#ffffff");

  // End to end: an unknown reference with a literal fallback is unresolved, never drift.
  const { findings } = await analyze("fallback.html");
  findings.forEach(assertActionable);
  assert.deepEqual(
    byRule(findings, "colors/token-value-drift").map((finding) => [finding.token, finding.scheme, finding.evidence, finding.actual.resolved]),
    [
      ["--color-fg", "light", "resolved", "rgb(34, 34, 34)"],
      ["--color-fg", "dark", "resolved", "rgb(34, 34, 34)"],
    ],
  );
  assert.deepEqual(
    byRule(findings, "colors/unresolved-value").map((finding) => finding.token).sort(),
    ["--color-action", "--color-brand", "--color-hover", "--color-link"],
  );
  assert.ok(byRule(findings, "colors/unresolved-value").every((finding) => finding.scheme === null));
});

test("evaluates theme-selector-only tokens only in their scheme", async () => {
  const contract = {
    schemaVersion: 1,
    name: "Theme-only",
    themes: ["light", "dark"],
    sources: [{ id: "core-colors", role: "canonical", type: "css", path: "tokens.css", domains: ["color"] }],
    tokenPatterns: { color: ["--color-*"] },
    themeSelectors: { dark: ['[data-theme="dark"]'] },
  };
  const tokens = `:root { --color-bg: #ffffff; }
[data-theme="dark"] { --color-bg: #111111; --color-glow: #333333; --color-glow-alias: var(--color-glow); }
`;
  const design = await virtualDesign(contract, tokens);
  const { findings, context } = await analyze("theme-only.html", { design });
  findings.forEach(assertActionable);
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.scheme, finding.token]),
    [["colors/undeclared-token", "dark", "--color-extra"]],
    "no light missing-reference or unresolved finding for dark-only tokens (target and canonical)",
  );

  const glow = inventoryColors(context).tokens.filter((row) => row.name === "--color-glow");
  assert.deepEqual(glow.map((row) => [row.scheme, row.status]), [["dark", "resolved"]], "light has no --color-glow row");
});

test("treats valid dynamic colors as unresolved and keeps invalid syntax invalid", async () => {
  for (const design of [undefined, createDiscoveryDesign()]) {
    const { findings } = await analyze("dynamic.html", { design });
    findings.forEach(assertActionable);
    const rows = findings.map((finding) => [finding.rule, finding.selector, finding.severity, finding.actual.value]);
    const expected = [
      ["colors/unresolved-value", ".a", "notice", "color-mix(in srgb, currentColor 50%, white)"],
      ["colors/unresolved-value", ".b", "notice", "color-mix(in srgb, Canvas, CanvasText)"],
      ["colors/unresolved-value", ".c", "notice", "rgb(from currentColor r g b / 50%)"],
      ["colors/invalid-color", ".e", "error", "color-mix(in srgb, #ggg, white)"],
      ["colors/invalid-color", ".f", "error", "rgb(1 2)"],
    ];
    if (design === undefined) {
      // The canonical token redefined with a dynamic value is unresolved, not drift or invalid.
      expected.unshift(["colors/unresolved-value", ":root", "notice", "color-mix(in srgb, currentColor, white)"]);
    }
    assert.deepEqual(rows, expected, design ? "discovery" : "conformance");
    assert.ok(findings.every((finding) => finding.scheme === null));
  }
});

test("analyzes light-dark() branches only in their own scheme", async () => {
  assert.equal(parseCssColor("light-dark(#ffffff, #000000)"), null, "no scheme, no static value");
  assert.equal(parseCssColor("light-dark(#ffffff, #000000)", { scheme: "light" }).key, parseCssColor("#ffffff").key);
  assert.equal(parseCssColor("light-dark(#ffffff, #000000)", { scheme: "dark" }).key, parseCssColor("#000000").key);
  assert.equal(
    parseCssColor("color-mix(in srgb, light-dark(#ff0000, #0000ff), #0000ff)", { scheme: "dark" }).key,
    parseCssColor("#0000ff").key,
  );
  assert.equal(parseCssColor("light-dark(#ffffff)", { scheme: "light" }), null, "wrong arity is not a color");

  const { findings } = await analyze("light-dark.html");
  findings.forEach(assertActionable);
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.selector, finding.scheme, finding.token, finding.actual.value]),
    [
      ["colors/token-value-drift", ":root", "dark", "--color-fg", "light-dark(#111111, #000000)"],
      ["colors/token-bypass", ".ld1", "light", "--color-fg", "#111111"],
      ["colors/token-bypass", ".ld1", "dark", "--color-fg", "#f5f5f5"],
      ["colors/off-design", ".ld2", "light", null, "#ff0000"],
      ["colors/token-bypass", ".ld2", "dark", "--color-bg", "#111111"],
      ["colors/token-bypass", ".ld3", "dark", "--color-brand", "#ff3366"],
      ["colors/invalid-color", ".ld4", null, null, "#ggg"],
    ],
  );
  assert.equal(findings[0].actual.resolved, "rgb(0, 0, 0)");
  assert.equal(findings[0].expected.value, "#f5f5f5");
});

test("reports undeclared color tokens only in canonical schemes", async () => {
  const design = await loadDesignContract(fixture("design-light-only", ".design-conform.json"));
  assert.equal(design.themes.find((theme) => theme.name === "dark").authority.color.status, "not-configured");
  const { findings } = await analyze("light-only.html", { design });
  findings.forEach(assertActionable);
  assert.deepEqual(
    byRule(findings, "colors/undeclared-token").map((finding) => [finding.token, finding.scheme]),
    [["--color-extra", "light"]],
    "dark has no canonical color authority, so no dark verdict",
  );
});

test("scans custom properties for colors only when the whole value is a color", async () => {
  const { findings, target } = await analyze("named-families.html");
  findings.forEach(assertActionable);
  // Coral and Tomato inside family lists are names, not colors; a token whose whole value is a color still counts.
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.selector, finding.actual.property, finding.actual.value]),
    [["colors/off-design", ":root", "--accent-raw", "tomato"]],
  );

  const discovery = { target, design: createDiscoveryDesign() };
  assert.deepEqual(analyzeColors(discovery), []);
  assert.deepEqual(inventoryColors(discovery).literals, []);
  assert.deepEqual(
    inventoryColors(discovery).tokens.map((row) => [row.name, row.scheme]),
    [
      ["--accent-raw", "dark"],
      ["--accent-raw", "light"],
    ],
  );
});
