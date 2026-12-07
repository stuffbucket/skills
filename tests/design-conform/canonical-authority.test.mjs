// Incomplete canonical authority: when some canonical token of a domain cannot
// be resolved in a scheme, literals there that match no resolved canonical
// token are unresolved (never off-design or off-scale), and the domain status
// is partial — or blocked when no canonical token resolves at all.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { runConform } from "../../plugins/stuffbucket/catalog/design-conform/scripts/conform.mjs";

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

function sink() {
  const chunks = [];
  return { write: (chunk) => chunks.push(String(chunk)), text: () => chunks.join("") };
}

/** Write `files` into a scratch directory, run the CLI there with --json, and return the report. */
async function runIn(t, files, args) {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "design-conform-authority-")));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(scratch, name)), { recursive: true });
    writeFileSync(path.join(scratch, name), text);
  }
  const stdout = sink();
  const stderr = sink();
  const code = await runConform([...args, "--json"], { cwd: scratch, fetchImpl: neverFetch, stdout, stderr });
  assert.equal(code, 0, stderr.text());
  return JSON.parse(stdout.text());
}

const contract = (domain, path, patterns, extra = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    name: "Authority Fixture",
    themes: ["light", "dark"],
    sources: [{ id: "core", role: "canonical", type: "css", path, domains: [domain] }],
    tokenPatterns: patterns,
    ...extra,
  });

const page = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="site.css"></head><body><p>x</p></body></html>\n';
const COLOR_ARGS = ["site/index.html", "--design", "design/.design-conform.json", "--checks", "colors"];
const TYPE_ARGS = ["site/index.html", "--design", "design/.design-conform.json", "--checks", "typography"];
const of = (report, rule) => report.findings.filter((finding) => finding.rule === rule);
const codes = (state) => state.blockedBy.map((entry) => entry.code);

test("canonical [data-theme] color tokens without themeSelectors block colors and keep literals unresolved", async (t) => {
  const report = await runIn(
    t,
    {
      "design/.design-conform.json": contract("color", "tokens.css", { color: ["--color-*"] }),
      // Without themeSelectors, [data-theme] may match the root in either scheme, so no token resolves.
      "design/tokens.css": ':root {\n  --color-fg: #111111;\n  --color-action: #0b5fff;\n}\n[data-theme="dark"] {\n  --color-fg: #f5f5f5;\n  --color-action: #4d8bff;\n}\n',
      "site/index.html": page,
      "site/site.css": ".button {\n  color: #0b5fff;\n}\n.promo {\n  color: #ff9900;\n}\n",
    },
    COLOR_ARGS,
  );
  assert.equal(report.domains.colors.status, "blocked", JSON.stringify(report.domains.colors));
  assert.ok(codes(report.domains.colors).includes("canonical-unresolved"), JSON.stringify(report.domains.colors));
  assert.deepEqual(of(report, "colors/off-design"), []);
  assert.deepEqual(of(report, "colors/token-bypass"), []);
  // The canonical action literal is not verified either way.
  const action = of(report, "colors/unresolved-value").filter((finding) => finding.selector === ".button");
  assert.equal(action.length, 1, JSON.stringify(report.findings.map((finding) => [finding.rule, finding.selector, finding.scheme])));
  assert.equal(action[0].evidence, "unresolved");
  assert.equal(action[0].actual.value, "#0b5fff");
  assert.equal(of(report, "colors/unresolved-value").filter((finding) => finding.selector === ".promo").length, 1);
});

test("mixed resolved and unresolved canonical colors keep exact matches and withhold off-design verdicts", async (t) => {
  const report = await runIn(
    t,
    {
      "design/.design-conform.json": contract("color", "tokens.css", { color: ["--color-*"] }),
      "design/tokens.css": ":root {\n  --color-fg: #111111;\n  --color-action: #0b5fff;\n}\n.theme-ocean {\n  --color-ocean: #0077be;\n}\n",
      "site/index.html": page,
      "site/site.css":
        ":root {\n  --color-ocean: #0077be;\n}\n.a {\n  color: #111111;\n}\n.b {\n  color: #0077be;\n}\n.c {\n  color: #ff9900;\n}\n",
    },
    COLOR_ARGS,
  );
  assert.equal(report.domains.colors.status, "partial", JSON.stringify(report.domains.colors));
  const open = report.domains.colors.blockedBy.filter((entry) => entry.code === "canonical-unresolved");
  assert.equal(open.length, 1, JSON.stringify(report.domains.colors));
  assert.equal(open[0].scheme, null, "the same canonical gap in every selected scheme is reported once");
  assert.match(open[0].message, /--color-ocean/);

  assert.deepEqual(of(report, "colors/off-design"), []);
  assert.deepEqual(
    of(report, "colors/token-bypass").map((finding) => [finding.selector, finding.token]),
    [[".a", "--color-fg"]],
    "a literal equal to a resolved canonical token is still a bypass",
  );
  const unresolvedSelectors = of(report, "colors/unresolved-value").map((finding) => finding.selector);
  assert.ok(unresolvedSelectors.includes(".b"), JSON.stringify(unresolvedSelectors));
  assert.ok(unresolvedSelectors.includes(".c"), JSON.stringify(unresolvedSelectors));
  // A canonical name declared only under an element scope is still canonical, not undeclared.
  assert.deepEqual(of(report, "colors/undeclared-token"), []);
});

