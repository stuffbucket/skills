#!/usr/bin/env node
"use strict";

// Golden conformance runner for the Stuffbucket MCP server.
//
// Replays tests/golden/cases.jsonl against any server command and compares
// the replies with tests/golden/expected.jsonl, the regression spec. It was
// first recorded from the retired JavaScript server; six near-tied orderings
// (adjacent swaps that Node itself ranks differently on macOS and Linux) were
// then re-recorded from the Go server, whose scoring is platform-independent.
// Re-record deliberately with `node tests/golden/freeze.js --expected`.
//
//   mise exec -- node tests/test-router-golden.js
//
// STUFFBUCKET_MCP_CMD is a JSON array; the per-run fixture root is appended
// as the final argument and the command runs from the repository root.
// Default: plugins/stuffbucket/runtime/stuffbucket-mcp. Optional: GOLDEN_FILTER (regex on case ids),
// GOLDEN_MAX_DIFFS (default 10), GOLDEN_TIMEOUT_MS per env group (default 120000).
//
// Comparison rules
//   tools/call    content array deep-equal (key order ignored; keys whose
//                 value is null and empty `_meta`/`annotations` objects are
//                 dropped) and isError compared as a boolean (absent = false).
//                 Other result keys (structuredContent, _meta) are ignored.
//                 The single normalization: in script-execution results
//                 (execute: true) every occurrence of the per-run fixture
//                 root path is replaced with <ROOT> before comparison,
//                 because each run uses a fresh temp copy. Everything else in
//                 the execution JSON (field order, indentation, exitCode,
//                 signal, stdout/stderr bytes, timedOut) is compared exactly.
//   tools/list    tools matched by name (order ignored); name, description and
//                 inputSchema deep-equal; extra tool keys (annotations,
//                 outputSchema, title, ...) ignored.
//   initialize    only result.instructions and result.serverInfo.version.
//   other methods expected result deep-equal, or expected error.code equal.
//   $startup      no request is sent; the server must exit non-zero on its own
//                 and its stderr must contain the recorded stderr line.

const path = require("path");
const h = require("./golden/harness");

const MAX_DIFFS = Number(process.env.GOLDEN_MAX_DIFFS || 10);
const TIMEOUT_MS = Number(process.env.GOLDEN_TIMEOUT_MS || 120000);
const FILTER = process.env.GOLDEN_FILTER ? new RegExp(process.env.GOLDEN_FILTER) : null;
const IGNORABLE_EMPTY = new Set(["_meta", "annotations"]);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v === null || v === undefined) continue;
      if (IGNORABLE_EMPTY.has(key) && typeof v === "object" && Object.keys(v).length === 0) continue;
      out[key] = canonical(v);
    }
    return out;
  }
  return value;
}

