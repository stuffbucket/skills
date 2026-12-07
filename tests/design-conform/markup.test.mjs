import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { loadTarget } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/document-loader.mjs";
import { nodeId, queryAll } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/dom-utils.mjs";
import { validateHtmlSource } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/html-validation.mjs";
import {
  MARKUP_RULES,
  analyzeMarkup,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/markup.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, "fixtures", "markup", name);

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

async function analyze(name) {
  const target = await loadTarget(fixture(name), { fetchImpl: neverFetch });
  const htmlValidation = await validateHtmlSource({ source: target.html, file: target.input.identity });
  const findings = analyzeMarkup({ target, htmlValidation });
  return { target, htmlValidation, findings };
}

const byRule = (findings, rule) => findings.filter((finding) => finding.rule === rule);

test("reports invalid div-inside-span content with source location", async () => {
  const { target, findings } = await analyze("div-in-span.html");
  const content = byRule(findings, "html/element-permitted-content");
  assert.equal(content.length, 1);
  const [finding] = content;

  assert.equal(finding.domain, "markup");
  assert.equal(finding.severity, "error");
  assert.equal(finding.evidence, "source");
  assert.match(finding.message, /<div> element is not permitted as content under <span>/);
  assert.equal(finding.selector, "html > body > span > div");
  assert.deepEqual(finding.actual.source, { file: target.input.identity, line: 8, column: 8 });
  assert.equal(finding.actual.value, "div");

  const [div] = queryAll(target.document, "span > div");
  assert.equal(finding.nodeId, nodeId(div));
});

test("reports duplicate IDs and broken local ID references", async () => {
  const { target, findings } = await analyze("references.html");
  const file = target.input.identity;

  const dups = byRule(findings, "html/no-dup-id");
  assert.equal(dups.length, 1);
  assert.equal(dups[0].severity, "error");
  assert.equal(dups[0].actual.source.line, 10);
  assert.match(dups[0].message, /dup/);

  const refs = findings.filter((finding) => /^html\/broken-/.test(finding.rule));
  assert.deepEqual(
    refs.map((finding) => [finding.rule, finding.severity, finding.actual.value, finding.actual.source.line]),
    [
      ["html/broken-label-for", "error", "missing-input", 11],
      ["html/broken-aria-labelledby", "error", "gone", 12],
      ["html/broken-aria-describedby", "error", "nodesc", 12],
      ["html/broken-aria-controls", "warning", "nopanel", 12],
      ["html/broken-fragment-href", "warning", "#nowhere", 15],
      ["html/broken-fragment-href", "warning", "#inert-only", 23],
    ],
  );
  for (const finding of refs) {
    assert.equal(finding.evidence, "source");
    assert.equal(finding.actual.source.file, file);
    assert.ok(finding.nodeId?.startsWith("n"), "reference findings carry the referencing node id");
    assert.ok(finding.selector, "reference findings carry a selector");
    assert.equal(finding.suggestedSkill, "design-harden");
  }

  // The aria-labelledby finding points at the attribute, and only the missing token is reported.
  const labelledby = byRule(findings, "html/broken-aria-labelledby")[0];
  assert.equal(labelledby.actual.source.column, 33);
  assert.equal(labelledby.selector, "html > body > input");

  // `#`, `#top`, percent-encoded ids, and legacy <a name> targets resolve. Template content is inert.
  const hrefValues = byRule(findings, "html/broken-fragment-href").map((finding) => finding.actual.value);
  assert.ok(!hrefValues.includes("#"));
  assert.ok(!hrefValues.includes("#top"));
  assert.ok(!hrefValues.includes("#legacy"));
  assert.ok(!hrefValues.includes("#caf%C3%A9"));
  assert.ok(!hrefValues.includes("#present"));
});

test("does not invent targets for fragment links when a base URL redirects them", async () => {
  const { findings } = await analyze("base-fragment.html");
  assert.equal(byRule(findings, "html/broken-fragment-href").length, 0);
  const unresolved = byRule(findings, "html/fragment-references-unresolved");
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].evidence, "unresolved");
  assert.equal(unresolved[0].severity, "notice");
  // Non-URL references still resolve against this document.
  assert.equal(byRule(findings, "html/broken-label-for").length, 1);
});