test("complete canonical color authority keeps off-design verdicts and complete status", async (t) => {
  const report = await runIn(
    t,
    {
      "design/.design-conform.json": contract("color", "tokens.css", { color: ["--color-*"] }),
      "design/tokens.css": ":root {\n  --color-fg: #111111;\n}\n",
      "site/index.html": page,
      "site/site.css": ".c {\n  color: #ff9900;\n}\n",
    },
    COLOR_ARGS,
  );
  assert.equal(report.domains.colors.status, "complete");
  assert.deepEqual(of(report, "colors/off-design").map((finding) => finding.selector), [".c"]);
});

test("an empty canonical palette blocks colors instead of calling every literal off-design", async (t) => {
  const report = await runIn(
    t,
    {
      "design/.design-conform.json": contract("color", "tokens.css", { color: ["--color-*"] }),
      // The tokens do not match the configured pattern, so the canonical palette is empty.
      "design/tokens.css": ":root {\n  --brand-fg: #111111;\n}\n",
      "site/index.html": page,
      "site/site.css": ".c {\n  color: #ff9900;\n}\n",
    },
    COLOR_ARGS,
  );
  assert.equal(report.domains.colors.status, "blocked", JSON.stringify(report.domains.colors));
  assert.ok(codes(report.domains.colors).includes("canonical-unresolved"));
  assert.deepEqual(of(report, "colors/off-design"), []);
  assert.deepEqual(of(report, "colors/unresolved-value").map((finding) => [finding.selector, finding.scheme]), [[".c", null]]);
});

test("partial canonical typography scale withholds off-scale verdicts", async (t) => {
  const report = await runIn(
    t,
    {
      "design/.design-conform.json": contract("typography", "type.css", { color: ["--color-*"], typography: ["--text-*"] }),
      "design/type.css": ":root {\n  --text-sm: 0.875rem;\n  --text-base: 1rem;\n}\n.compact {\n  --text-xs: 0.75rem;\n}\n",
      "site/index.html": page,
      "site/site.css": ".a {\n  font-size: 1rem;\n}\n.b {\n  font-size: 0.75rem;\n}\n.c {\n  font-size: 3rem;\n}\n",
    },
    TYPE_ARGS,
  );
  assert.equal(report.domains.typography.status, "partial", JSON.stringify(report.domains.typography));
  assert.ok(codes(report.domains.typography).includes("canonical-unresolved"));
  assert.deepEqual(of(report, "typography/off-scale"), []);
  assert.deepEqual(of(report, "typography/token-bypass").map((finding) => [finding.selector, finding.token]), [[".a", "--text-base"]]);
  const unresolvedSelectors = of(report, "typography/unresolved-value").map((finding) => finding.selector);
  assert.ok(unresolvedSelectors.includes(".b") && unresolvedSelectors.includes(".c"), JSON.stringify(unresolvedSelectors));
});

test("typography with no resolvable canonical token and no approved stacks is blocked", async (t) => {
  const report = await runIn(
    t,
    {
      "design/.design-conform.json": contract("typography", "type.css", { color: ["--color-*"], typography: ["--text-*"] }),
      "design/type.css": ':root {\n  --text-base: 1rem;\n}\n[data-theme="dark"] {\n  --text-base: 1.0625rem;\n}\n',
      "site/index.html": page,
      "site/site.css": ".c {\n  font-size: 3rem;\n}\n",
    },
    TYPE_ARGS,
  );
  assert.equal(report.domains.typography.status, "blocked", JSON.stringify(report.domains.typography));
  assert.ok(codes(report.domains.typography).includes("canonical-unresolved"));
  assert.deepEqual(of(report, "typography/off-scale"), []);
});
