import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import Ajv from "ajv";

import { createAnalysisContext } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/analysis-context.mjs";
import { loadDesignContract } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/design-loader.mjs";
import { loadTarget } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/document-loader.mjs";
import { validateHtmlSource } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/html-validation.mjs";
import { collectReport, formatJson, formatText } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/report.mjs";
import { ANALYZERS, analyzeContext, runConform } from "../../plugins/stuffbucket/catalog/design-conform/scripts/conform.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const cli = path.join(repoRoot, "plugins", "stuffbucket", "catalog", "design-conform", "scripts", "conform.mjs");
const schemaPath = path.join(repoRoot, "plugins", "stuffbucket", "catalog", "design-conform", "scripts", "lib", "report.schema.json");

// Paths are given relative to the repository root, as a user would type them.
const rel = (...parts) => ["tests", "design-conform", "fixtures", "cli", ...parts].join("/");
const DESIGN = rel("design", ".design-conform.json");
const BROKEN_COLOR_DESIGN = rel("design-invalid-color", ".design-conform.json");
const PAGE = rel("site", "page.html");

const DOMAINS = ["markup", "semantics", "colors", "typography"];
const VERDICT_RULES = new Set([
  "colors/off-design",
  "colors/undeclared-token",
  "colors/token-value-drift",
  "colors/token-bypass",
]);

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

function sink() {
  const chunks = [];
  return { write: (chunk) => chunks.push(String(chunk)), text: () => chunks.join("") };
}

/** Run the CLI in-process; the working directory defaults to the repository root. */
async function run(args, { fetchImpl = neverFetch, cwd = repoRoot } = {}) {
  const stdout = sink();
  const stderr = sink();
  const code = await runConform(args, { cwd, fetchImpl, stdout, stderr });
  return { code, stdout: stdout.text(), stderr: stderr.text() };
}

async function runJson(args, options) {
  const result = await run([...args, "--json"], options);
  assert.equal(result.code, 0, result.stderr);
  return { ...result, report: JSON.parse(result.stdout) };
}

let validateSchema = null;
function assertReportSchema(report) {
  validateSchema ??= new Ajv({ allErrors: true, strict: true, allowUnionTypes: true }).compile(
    JSON.parse(readFileSync(schemaPath, "utf8")),
  );
  assert.ok(validateSchema(report), JSON.stringify(validateSchema.errors, null, 2));
}

const byDomain = (report, domain) => report.findings.filter((finding) => finding.domain === domain);
const rules = (findings) => findings.map((finding) => finding.rule);

/** Every non-empty subset of the four domains, in canonical order. */
function subsets(items) {
  const result = [];
  for (let mask = 1; mask < 1 << items.length; mask += 1) {
    result.push(items.filter((_, index) => mask & (1 << index)));
  }
  return result;
}

// ---------------------------------------------------------------------------