// Strict structural equality; returns the first differing path or null.
function firstDifference(expected, actual, where = "$") {
  if (Object.is(expected, actual)) return null;
  if (typeof expected !== typeof actual || expected === null || actual === null) {
    return { where, expected, actual };
  }
  if (Array.isArray(expected) !== Array.isArray(actual)) return { where, expected, actual };
  if (typeof expected !== "object") return { where, expected, actual };
  if (Array.isArray(expected)) {
    const n = Math.max(expected.length, actual.length);
    for (let i = 0; i < n; i++) {
      if (i >= expected.length || i >= actual.length) {
        return { where: `${where}.length`, expected: expected.length, actual: actual.length };
      }
      const d = firstDifference(expected[i], actual[i], `${where}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const key of [...keys].sort()) {
    if (!(key in expected)) return { where: `${where}.${key}`, expected: "(absent)", actual: actual[key] };
    if (!(key in actual)) return { where: `${where}.${key}`, expected: expected[key], actual: "(absent)" };
    const d = firstDifference(expected[key], actual[key], `${where}.${key}`);
    if (d) return d;
  }
  return null;
}

function excerpt(value, width = 160) {
  const text = typeof value === "string" ? JSON.stringify(value) : JSON.stringify(value);
  if (text === undefined) return String(value);
  return text.length > width ? `${text.slice(0, width)}…(${text.length} chars)` : text;
}

function textDiff(expected, actual) {
  let i = 0;
  while (i < expected.length && i < actual.length && expected[i] === actual[i]) i++;
  const from = Math.max(0, i - 40);
  return [
    `first difference at char ${i} (expected ${expected.length} chars, actual ${actual.length})`,
    `  expected: ${excerpt(expected.slice(from, i + 80), 200)}`,
    `  actual:   ${excerpt(actual.slice(from, i + 80), 200)}`,
  ].join("\n");
}

function listDiff(expectedIds, actualText) {
  let actual;
  try {
    actual = JSON.parse(actualText);
  } catch {
    return null;
  }
  if (!Array.isArray(actual)) return null;
  const actualIds = actual.map((s) => (s && s.id) || "?");
  let i = 0;
  while (i < expectedIds.length && i < actualIds.length && expectedIds[i] === actualIds[i]) i++;
  if (i === expectedIds.length && i === actualIds.length) return null; // ranking equal; fields differ
  const window = (ids) => ids.slice(Math.max(0, i - 2), i + 5).join(", ") || "(end)";
  return [
    `ranking differs at position ${i} (expected ${expectedIds.length} results, actual ${actualIds.length})`,
    `  expected: …${window(expectedIds)}`,
    `  actual:   …${window(actualIds)}`,
  ].join("\n");
}

function describeDifference(d) {
  return `at ${d.where}\n  expected: ${excerpt(d.expected)}\n  actual:   ${excerpt(d.actual)}`;
}

function isExecuteCase(c) {
  const args = c.params && c.params.arguments;
  return c.method === "tools/call" && c.params.name === "get_skill" && args && args.execute === true;
}

function compareToolCall(c, expected, message, ctx) {
  if (!message.result) return `expected a result, got ${excerpt(message.error || message)}`;
  const result = message.result;
  const expectedContent = (expected.result.content || []).map((item) =>
    item.$listSkills ? { type: item.type, text: ctx.codec.expand(item.$listSkills) } : item,
  );
  let actualContent = result.content;
  if (!Array.isArray(actualContent)) return `result.content is not an array: ${excerpt(actualContent)}`;
  if (isExecuteCase(c)) {
    actualContent = actualContent.map((item) =>
      item && item.type === "text" && typeof item.text === "string"
        ? { ...item, text: h.replaceAll(item.text, ctx.root, h.ROOT_TOKEN) }
        : item,
    );
  }
  const problems = [];
  const expectedError = expected.result.isError === true;
  const actualError = result.isError === true;
  if (expectedError !== actualError) problems.push(`isError: expected ${expectedError}, actual ${actualError}`);

  const e = canonical(expectedContent);
  const a = canonical(actualContent);
  const d = firstDifference(e, a, "content");
  if (d) {
    const listItem = (expected.result.content || []).find((item) => item.$listSkills);
    const sameShape = e.length === a.length && e.length === 1 && typeof a[0].text === "string";
    if (listItem && sameShape) {
      problems.push(listDiff(listItem.$listSkills, a[0].text) || textDiff(e[0].text, a[0].text));
    } else if (sameShape && typeof e[0].text === "string" && d.where === "content[0].text") {
      problems.push(textDiff(e[0].text, a[0].text));
    } else {
      problems.push(describeDifference(d));
    }
  }
  return problems.length ? problems.join("\n") : null;
}

function compareToolsList(expected, message) {
  if (!message.result || !Array.isArray(message.result.tools)) {
    return `expected result.tools, got ${excerpt(message.error || message.result)}`;
  }
  const actualByName = new Map(message.result.tools.map((t) => [t.name, t]));
  const problems = [];
  const expectedNames = expected.result.tools.map((t) => t.name).sort();
  const actualNames = [...actualByName.keys()].sort();
  if (JSON.stringify(expectedNames) !== JSON.stringify(actualNames)) {
    problems.push(`tool names: expected ${expectedNames.join(",")}, actual ${actualNames.join(",")}`);
  }
  for (const tool of expected.result.tools) {
    const actual = actualByName.get(tool.name);
    if (!actual) continue;
    const pick = (t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema });
    const d = firstDifference(pick(tool), pick(actual), tool.name);
    if (d) problems.push(describeDifference(d));
  }
  return problems.length ? problems.join("\n") : null;
}

function compareInitialize(expected, message) {
  if (!message.result) return `expected a result, got ${excerpt(message.error || message)}`;
  const problems = [];
  const r = message.result;
  if (r.instructions !== expected.result.instructions) {
    problems.push(`instructions: ${textDiff(expected.result.instructions, String(r.instructions))}`);
  }
  const version = r.serverInfo && r.serverInfo.version;
  if (version !== expected.result.serverInfo.version) {
    problems.push(`serverInfo.version: expected ${expected.result.serverInfo.version}, actual ${excerpt(version)}`);
  }
  return problems.length ? problems.join("\n") : null;
}

function compareOther(expected, message) {
  if (expected.error) {
    if (!message.error) return `expected error code ${expected.error.code}, got ${excerpt(message.result)}`;
    return message.error.code === expected.error.code
      ? null
      : `error.code: expected ${expected.error.code}, actual ${message.error.code}`;
  }
  if (!("result" in message)) return `expected a result, got ${excerpt(message.error || message)}`;
  const d = firstDifference(canonical(expected.result), canonical(message.result), "result");
  return d ? describeDifference(d) : null;
}

function compareStartup(expected, outcome, ctx) {
  const problems = [];
  if (outcome.timedOut) problems.push("server did not exit on its own (killed after timeout)");
  if (outcome.exitCode === 0) problems.push("server exited 0; expected a startup failure");
  const want = h.replaceAll(expected.startup.stderr, h.ROOT_TOKEN, ctx.root).trim();
  if (!outcome.stderr.includes(want)) {
    problems.push(`stderr does not contain the recorded message\n  expected: ${excerpt(want)}\n  actual:   ${excerpt(outcome.stderr)}`);
  }
  return problems.length ? problems.join("\n") : null;
}

function compare(c, expected, message, ctx) {
  if (c.method === "tools/call") return compareToolCall(c, expected, message, ctx);
  if (c.method === "tools/list") return compareToolsList(expected, message);
  if (c.method === "initialize") return compareInitialize(expected, message);
  return compareOther(expected, message);
}

function describeCase(c) {
  const env = c.env && h.NAMESPACE_ENV in c.env ? ` ${h.NAMESPACE_ENV}=${JSON.stringify(c.env[h.NAMESPACE_ENV])}` : "";
  const params = c.params === undefined ? "" : ` ${excerpt(c.params, 140)}`;
  return `${c.method}${params}${env}`;
}

async function main() {
  const cmd = h.serverCommandFromEnv();
  let cases = h.readJsonl(h.CASES_PATH);
  const expectedById = new Map(h.readJsonl(h.EXPECTED_PATH).map((r) => [r.id, r]));
  for (const c of cases) {
    if (!expectedById.has(c.id)) throw new Error(`expected.jsonl has no record for ${c.id}`);
  }
  if (FILTER) cases = cases.filter((c) => FILTER.test(c.id));

  console.log("Router golden conformance");
  console.log(`  server: ${JSON.stringify(cmd)} <fixture-root>`);
  console.log(`  cases:  ${cases.length}${FILTER ? ` (GOLDEN_FILTER=${FILTER.source})` : ""}`);

  const fixture = h.materializeFixture();
  const ctx = { root: fixture.root, codec: h.makeListCodec(h.loadFixtureIndex()) };
  const failures = [];
  const totals = new Map(); // category -> { pass, fail }
  const tally = (c, ok) => {
    const category = h.caseCategory(c.id);
    const t = totals.get(category) || { pass: 0, fail: 0 };
    t[ok ? "pass" : "fail"]++;
    totals.set(category, t);
  };

  try {
    for (const group of h.groupCases(cases)) {
      const outcome = await h.runGroup({ cmd, root: fixture.root, group, timeoutMs: TIMEOUT_MS });
      const groupNote = [
        outcome.spawnError ? `spawn error: ${outcome.spawnError}` : "",
        outcome.timedOut ? `timed out after ${TIMEOUT_MS}ms` : "",
        outcome.stderr.trim() ? `stderr: ${excerpt(outcome.stderr.trim(), 300)}` : "",
      ].filter(Boolean).join("\n");
      for (const c of group.cases) {
        const expected = expectedById.get(c.id);
        let problem;
        if (c.method === "$startup") {
          problem = compareStartup(expected, outcome, ctx);
        } else {
          const message = outcome.responses.get(c.id);
          problem = message
            ? compare(c, expected, message, ctx)
            : `no response (server exit=${outcome.exitCode}${outcome.signal ? ` signal=${outcome.signal}` : ""})${groupNote ? `\n${groupNote}` : ""}`;
        }
        tally(c, !problem);
        if (problem) failures.push({ c, problem });
      }
    }
  } finally {
    fixture.cleanup();
  }

  for (const { c, problem } of failures.slice(0, MAX_DIFFS)) {
    console.log(`\n✗ ${c.id}  ${describeCase(c)}`);
    console.log(problem.replace(/^/gm, "    "));
  }
  if (failures.length > MAX_DIFFS) {
    console.log(`\n… ${failures.length - MAX_DIFFS} more failures (set GOLDEN_MAX_DIFFS to see more)`);
    console.log(`  failing ids: ${failures.slice(MAX_DIFFS, MAX_DIFFS + 60).map((f) => f.c.id).join(" ")}${failures.length > MAX_DIFFS + 60 ? " …" : ""}`);
  }

  console.log("\nBy category (pass/total):");
  for (const [category, t] of totals) {
    const mark = t.fail === 0 ? " " : "✗";
    console.log(`  ${mark} ${category.padEnd(26)} ${t.pass}/${t.pass + t.fail}`);
  }
  const passed = cases.length - failures.length;
  console.log(`\nPASS: ${passed}  FAIL: ${failures.length}  (fixture: ${path.relative(h.REPO_ROOT, h.FIXTURE_DIR)})`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exitCode = 1;
});
