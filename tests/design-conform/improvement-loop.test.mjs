import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createAnalysisContext } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/analysis-context.mjs";
import { COLOR_RULES } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/colors.mjs";
import {
  ComparisonError,
  SUGGESTED_SKILLS,
  assignFindingIds,
  compareReports,
  createFindingId,
  enrichFinding,
  routeOf,
} from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/comparison.mjs";
import { loadDesignContract } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/design-loader.mjs";
import { loadTarget } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/document-loader.mjs";
import { validateHtmlSource } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/html-validation.mjs";
import { MARKUP_RULES } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/markup.mjs";
import { formatText, validateReport } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/report.mjs";
import { SEMANTIC_RULES } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/semantics.mjs";
import { TYPOGRAPHY_RULES } from "../../plugins/stuffbucket/skills/design-conform/scripts/lib/typography.mjs";
import { EXIT, analyzeContext, runConform } from "../../plugins/stuffbucket/skills/design-conform/scripts/conform.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const fixtures = path.join(here, "fixtures", "improvement");
const cliRel = (...parts) => ["tests", "design-conform", "fixtures", "cli", ...parts].join("/");
const CLI_PAGE = cliRel("site", "page.html");
const CLI_DESIGN = cliRel("design", ".design-conform.json");

const ALLOWED_SKILLS = [
  "design-normalize",
  "design-extract",
  "design-typeset",
  "design-harden",
  "design-check",
  "design-arrange",
  "design-adapt",
  "design-critique",
  "design-polish",
];

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

function sink() {
  const chunks = [];
  return { write: (chunk) => chunks.push(String(chunk)), text: () => chunks.join("") };
}

async function run(args, { cwd = repoRoot } = {}) {
  const stdout = sink();
  const stderr = sink();
  const code = await runConform(args, { cwd, fetchImpl: neverFetch, stdout, stderr });
  return { code, stdout: stdout.text(), stderr: stderr.text() };
}

/** A report-shaped finding with every version-1 field. */
function finding(overrides = {}) {
  return {
    findingId: null,
    domain: "colors",
    rule: "colors/off-design",
    severity: "warning",
    evidence: "source",
    change: null,
    message: "color: #ff9900 is not a canonical color value",
    impact: "The color is outside the canonical palette for this scheme.",
    recommendation: "Use the closest canonical color token.",
    fixability: "judgment",
    suggestedSkill: "design-normalize",
    token: null,
    expected: null,
    actual: { value: "#ff9900", resolved: "#ff9900", property: "color", source: { file: "site/site.css", line: 10, column: 3 } },
    scheme: null,
    selector: ".card",
    nodeId: null,
    component: null,
    ...overrides,
  };
}

const withSource = (base, source) => ({ ...base, actual: { ...base.actual, source: { ...base.actual.source, ...source } } });
const withActual = (base, actual) => ({ ...base, actual: { ...base.actual, ...actual } });