test("runs all analyzers and validates ReportV1 against its JSON schema", async () => {
  const { report, stdout } = await runJson([PAGE, "--design", DESIGN, "--identity-token", "color-brand"]);
  assertReportSchema(report);

  assert.equal(report.schemaVersion, 1);
  assert.deepEqual(report.options.checks, DOMAINS);
  assert.deepEqual(report.options.schemes, ["light", "dark"]);
  assert.equal(report.options.identityToken, "--color-brand");
  assert.deepEqual(Object.keys(report.domains), DOMAINS);
  for (const domain of DOMAINS) {
    assert.ok(byDomain(report, domain).length > 0, `${domain} produced findings`);
    assert.equal(report.domains[domain].status, "complete", domain);
  }
  assert.ok(rules(byDomain(report, "markup")).includes("html/no-dup-id"));
  assert.ok(rules(byDomain(report, "colors")).includes("colors/token-value-drift"));
  assert.ok(rules(byDomain(report, "colors")).includes("colors/identity-background"));

  // Design fingerprint and dual provenance.
  const design = await loadDesignContract(path.join(repoRoot, DESIGN));
  assert.equal(report.design.fingerprint, design.fingerprint);
  assert.equal(report.design.name, "CLI Fixture");
  assert.equal(report.design.source, DESIGN);
  assert.deepEqual(
    report.design.sources.map((source) => [source.id, source.path, source.sha256 !== null]),
    [
      ["core-colors", rel("design", "tokens.css"), true],
      ["core-type", rel("design", "type.css"), true],
    ],
  );
  assert.deepEqual(report.input.kind, "file");
  assert.equal(report.input.value, PAGE);
  assert.deepEqual(
    report.input.stylesheets.map((sheet) => [sheet.identity, sheet.kind, sheet.withinRoot]),
    [[rel("site", "css", "site.css"), "link", true]],
  );

  // Capabilities record the validator and ARIA baseline actually used.
  assert.match(report.capabilities.htmlValidator, /^html-validate@\d+\.\d+\.\d+$/);
  assert.equal(typeof report.capabilities.ariaBaseline, "string");
  assert.equal(report.capabilities.runtimeDom, false);
  assert.equal(report.capabilities.layout, false);

  // Severity counts partition the findings; unresolved is an overlapping evidence count.
  const count = (predicate) => report.findings.filter(predicate).length;
  assert.equal(report.summary.error, count((finding) => finding.severity === "error"));
  assert.equal(report.summary.warning, count((finding) => finding.severity === "warning"));
  assert.equal(report.summary.notice, count((finding) => finding.severity === "notice"));
  assert.equal(report.summary.error + report.summary.warning + report.summary.notice, report.findings.length);
  assert.equal(report.summary.unresolved, count((finding) => finding.evidence === "unresolved"));

  // Public output never leaks absolute source paths; internal identities stay absolute.
  assert.ok(!stdout.includes(repoRoot), "report contains an absolute repository path");
  for (const finding of report.findings) {
    assert.ok(!path.isAbsolute(finding.actual.source.file ?? ""), finding.actual.source.file);
  }

  // Text is a projection of the same report.
  const text = formatText(report);
  assert.match(text, /Mode: conformance/);
  assert.match(text, new RegExp(`${report.summary.error} errors?`));
  assert.ok(text.includes("html/no-dup-id"));
  assert.ok(!text.includes(repoRoot));
  assert.equal(formatJson(report), stdout);
});