test("reports browser-repaired misnesting and invalid structure", async () => {
  const { findings } = await analyze("repaired-structure.html");
  // No derivative </body> or </html> close-order findings follow the root misnesting.
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.severity, finding.actual.source.line, finding.message]),
    [
      ["html/element-permitted-content", "error", 8, "<div> element is not permitted as content under <ul>"],
      ["html/close-order", "error", 9, "Unclosed element '<span>'"],
      ["html/close-order", "error", 9, "End tag '</div>' seen but there were open elements"],
    ],
  );
  assert.equal(findings[0].selector, "html > body > ul > div");
  assert.equal(findings[1].selector, "html > body > div > span");
  assert.equal(findings[0].actual.source.column, 6);
  assert.ok(findings[1].nodeId?.startsWith("n"));
  assert.equal(byRule(findings, "html/no-implicit-close").length, 0);
});

test("keeps independent roots and drops only their derivative end-of-document noise", async () => {
  const { findings } = await analyze("two-roots.html");
  assert.deepEqual(
    findings.map((finding) => [finding.actual.source.line, finding.message]),
    [
      [8, "Unclosed element '<span>'"],
      [8, "End tag '</div>' seen but there were open elements"],
      [9, "Unclosed element '<section>'"],
    ],
  );

  const nested = await analyze("misnest-nested.html");
  const messages = nested.findings.map((finding) => finding.message);
  assert.ok(messages.includes("Unclosed element '<span>'"));
  assert.ok(messages.includes("End tag '</div>' seen but there were open elements"));
  assert.ok(!messages.some((message) => /<\/(body|html)>/.test(message)));
});

test("does not report valid table optional end tags", async () => {
  const { htmlValidation, findings } = await analyze("table-optional-end-tags.html");
  assert.deepEqual(findings, []);
  // The validator model produces a false cascade for these conforming tables; it stays in the normalized report.
  assert.ok(htmlValidation.messages.some((message) => message.ruleId === "close-order"));
  assert.ok(htmlValidation.messages.some((message) => message.ruleId === "element-permitted-content"));
});

test("still reports genuinely invalid table structure", async () => {
  const content = await analyze("table-invalid-content.html");
  assert.deepEqual(
    content.findings.map((finding) => [finding.rule, finding.actual.source.line, finding.message]),
    [["html/element-permitted-content", 8, "<div> element is not permitted as content under <tr>"]],
  );

  const explicit = await analyze("table-invalid-explicit.html");
  assert.deepEqual(
    explicit.findings.map((finding) => [finding.rule, finding.actual.source.line, finding.message]),
    [["html/element-permitted-content", 8, "<div> element is not permitted as content under <table>"]],
  );
});

test("does not report valid table optional end tags nested under main, section, and div", async () => {
  const { htmlValidation, findings } = await analyze("table-optional-nested.html");
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.actual.source.line, finding.message]),
    [],
  );
  // The validator's derivative end-tag messages reach these ancestors; they are artifacts.
  const ancestors = htmlValidation.messages
    .filter((message) => message.ruleId === "close-order")
    .map((message) => /^End tag '<\/([^>]+)>'/.exec(message.message)?.[1])
    .filter(Boolean);
  for (const name of ["main", "section", "div"]) assert.ok(ancestors.includes(name), `validator flags </${name}>: ${ancestors}`);
});

test("keeps an independent misnesting beside nested table optional end tags", async () => {
  const { findings } = await analyze("table-optional-nested-misnest.html");
  // The genuine root cause and its own end tag are kept; ancestor end tags that still have a
  // genuinely open element beneath them are kept too, as without tables. No table artifact remains.
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.actual.source.line, finding.message]),
    [
      ["html/close-order", 11, "Unclosed element '<span>'"],
      ["html/close-order", 11, "End tag '</div>' seen but there were open elements"],
      ["html/close-order", 12, "End tag '</section>' seen but there were open elements"],
      ["html/close-order", 13, "End tag '</main>' seen but there were open elements"],
    ],
  );
});

test("reports an independent error that follows table optional end tags", async () => {
  const { findings } = await analyze("table-optional-then-error.html");
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.actual.source.line, finding.message]),
    [["html/element-permitted-content", 9, "<div> element is not permitted as content under <span>"]],
  );
});

