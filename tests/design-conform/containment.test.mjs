// Outside-root containment: a local stylesheet outside the target's root is
// never read unless the caller supplies it explicitly with --stylesheet.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { loadTarget } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/document-loader.mjs";
import { runConform } from "../../plugins/stuffbucket/catalog/design-conform/scripts/conform.mjs";

const CANARY = "dc-canary-0f9e8d7c";
// A dotenv line is not CSS; a parser error that quotes its first word would echo the secret.
const SECRET = `API_TOKEN=${CANARY}\n`;

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

function sink() {
  const chunks = [];
  return { write: (chunk) => chunks.push(String(chunk)), text: () => chunks.join("") };
}

async function run(args, cwd) {
  const stdout = sink();
  const stderr = sink();
  const code = await runConform(args, { cwd, fetchImpl: neverFetch, stdout, stderr });
  return { code, stdout: stdout.text(), stderr: stderr.text() };
}

/** A site whose page links and imports a `.env`-like file one directory above its root. */
function secretSite(t) {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "design-conform-contain-")));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  mkdirSync(path.join(scratch, "site"));
  writeFileSync(path.join(scratch, ".env"), SECRET);
  writeFileSync(path.join(scratch, "site", "ok.css"), '@import "../.env";\n.ok {\n  color: #111111;\n}\n');
  writeFileSync(
    path.join(scratch, "site", "index.html"),
    '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>t</title>\n<link rel="stylesheet" href="../.env">\n<link rel="stylesheet" href="ok.css">\n</head><body><p>x</p></body></html>\n',
  );
  return scratch;
}

test("never reads an unsupplied local stylesheet outside the target root", async (t) => {
  const scratch = secretSite(t);
  // Unreadable bytes prove that refusal happens before any read is attempted
  // (removing the scratch directory needs only directory permissions).
  chmodSync(path.join(scratch, ".env"), 0o000);
  const snapshot = await loadTarget(path.join(scratch, "site", "index.html"), { fetchImpl: neverFetch });
  assert.deepEqual(
    snapshot.stylesheets.map((sheet) => path.basename(sheet.identity)),
    ["ok.css"],
    "only the in-root stylesheet is loaded",
  );
  assert.deepEqual(
    snapshot.capabilities.unavailableStylesheets.map((entry) => [entry.href, entry.reason, entry.resolved]),
    [
      ["../.env", "outside-root", path.join(scratch, ".env")],
      ["../.env", "outside-root", path.join(scratch, ".env")],
    ],
  );
});

test("reports outside-root stylesheets as partial evidence without leaking their contents", async (t) => {
  const scratch = secretSite(t);
  const json = await run(["site/index.html", "--json"], scratch);
  assert.equal(json.code, 0, json.stderr);
  const text = await run(["site/index.html"], scratch);
  assert.equal(text.code, 0, text.stderr);
  for (const output of [json.stdout, json.stderr, text.stdout, text.stderr]) {
    assert.ok(!output.includes(CANARY), "secret content must never reach the report");
  }

  const report = JSON.parse(json.stdout);
  assert.deepEqual(
    report.capabilities.unavailableStylesheets.map((entry) => [entry.href, entry.resolved, entry.reason]),
    [
      ["../.env", ".env", "outside-root"],
      ["../.env", ".env", "outside-root"],
    ],
  );
  assert.deepEqual(report.capabilities.outsideRootStylesheets, []);
  assert.deepEqual(report.input.stylesheets.map((sheet) => sheet.identity), ["site/ok.css"]);
  for (const domain of ["colors", "typography"]) {
    assert.equal(report.domains[domain].status === "complete", false, domain);
    assert.ok(report.domains[domain].blockedBy.some((entry) => entry.code === "stylesheet-unavailable"), domain);
  }
  assert.match(text.stdout, /\.env \(outside-root/);
});

test("reads an outside-root local stylesheet only when supplied, without echoing non-CSS content", async (t) => {
  const scratch = secretSite(t);
  const supplied = path.join(scratch, ".env");
  const snapshot = await loadTarget(path.join(scratch, "site", "index.html"), {
    extraStylesheets: [supplied],
    fetchImpl: neverFetch,
  });
  const outsideOccurrences = snapshot.stylesheets.filter((sheet) => sheet.identity === supplied);
  assert.equal(outsideOccurrences.length, 2, "link and import occurrences remain distinct in cascade order");
  assert.equal(new Set(outsideOccurrences.map((sheet) => sheet.id)).size, 2);

  const json = await run(["site/index.html", "--stylesheet", ".env", "--json"], scratch);
  assert.equal(json.code, 0, json.stderr);
  const text = await run(["site/index.html", "--stylesheet", ".env"], scratch);
  assert.equal(text.code, 0, text.stderr);
  for (const output of [json.stdout, json.stderr, text.stdout, text.stderr]) {
    assert.ok(!output.includes(CANARY), "parse messages for a supplied non-CSS file must not echo its content");
  }
  const report = JSON.parse(json.stdout);
  assert.deepEqual(report.capabilities.suppliedStylesheets, [".env"]);
  assert.deepEqual(
    report.capabilities.outsideRootStylesheets.map((entry) => [entry.identity, entry.supplied]),
    [[".env", true]],
    "the supplied file was read, as requested",
  );
  assert.deepEqual(report.capabilities.unavailableStylesheets, []);
});