test("labels no-design output discovery and configured output conformance", async () => {
  const { report: discovery } = await runJson([PAGE]);
  assertReportSchema(discovery);
  assert.equal(discovery.mode, "discovery");
  assert.deepEqual(
    [discovery.design.name, discovery.design.source, discovery.design.fingerprint],
    [null, null, null],
  );
  assert.equal(discovery.domains.markup.status, "complete");
  assert.equal(discovery.domains.semantics.status, "complete");
  for (const domain of ["colors", "typography"]) {
    assert.equal(discovery.domains[domain].status, "not-configured", domain);
    assert.ok(discovery.domains[domain].blockedBy.some((entry) => entry.code === "design-not-configured"), domain);
  }
  assert.ok(!discovery.findings.some((finding) => VERDICT_RULES.has(finding.rule)), "discovery issued a design verdict");
  assert.match(formatText(discovery), /Mode: discovery/);

  const { report: conformance } = await runJson([PAGE, "--design", DESIGN]);
  assertReportSchema(conformance);
  assert.equal(conformance.mode, "conformance");
  assert.match(conformance.design.fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.equal(conformance.domains.colors.status, "complete");
  assert.equal(conformance.domains.typography.status, "complete");
  assert.ok(conformance.findings.some((finding) => VERDICT_RULES.has(finding.rule)));
});

test("keeps invalid color design blocked while markup remains complete", async () => {
  const { report, code } = await runJson([PAGE, "--design", BROKEN_COLOR_DESIGN]);
  assert.equal(code, 0);
  assertReportSchema(report);
  assert.equal(report.mode, "conformance");
  assert.equal(report.domains.colors.status, "blocked");
  assert.ok(report.domains.colors.blockedBy.some((entry) => entry.code === "source-unparseable"));
  assert.equal(report.domains.markup.status, "complete");
  assert.equal(report.domains.semantics.status, "complete");
  assert.equal(report.domains.typography.status, "complete");
  assert.ok(!report.findings.some((finding) => VERDICT_RULES.has(finding.rule)), "blocked colors issued a verdict");
  assert.ok(byDomain(report, "markup").length > 0);
  assert.ok(report.design.diagnostics.some((diagnostic) => diagnostic.code === "source-unparseable"));
});

test("marks unavailable optional evidence partial and required load failure operational", async () => {
  // A same-origin stylesheet behind an unevaluated @supports condition may or may not apply: partial.
  const supports = rel("site", "supports.html");
  const missing = rel("site", "css", "missing-supports.css");
  const { report, stdout } = await runJson([supports, "--design", DESIGN]);
  assertReportSchema(report);
  assert.equal(report.domains.markup.status, "complete");
  assert.equal(report.domains.semantics.status, "complete");
  for (const domain of ["colors", "typography"]) {
    assert.equal(report.domains[domain].status, "partial", domain);
    assert.deepEqual(
      report.domains[domain].blockedBy.map((entry) => [entry.code, entry.scheme]),
      [["stylesheet-unavailable", null]],
      domain,
    );
  }
  assert.deepEqual(
    report.capabilities.unavailableStylesheets.map((entry) => [entry.resolved, entry.reason, entry.conditional, entry.schemes]),
    [[missing, "not-found", true, ["light", "dark"]]],
  );

  // Repeated incomplete-input notices are aggregated, never dropped.
  const notices = report.findings.filter((finding) => finding.message.includes(`${missing} is unavailable`));
  assert.ok(notices.length >= 2, "fixture should repeat the incomplete-input notice");
  const [aggregate] = report.capabilities.incompleteInputs;
  assert.equal(aggregate.input, missing);
  assert.deepEqual(aggregate.schemes, ["light", "dark"]);
  assert.equal(aggregate.findings, notices.length);
  const text = formatText(report);
  const mentions = text.split(missing).length - 1;
  assert.ok(mentions < notices.length, `text repeats the notice ${mentions} times`);
  assert.match(text, new RegExp(`${notices.length} unresolved findings? depend on unavailable stylesheet`));
  assert.ok(!stdout.includes(repoRoot));

  // A missing unconditional same-origin stylesheet is an operational failure.
  const required = await run([rel("site", "required.html"), "--json"]);
  assert.equal(required.code, 1);
  assert.equal(required.stdout, "");
  assert.match(required.stderr, /missing\.css/);
});

test("fails when a missing same-origin conditional stylesheet definitely applies to a selected scheme", async () => {
  // `media="screen"` applies in every selected scheme.
  const screen = await run([rel("site", "screen.html"), "--json"]);
  assert.equal(screen.code, 1, screen.stderr);
  assert.equal(screen.stdout, "");
  assert.match(screen.stderr, /missing-screen\.css/);

  // A dark-only stylesheet fails whenever dark is selected...
  const conditional = rel("site", "conditional.html");
  for (const schemes of [[], ["--schemes", "dark"], ["--schemes", "light,dark"]]) {
    const result = await run([conditional, ...schemes, "--json"]);
    assert.equal(result.code, 1, `${schemes.join(" ")}: ${result.stderr}`);
    assert.match(result.stderr, /missing-dark\.css/);
  }

  // ...and is out of scope when only light is selected.
  const { report: light } = await runJson([conditional, "--design", DESIGN, "--schemes", "light"]);
  assertReportSchema(light);
  assert.equal(light.domains.colors.status, "complete");
  assert.equal(light.domains.typography.status, "complete");
  assert.deepEqual(
    light.capabilities.unavailableStylesheets.map((entry) => [entry.resolved, entry.schemes]),
    [[rel("site", "css", "missing-dark.css"), []]],
  );

  // The same rule holds for an HTTP error on a same-origin URL stylesheet.
  const pages = {
    "https://site.test/index.html": `<!doctype html><html lang="en"><head><title>Remote</title>
<link rel="stylesheet" media="(prefers-color-scheme: dark)" href="/css/dark.css"></head><body><p>x</p></body></html>`,
  };
  const fetchImpl = async (url) =>
    url in pages
      ? { status: 200, ok: true, headers: { get: () => null }, text: async () => pages[url] }
      : { status: 404, ok: false, headers: { get: () => null }, text: async () => "" };
  const remote = await run(["https://site.test/index.html", "--json"], { fetchImpl });
  assert.equal(remote.code, 1, remote.stderr);
  assert.match(remote.stderr, /dark\.css/);
  const remoteLight = await run(["https://site.test/index.html", "--schemes", "light", "--json"], { fetchImpl });
  assert.equal(remoteLight.code, 0, remoteLight.stderr);
});

test("keeps URLs byte-correct when the working directory is a filesystem root", async () => {
  const fsRoot = path.parse(repoRoot).root;
  const pages = {
    "https://site.test/index.html": `<!doctype html><html lang="en"><head><title>Remote</title>
<base href="https://site.test/app/">
<link rel="stylesheet" href="/css/site.css"><link rel="stylesheet" href="https://cdn.test/theme.css"></head>
<body><main><a href="https://site.test/about">About</a></main></body></html>`,
    "https://site.test/css/site.css": ":root { --color-fg: #111111; } body { color: var(--color-fg); }",
  };
  const fetchImpl = async (url) => {
    if (!(url in pages)) throw new Error(`unexpected fetch ${url}`);
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => pages[url] };
  };
  const { report, stdout } = await runJson(["https://site.test/index.html"], { fetchImpl, cwd: fsRoot });
  assertReportSchema(report);
  assert.equal(report.input.value, "https://site.test/index.html");
  assert.deepEqual(
    report.input.stylesheets.map((sheet) => sheet.identity),
    ["https://site.test/css/site.css"],
  );
  assert.deepEqual(
    report.capabilities.unavailableStylesheets.map((entry) => [entry.href, entry.resolved]),
    [["https://cdn.test/theme.css", "https://cdn.test/theme.css"]],
  );
  assert.ok(report.domains.colors.blockedBy.some((entry) => entry.message.includes("https://cdn.test/theme.css")));
  assert.ok(report.input.diagnostics.some((entry) => entry.message.includes("https://site.test/app/")));
  // Every URL survives intact: no "//" was rewritten anywhere in the report.
  assert.equal((stdout.match(/https:\/\//g) ?? []).length, (stdout.match(/https:/g) ?? []).length);

  // File targets under a root working directory keep usable, uncorrupted paths.
  const { report: file } = await runJson([path.join(repoRoot, PAGE)], { cwd: fsRoot });
  assertReportSchema(file);
  const fromRoot = (file) => path.relative(fsRoot, path.join(repoRoot, file)).split(path.sep).join("/");
  const expected = fromRoot(PAGE);
  assert.equal(file.input.value, expected);
  assert.ok(file.findings.length > 0);
  for (const finding of file.findings) {
    assert.ok([expected, fromRoot(rel("site", "css", "site.css"))].includes(finding.actual.source.file), finding.actual.source.file);
  }
});

test("describes discovery inventories and suggested configuration only in discovery mode", async () => {
  const { report } = await runJson([PAGE]);
  assertReportSchema(report);
  const { colors, typography } = report.inventories;
  assert.ok(colors.tokens.some((token) => token.name === "--color-action" && token.source.file === rel("site", "css", "site.css")));
  assert.ok(colors.literals.some((literal) => literal.authored === "#ff9900"));
  assert.deepEqual(colors.suggestedTokenPatterns, ["--color-*"]);
  assert.ok(typography.families.some((family) => family.key === "comic sans ms"));
  assert.deepEqual(typography.suggestedTokenPatterns, ["--font-*", "--text-*"]);
  assert.equal(typography.checks.mode, "discovery");

  const text = formatText(report);
  assert.match(text, /Inventories \(discovery\):/);
  assert.match(text, /Suggested configuration/);
  assert.ok(text.includes('"--color-*"') && text.includes('"--font-*"'));
  const section = text.slice(text.indexOf("Inventories (discovery):"), text.indexOf("\nFindings:"));
  assert.ok(section.split("\n").length <= 16, section);
  assert.ok(!section.includes("#ff9900"), "inventory text dumps literal detail");

  const { report: markupOnly } = await runJson([PAGE, "--checks", "markup"]);
  assertReportSchema(markupOnly);
  assert.deepEqual(markupOnly.inventories, { colors: null, typography: null });

  const { report: conformance } = await runJson([PAGE, "--design", DESIGN]);
  assertReportSchema(conformance);
  assert.equal(conformance.inventories, null);
  assert.doesNotMatch(formatText(conformance), /Inventories/);
});

test("opens every selected scheme for cross-origin URL styles and an application shell", async () => {
  const pages = {
    "https://site.test/index.html": `<!doctype html><html lang="en"><head><title>Remote</title>
<link rel="stylesheet" href="/css/site.css"><link rel="stylesheet" href="https://cdn.test/theme.css"></head>
<body><main><p style="color: #123456">Remote page</p></main></body></html>`,
    "https://site.test/css/site.css": ":root { --color-fg: #111111; } body { color: var(--color-fg); }",
  };
  const fetchImpl = async (url) => {
    if (!(url in pages)) throw new Error(`unexpected fetch ${url}`);
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => pages[url] };
  };
  const { report } = await runJson(["https://site.test/index.html", "--design", DESIGN], { fetchImpl });
  assertReportSchema(report);
  assert.deepEqual([report.input.kind, report.input.value], ["url", "https://site.test/index.html"]);
  assert.deepEqual(
    report.capabilities.unavailableStylesheets.map((entry) => [entry.resolved, entry.reason, entry.schemes]),
    [["https://cdn.test/theme.css", "cross-origin", ["light", "dark"]]],
  );
  assert.equal(report.domains.markup.status, "complete");
  for (const domain of ["colors", "typography"]) {
    assert.equal(report.domains[domain].status, "partial", domain);
    assert.deepEqual(
      report.domains[domain].blockedBy.map((entry) => [entry.code, entry.scheme]),
      [["stylesheet-unavailable", null]],
    );
  }

  const { report: shell } = await runJson(["tests/design-conform/fixtures/loader/shell/index.html"]);
  assertReportSchema(shell);
  assert.equal(shell.capabilities.applicationShell.probable, true);
  for (const domain of ["markup", "semantics"]) {
    assert.equal(shell.domains[domain].status, "partial", domain);
    assert.ok(shell.domains[domain].blockedBy.some((entry) => entry.code === "application-shell"), domain);
  }
});

test("surfaces stylesheets outside the analysis root as capability evidence", async () => {
  // Unsupplied: refused before reading, recorded as unavailable, and style domains are partial.
  const refused = (await runJson([rel("site", "outside.html")])).report;
  assertReportSchema(refused);
  assert.deepEqual(refused.capabilities.outsideRootStylesheets, []);
  assert.deepEqual(
    refused.capabilities.unavailableStylesheets.map((entry) => [entry.resolved, entry.reason]),
    [[rel("shared", "outside.css"), "outside-root"]],
  );
  assert.deepEqual(refused.input.stylesheets, []);
  assert.equal(refused.domains.colors.status, "not-configured");
  assert.ok(refused.domains.colors.blockedBy.some((entry) => entry.code === "stylesheet-unavailable"));
  assert.equal(refused.domains.markup.status, "complete");

  // Supplied: read as requested, and listed as provenance evidence.
  const { report } = await runJson([rel("site", "outside.html"), "--stylesheet", rel("shared", "outside.css")]);
  assertReportSchema(report);
  assert.deepEqual(
    report.capabilities.outsideRootStylesheets.map((entry) => [entry.identity, entry.kind, entry.supplied]),
    [[rel("shared", "outside.css"), "link", true]],
  );
  assert.equal(report.input.stylesheets[0].withinRoot, false);
  assert.match(formatText(report), /outside the analysis root/);
});

test("sorts findings deterministically across repeated runs", async () => {
  const args = [PAGE, "--design", DESIGN, "--identity-token", "color-brand"];
  const first = await run([...args, "--json"]);
  const second = await run([...args, "--json"]);
  assert.equal(first.stdout, second.stdout);
  assert.equal((await run(args)).stdout, (await run(args)).stdout);

  // Reordered option values normalize to the same report.
  const reordered = await run([PAGE, "--checks", "typography,colors,semantics,markup", "--schemes", "dark,light", "--design", DESIGN, "--identity-token", "color-brand", "--json"]);
  assert.equal(reordered.stdout, first.stdout);

  // Findings are grouped in canonical domain order.
  const { findings } = JSON.parse(first.stdout);
  const order = findings.map((finding) => DOMAINS.indexOf(finding.domain));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("returns zero when findings exist and nonzero for invalid arguments", () => {
  const exec = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: repoRoot, encoding: "utf8" });

  const ok = exec(PAGE, "--json");
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(JSON.parse(ok.stdout).findings.length > 0);
  assert.equal(exec(PAGE).status, 0);
  assert.equal(exec("--help").status, 0);

  for (const args of [
    [],
    [PAGE, PAGE],
    [PAGE, "--bogus"],
    [PAGE, "--checks", "markup,layout"],
    [PAGE, "--checks", ""],
    [PAGE, "--schemes", "sepia"],
    [PAGE, "--identity-token", "1-not-a-name"],
    [PAGE, "--design"],
    ["https://"],
    [PAGE, "--stylesheet", "http://"],
  ]) {
    const result = exec(...args);
    assert.equal(result.status, 2, `${args.join(" ")} -> ${result.status}: ${result.stderr}`);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /usage|invalid|unknown|expects|requires/i);
  }

  const unreadable = exec(rel("site", "does-not-exist.html"));
  assert.equal(unreadable.status, 1);
  const invalidContract = exec(PAGE, "--design", "tests/design-conform/fixtures/design/invalid/unknown-property.json");
  assert.equal(invalidContract.status, 1);
  assert.match(invalidContract.stderr, /design contract/i);
});

test("supports each --checks subset without hidden analyzer ordering", async () => {
  const base = [PAGE, "--design", DESIGN, "--identity-token", "color-brand"];
  const { report: full } = await runJson(base);
  for (const subset of subsets(DOMAINS)) {
    const { report } = await runJson([...base, "--checks", subset.join(",")]);
    assertReportSchema(report);
    assert.deepEqual(report.options.checks, subset);
    assert.deepEqual(Object.keys(report.domains), subset);
    for (const domain of DOMAINS) {
      const expected = subset.includes(domain) ? byDomain(full, domain) : [];
      assert.deepEqual(byDomain(report, domain), expected, `${subset.join(",")}: ${domain}`);
    }
  }

  // Running the analyzers in any order over a fresh context yields the same findings.
  const design = await loadDesignContract(path.join(repoRoot, DESIGN));
  const results = [];
  for (const order of [DOMAINS, [...DOMAINS].reverse(), ["colors", "markup", "typography", "semantics"]]) {
    const target = await loadTarget(path.join(repoRoot, PAGE), { fetchImpl: neverFetch });
    const htmlValidation = await validateHtmlSource({ source: target.html, file: target.input.identity });
    const context = createAnalysisContext({
      design,
      target,
      htmlValidation,
      checks: order,
      schemes: ["light", "dark"],
      identityToken: "color-brand",
      cwd: repoRoot,
    });
    assert.ok(Object.isFrozen(context) && Object.isFrozen(context.target) && Object.isFrozen(context.target.stylesheets[0]));
    assert.deepEqual(context.checks, DOMAINS);
    const byAnalyzer = {};
    for (const domain of order) byAnalyzer[domain] = ANALYZERS[domain](context);
    results.push(formatJson(collectReport(context, DOMAINS.flatMap((domain) => byAnalyzer[domain]))));
    assert.deepEqual(analyzeContext(context), DOMAINS.flatMap((domain) => byAnalyzer[domain]));
  }
  assert.equal(results[1], results[0]);
  assert.equal(results[2], results[0]);
});

test("records the identity token only from --identity-token", async () => {
  const { report } = await runJson([PAGE, "--design", DESIGN]);
  assert.equal(report.options.identityToken, null);
  assert.ok(!rules(report.findings).includes("colors/identity-background"));
});

test("keeps every component suggestion in JSON and caps the text listing", async () => {
  const { report } = await runJson([rel("site", "many-components.html"), "--discover-components"]);
  assertReportSchema(report);
  assert.equal(report.options.discoverComponents, true);
  assert.equal(report.components.suggestions.length, 60);
  const text = formatText(report);
  const listed = report.components.suggestions.filter((suggestion) => text.includes(`${suggestion.selector} `));
  assert.equal(listed.length, 50);
  assert.deepEqual(
    listed.map((suggestion) => suggestion.selector),
    report.components.suggestions.slice(0, 50).map((suggestion) => suggestion.selector),
  );
  assert.match(text, /10 more suggestions omitted/);

  const { report: plain } = await runJson([rel("site", "many-components.html")]);
  assert.equal(plain.components, null);
});