test("does not report valid optional end tags", async () => {
  const { htmlValidation, findings } = await analyze("optional-end-tags.html");
  assert.deepEqual(findings, []);
  // The validator still flags these conforming constructs; markup deliberately does not map the rule.
  const implicit = htmlValidation.messages.filter((message) => message.ruleId === "no-implicit-close");
  assert.ok(implicit.length >= 8, "validator normalizes no-implicit-close for p, li, dt, dd, td and tr");
  assert.ok(!MARKUP_RULES.has("no-implicit-close"));
  assert.ok(!findings.some((finding) => finding.rule === "html/no-implicit-close"));
});

test("does not report valid generic div and span usage", async () => {
  const { htmlValidation, findings } = await analyze("valid-generic.html");
  assert.deepEqual(findings, []);
  assert.deepEqual(
    htmlValidation.messages.filter((message) => MARKUP_RULES.has(message.ruleId)),
    [],
  );
});

test("maps validator severity and selector deterministically", async () => {
  const first = await analyze("div-in-span.html");
  const second = await analyze("div-in-span.html");
  assert.deepEqual(first.findings, second.findings);

  const raw = first.htmlValidation;
  assert.equal(raw.validator.name, "html-validate");
  assert.match(raw.validator.version, /^\d+\.\d+\.\d+/);
  const message = raw.messages.find((entry) => entry.ruleId === "element-permitted-content");
  assert.deepEqual(
    { severity: message.severity, line: message.line, column: message.column, selector: message.selector },
    { severity: "error", line: 8, column: 8, selector: "html > body > span > div" },
  );

  // The validator reports every recommended rule as an error; the analyzer maps severity per rule.
  const recoverable = await analyze("recoverable.html");
  for (const ruleId of ["unrecognized-char-ref", "no-dup-class"]) {
    const rawMessage = recoverable.htmlValidation.messages.find((entry) => entry.ruleId === ruleId);
    assert.equal(rawMessage.severity, "error");
    assert.equal(byRule(recoverable.findings, `html/${ruleId}`)[0].severity, "warning");
  }

  // Findings are ordered by source position, then rule id.
  const { findings } = await analyze("references.html");
  const keys = findings.map((finding) => [finding.actual.source.line, finding.actual.source.column, finding.rule]);
  assert.deepEqual(keys, [...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2])));
});

test("leaves semantic, accessibility, and stylistic validator rules to other analyzers", async () => {
  const { htmlValidation, findings } = await analyze("semantic-only.html");
  const ruleIds = new Set(htmlValidation.messages.map((message) => message.ruleId));
  for (const ruleId of ["wcag/h37", "text-content", "element-case", "attr-quotes", "empty-heading", "no-inline-style"]) {
    assert.ok(ruleIds.has(ruleId), `validator still normalizes ${ruleId}`);
    assert.ok(!MARKUP_RULES.has(ruleId), `${ruleId} is not a markup rule`);
  }
  assert.deepEqual(
    findings.map((finding) => finding.rule),
    [],
  );
});

test("does not let in-document validator directives suppress findings", async () => {
  const { findings } = await analyze("directives.html");
  assert.equal(byRule(findings, "html/element-permitted-content").length, 1);
  assert.equal(byRule(findings, "html/element-permitted-content")[0].actual.source.line, 9);
});

test("validates in memory without searching the filesystem for configuration", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "markup-config-"));
  try {
    await writeFile(path.join(dir, ".htmlvalidate.json"), JSON.stringify({ rules: { "no-dup-id": "off" } }));
    const source = '<!DOCTYPE html>\n<html lang="en"><head><title>t</title></head><body><i id="a"></i><i id="a"></i></body></html>\n';
    const validation = await validateHtmlSource({ source, file: path.join(dir, "page.html") });
    assert.ok(validation.messages.some((message) => message.ruleId === "no-dup-id"));
    assert.equal(validation.file, path.join(dir, "page.html"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("keeps line numbers for CRLF sources", async () => {
  const source = '<!DOCTYPE html>\r\n<html lang="en">\r\n<head><title>t</title></head>\r\n<body>\r\n<span><div>x</div></span>\r\n</body>\r\n</html>\r\n';
  const validation = await validateHtmlSource({ source, file: "crlf.html" });
  const message = validation.messages.find((entry) => entry.ruleId === "element-permitted-content");
  assert.equal(message.line, 5);
  assert.equal(message.column, 8);
  assert.equal(source.slice(message.offset, message.offset + message.size), "div");
});