/** A minimal report-shaped value for comparison unit tests. */
function report(findings, overrides = {}) {
  return {
    schemaVersion: 1,
    mode: "conformance",
    design: { fingerprint: "sha256:aaaa" },
    options: { checks: ["markup", "semantics", "colors", "typography"], schemes: ["light", "dark"], identityToken: null },
    domains: {
      markup: { status: "complete", blockedBy: [] },
      semantics: { status: "complete", blockedBy: [] },
      colors: { status: "complete", blockedBy: [] },
      typography: { status: "complete", blockedBy: [] },
    },
    findings: assignFindingIds(findings),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------

test("keeps finding ID stable when only line and column move", () => {
  const base = finding();
  const id = createFindingId(base);
  assert.match(id, /^v1-[0-9a-f]{16}$/);

  const moved = {
    ...withSource(base, { line: 42, column: 9 }),
    // Prose, severity, impact, recommendation, evidence and values are not identity.
    message: "different prose",
    severity: "error",
    evidence: "resolved",
    impact: "Different impact.",
    recommendation: "Different recommendation.",
    fixability: "manual",
    actual: { ...base.actual, value: "#ff9901", resolved: "#ff9901", source: { file: "site/site.css", line: 42, column: 9 } },
  };
  assert.equal(createFindingId(moved), id);

  // Equivalent spellings of one public path normalize to the same identity.
  assert.equal(createFindingId(withSource(base, { file: "./site/site.css" })), id);
  assert.equal(createFindingId(withSource(base, { file: "site\\site.css" })), id);
  assert.equal(createFindingId(withSource(base, { file: "site/./sub/../site.css" })), id);

  // A selector is the target; the positional node id does not perturb it.
  const markup = finding({ domain: "markup", rule: "html/no-dup-id", selector: "html > body > main > p", nodeId: "n8", actual: { value: "id", source: { file: "a.html", line: 3, column: 1 } } });
  assert.equal(createFindingId({ ...withSource(markup, { line: 30 }), nodeId: "n12" }), createFindingId(markup));

  // Same-key findings get ordinal suffixes in report order, independent of their lines.
  const twins = assignFindingIds([base, withSource(base, { line: 20 })]);
  assert.deepEqual(twins.map((entry) => entry.findingId), [id, `${id}-2`]);
  const shifted = assignFindingIds([withSource(base, { line: 12 }), withSource(base, { line: 25 })]);
  assert.deepEqual(shifted.map((entry) => entry.findingId), [id, `${id}-2`]);
  // assignFindingIds copies; inputs are not mutated.
  assert.equal(base.findingId, null);
});

test("changes finding ID when rule, target, property, token, selector fingerprint, or scheme changes", () => {
  const base = finding();
  const id = createFindingId(base);
  const variants = {
    rule: { ...base, rule: "colors/token-bypass" },
    domain: { ...base, domain: "typography" },
    path: withSource(base, { file: "site/other.css" }),
    selector: { ...base, selector: ".card--large" },
    property: withActual(base, { property: "background-color" }),
    token: { ...base, token: "--color-action" },
    scheme: { ...base, scheme: "dark" },
  };
  const ids = new Map([["base", id]]);
  for (const [name, variant] of Object.entries(variants)) {
    const variantId = createFindingId(variant);
    assert.notEqual(variantId, id, `${name} must change the ID`);
    ids.set(name, variantId);
  }
  assert.equal(new Set(ids.values()).size, ids.size, "every semantic change yields a distinct ID");

  // Without a selector, the node fingerprint is the target.
  const inline = finding({ selector: null, nodeId: "n4" });
  assert.notEqual(createFindingId(inline), createFindingId({ ...inline, nodeId: "n5" }));
  assert.notEqual(createFindingId(inline), createFindingId({ ...inline, nodeId: null }));
  // A selector target and a node target with the same text are distinct.
  assert.notEqual(createFindingId(finding({ selector: "n4", nodeId: null })), createFindingId(inline));
});

test("classifies compatible findings as new, unchanged, and resolved", () => {
  const kept = finding();
  const fixed = finding({ rule: "colors/token-bypass", selector: ".button", token: "--color-action" });
  const regressed = finding({ selector: ".badge" });
  const previous = report([fixed, kept]);
  const current = report([withSource(kept, { line: 99 }), regressed]);
  const before = JSON.stringify({ previous, current });

  const result = compareReports(current, previous);
  assert.deepEqual(
    result.findings.map((entry) => [entry.selector, entry.change]),
    [
      [".card", "unchanged"],
      [".badge", "new"],
    ],
  );
  assert.equal(result.findings[0].findingId, previous.findings[1].findingId);
  assert.equal(result.findings[0].actual.source.line, 99, "current location is reported for unchanged findings");
  assert.deepEqual(
    result.resolvedFindings.map((entry) => [entry.rule, entry.selector, entry.change, entry.findingId]),
    [["colors/token-bypass", ".button", "resolved", previous.findings[0].findingId]],
  );
  assert.deepEqual(result.comparisonSummary, {
    baseline: { mode: "conformance", fingerprint: "sha256:aaaa", findings: 2 },
    new: 1,
    unchanged: 1,
    resolved: 1,
    domainStatusChanges: [],
  });
  assert.equal(JSON.stringify({ previous, current }), before, "inputs are not mutated");

  // Deterministic: order follows the current report, then the previous report.
  assert.deepEqual(compareReports(current, previous), result);

  // A domain whose status changed is called out, because missing evidence can look like a fix.
  const partial = report([kept], { domains: { ...current.domains, colors: { status: "partial", blockedBy: [] } } });
  assert.deepEqual(compareReports(partial, previous).comparisonSummary.domainStatusChanges, [
    { domain: "colors", previous: "complete", current: "partial" },
  ]);

  // Discovery reports compare with discovery reports.
  const discovery = (findings) => report(findings, { mode: "discovery", design: { fingerprint: null } });
  const compared = compareReports(discovery([regressed]), discovery([kept]));
  assert.deepEqual([compared.comparisonSummary.new, compared.comparisonSummary.resolved], [1, 1]);
});

test("rejects comparison across schema versions or design fingerprints", async () => {
  const current = report([finding()]);
  const reject = (previous, pattern) =>
    assert.throws(
      () => compareReports(current, previous),
      (error) => error instanceof ComparisonError && error.kind === "incompatible" && pattern.test(error.message),
    );
  reject({ ...current, schemaVersion: 2 }, /schema version 2/);
  reject({ ...current, design: { fingerprint: "sha256:bbbb" } }, /design fingerprint/);
  reject({ ...current, mode: "discovery", design: { fingerprint: null } }, /discovery/);
  reject({ ...current, options: { ...current.options, checks: ["colors"] } }, /--checks/);
  reject({ ...current, options: { ...current.options, schemes: ["light"] } }, /--schemes/);
  reject({ ...current, options: { ...current.options, identityToken: "--color-brand" } }, /--identity-token/);
  const discoveryCurrent = { ...current, mode: "discovery", design: { fingerprint: null } };
  assert.throws(() => compareReports(discoveryCurrent, current), (error) => error instanceof ComparisonError && /discovery/.test(error.message));

  // The CLI validates the prior report before analysis and maps failures to usage/operational exits.
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "design-conform-compare-")));
  try {
    const write = (name, value) => {
      const file = path.join(scratch, name);
      writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
      return file;
    };
    const conformance = await run([CLI_PAGE, "--design", CLI_DESIGN, "--json"]);
    assert.equal(conformance.code, 0, conformance.stderr);
    const prior = JSON.parse(conformance.stdout);
    const discovery = await run([CLI_PAGE, "--json"]);
    const discoveryPrior = JSON.parse(discovery.stdout);

    const cases = [
      { name: "missing", args: [CLI_PAGE, "--compare", path.join(scratch, "nope.json")], code: EXIT.operational, pattern: /comparison report/i },
      { name: "not json", args: [CLI_PAGE, "--compare", write("bad.json", "{")], code: EXIT.operational, pattern: /not valid JSON/i },
      {
        name: "schema-invalid",
        args: [CLI_PAGE, "--compare", write("invalid.json", { ...prior, findings: [{ rule: "x" }] })],
        code: EXIT.operational,
        pattern: /violates/i,
      },
      {
        name: "schema version",
        args: [CLI_PAGE, "--design", CLI_DESIGN, "--compare", write("v2.json", { ...prior, schemaVersion: 2 })],
        code: EXIT.usage,
        pattern: /schema version 2/,
      },
      {
        name: "design fingerprint",
        args: [CLI_PAGE, "--design", CLI_DESIGN, "--compare", write("other-design.json", { ...prior, design: { ...prior.design, fingerprint: `sha256:${"0".repeat(64)}` } })],
        code: EXIT.usage,
        pattern: /design fingerprint/,
      },
      { name: "discovery vs conformance", args: [CLI_PAGE, "--design", CLI_DESIGN, "--compare", write("discovery.json", discoveryPrior)], code: EXIT.usage, pattern: /discovery/ },
      { name: "conformance vs discovery", args: [CLI_PAGE, "--compare", write("conformance.json", prior)], code: EXIT.usage, pattern: /discovery/ },
      { name: "options", args: [CLI_PAGE, "--design", CLI_DESIGN, "--checks", "colors", "--compare", write("options.json", prior)], code: EXIT.usage, pattern: /--checks/ },
      { name: "empty value", args: [CLI_PAGE, "--compare", ""], code: EXIT.usage, pattern: /--compare/ },
      { name: "missing value", args: [CLI_PAGE, "--compare"], code: EXIT.usage, pattern: /compare/ },
      // Validated before analysis: an invalid prior wins over an unreadable target.
      { name: "before analysis", args: ["does-not-exist.html", "--compare", write("bad2.json", "[]")], code: EXIT.operational, pattern: /comparison report/i },
    ];
    for (const entry of cases) {
      const result = await run(entry.args);
      assert.equal(result.code, entry.code, `${entry.name}: ${result.stderr}`);
      assert.equal(result.stdout, "", entry.name);
      assert.match(result.stderr, entry.pattern, entry.name);
      assert.doesNotMatch(result.stderr, /internal error/, entry.name);
    }

    // Discovery compares with discovery.
    const ok = await run([CLI_PAGE, "--compare", write("discovery-ok.json", discoveryPrior), "--json"]);
    assert.equal(ok.code, 0, ok.stderr);
    const compared = JSON.parse(ok.stdout);
    assert.equal(compared.comparisonSummary.unchanged, discoveryPrior.findings.length);
    assert.equal(compared.comparisonSummary.new + compared.comparisonSummary.resolved, 0);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("adds impact, recommendation, fixability, and valid design-skill routing", async () => {
  assert.deepEqual([...SUGGESTED_SKILLS].sort(), [...ALLOWED_SKILLS].sort());

  // Every rule the analyzers export is routed to an allowed skill.
  const exported = [
    ...[...MARKUP_RULES].map((rule) => ["markup", `html/${rule}`]),
    ...[...SEMANTIC_RULES].map((rule) => ["semantics", `semantics/${rule}`]),
    ...COLOR_RULES.map((rule) => ["colors", rule]),
    ...TYPOGRAPHY_RULES.map((rule) => ["typography", rule]),
  ];
  for (const [domain, rule] of exported) {
    const route = routeOf(domain, rule);
    assert.ok(route, `${domain} ${rule} is routed`);
    assert.ok(ALLOWED_SKILLS.includes(route.suggestedSkill), `${rule} -> ${route.suggestedSkill}`);
    assert.ok(["deterministic", "judgment", "manual"].includes(route.fixability), rule);
  }

  // The identity-background notice asks for review, not normalization or colorizing.
  assert.deepEqual(routeOf("colors", "colors/identity-background"), { suggestedSkill: "design-check", fixability: "judgment" });

  // Unknown rules, including known rule ids under the wrong domain, route to design-check with judgment.
  for (const unknown of [
    finding({ rule: "colors/brand-new-rule", fixability: "deterministic", suggestedSkill: "design-colorize" }),
    finding({ domain: "markup", rule: "colors/off-design" }),
    finding({ domain: "layout", rule: "layout/overlap", impact: null, recommendation: "" }),
  ]) {
    const enriched = enrichFinding(unknown);
    assert.equal(enriched.suggestedSkill, "design-check", unknown.rule);
    assert.equal(enriched.fixability, "judgment", unknown.rule);
    assert.ok(enriched.impact.length > 0 && enriched.recommendation.length > 0, unknown.rule);
  }
  // Analyzer prose is kept; the routing table decides skill and fixability.
  const known = enrichFinding(finding({ rule: "colors/token-bypass", fixability: "manual", suggestedSkill: "design-colorize" }));
  assert.deepEqual([known.impact, known.recommendation, known.fixability, known.suggestedSkill], [
    finding().impact,
    finding().recommendation,
    "deterministic",
    "design-normalize",
  ]);
  assert.equal(enrichFinding(finding({ impact: "" })).impact.length > 0, true, "missing impact is filled");

  // The routing table agrees with the analyzers on every rule the fixtures exercise.
  const design = await loadDesignContract(path.join(repoRoot, CLI_DESIGN));
  const target = await loadTarget(path.join(repoRoot, CLI_PAGE), { fetchImpl: neverFetch });
  const htmlValidation = await validateHtmlSource({ source: target.html, file: target.input.identity });
  const context = createAnalysisContext({
    design,
    target,
    htmlValidation,
    checks: ["markup", "semantics", "colors", "typography"],
    schemes: ["light", "dark"],
    identityToken: "color-brand",
    cwd: repoRoot,
  });
  const raw = analyzeContext(context);
  assert.ok(raw.length > 5);
  for (const entry of raw) {
    const enriched = enrichFinding(entry);
    assert.equal(enriched.fixability, entry.fixability, entry.rule);
    if (entry.rule !== "colors/identity-background") assert.equal(enriched.suggestedSkill, entry.suggestedSkill, entry.rule);
  }

  // Every emitted finding carries complete, schema-enforced action metadata.
  const result = await run([CLI_PAGE, "--design", CLI_DESIGN, "--identity-token", "color-brand", "--json"]);
  assert.equal(result.code, 0, result.stderr);
  const emitted = JSON.parse(result.stdout);
  assert.ok(validateReport(emitted).valid);
  assert.equal(emitted.comparisonSummary, null);
  assert.equal(emitted.resolvedFindings, null);
  for (const entry of emitted.findings) {
    assert.match(entry.findingId, /^v1-[0-9a-f]{16}(-[0-9]+)?$/);
    assert.equal(entry.change, null);
    assert.ok(ALLOWED_SKILLS.includes(entry.suggestedSkill), `${entry.rule} -> ${entry.suggestedSkill}`);
    assert.ok(["deterministic", "judgment", "manual"].includes(entry.fixability));
    assert.ok(entry.impact.length > 0 && entry.recommendation.length > 0);
  }
  assert.equal(new Set(emitted.findings.map((entry) => entry.findingId)).size, emitted.findings.length, "IDs are unique");
  const identity = emitted.findings.find((entry) => entry.rule === "colors/identity-background");
  assert.equal(identity.suggestedSkill, "design-check");

  // The schema rejects routes outside the approved set.
  const invalid = JSON.parse(JSON.stringify(emitted));
  invalid.findings[0].suggestedSkill = "design-colorize";
  assert.equal(validateReport(invalid).valid, false);
  const noChange = JSON.parse(JSON.stringify(emitted));
  noChange.findings[0].change = "resolved";
  assert.equal(validateReport(noChange).valid, false, "current findings are never resolved");

  // Text shows the identity and route as metadata.
  const text = formatText(emitted);
  assert.ok(text.includes(identity.findingId));
  assert.match(text, /judgment; design-check/);
});

test("proves a before-and-after token fix becomes resolved without hiding unrelated findings", async () => {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "design-conform-improve-")));
  const site = path.join(scratch, "site");
  const hashes = () =>
    Object.fromEntries(
      readdirSync(site)
        .sort()
        .map((name) => [name, createHash("sha256").update(readFileSync(path.join(site, name))).digest("hex")]),
    );
  try {
    cpSync(path.join(fixtures, "design"), path.join(scratch, "design"), { recursive: true });
    cpSync(path.join(fixtures, "before"), site, { recursive: true });
    const args = ["site/index.html", "--design", "design/.design-conform.json", "--checks", "markup,semantics,colors"];

    const before = await run([...args, "--json"], { cwd: scratch });
    assert.equal(before.code, 0, before.stderr);
    writeFileSync(path.join(scratch, "before.json"), before.stdout);
    const prior = JSON.parse(before.stdout);
    const bypass = prior.findings.find((entry) => entry.rule === "colors/token-bypass");
    const card = prior.findings.find((entry) => entry.rule === "colors/off-design" && entry.selector === ".card");
    const alt = prior.findings.find((entry) => entry.domain === "semantics");
    assert.ok(bypass && card && alt, JSON.stringify(prior.findings.map((entry) => entry.rule)));

    // Apply the token fix; unrelated lines move and one new issue appears.
    cpSync(path.join(fixtures, "after"), site, { recursive: true });
    const sourcesBefore = hashes();

    const after = await run([...args, "--compare", "before.json", "--json"], { cwd: scratch });
    assert.equal(after.code, EXIT.ok, after.stderr);
    const compared = JSON.parse(after.stdout);
    assert.ok(validateReport(compared).valid, JSON.stringify(validateReport(compared).errors));
    assert.deepEqual(hashes(), sourcesBefore, "routing hints never edit source");

    const byId = new Map(compared.findings.map((entry) => [entry.findingId, entry]));
    assert.equal(byId.get(card.findingId)?.change, "unchanged", "moved off-design finding keeps its ID");
    assert.notEqual(byId.get(card.findingId).actual.source.line, card.actual.source.line, "the unchanged finding did move");
    assert.equal(byId.get(alt.findingId)?.change, "unchanged", "unrelated semantics finding is still reported");
    assert.ok(!byId.has(bypass.findingId));
    assert.deepEqual(
      compared.resolvedFindings.map((entry) => [entry.findingId, entry.rule, entry.change]),
      [[bypass.findingId, "colors/token-bypass", "resolved"]],
    );
    const added = compared.findings.filter((entry) => entry.change === "new");
    assert.deepEqual(
      added.map((entry) => [entry.rule, entry.selector]),
      [["colors/off-design", ".badge"]],
    );
    assert.deepEqual(
      { new: compared.comparisonSummary.new, unchanged: compared.comparisonSummary.unchanged, resolved: compared.comparisonSummary.resolved },
      { new: 1, unchanged: prior.findings.length - 1, resolved: 1 },
    );
    assert.equal(compared.summary.warning, compared.findings.filter((entry) => entry.severity === "warning").length);

    // Text groups new findings first, then unchanged, then resolved.
    const text = await run([...args, "--compare", "before.json"], { cwd: scratch });
    assert.equal(text.code, EXIT.ok, text.stderr);
    const at = (label) => text.stdout.indexOf(label);
    assert.match(text.stdout, /Comparison: 1 new, \d+ unchanged, 1 resolved/);
    assert.ok(at("New findings (1)") > 0 && at("New findings (1)") < at("Unchanged findings") && at("Unchanged findings") < at("Resolved findings (1)"), text.stdout);
    assert.ok(text.stdout.slice(at("Resolved findings (1)")).includes("colors/token-bypass"));
    assert.ok(text.stdout.slice(at("New findings (1)"), at("Unchanged findings")).includes(".badge"));

    // Deterministic across repeated runs.
    const again = await run([...args, "--compare", "before.json", "--json"], { cwd: scratch });
    assert.equal(again.stdout, after.stdout);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
