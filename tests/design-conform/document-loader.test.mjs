import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseStylesheet } from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/css-model.mjs";
import {
  TargetLoadError,
  loadTarget,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/document-loader.mjs";
import {
  getAttribute,
  getAttributeSource,
  nodeId,
  queryAll,
  sourceOf,
  walkElements,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/dom-utils.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const loaderDir = path.join(here, "fixtures", "loader");
const fixture = (...parts) => path.join(loaderDir, ...parts);

const neverFetch = async (url) => {
  throw new Error(`unexpected network access: ${url}`);
};

/** Build an injected fetch from a { url: response } table, recording calls. */
function fakeFetch(table) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const entry = table[String(url)];
    if (!entry) {
      return makeResponse(404, "not found");
    }
    return makeResponse(entry.status ?? 200, entry.body ?? "", entry.headers);
  };
  impl.calls = calls;
  return impl;
}

function makeResponse(status, body, headers = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => lower[name.toLowerCase()] ?? null },
    text: async () => body,
  };
}

const byBasename = (snapshot, name) =>
  snapshot.stylesheets.find((sheet) => sheet.identity.split(/[\\/]/).pop().split("?")[0] === name);

test("loads file HTML, inline CSS, linked CSS, and recursive same-origin imports", async () => {
  const htmlPath = fixture("basic", "index.html");
  const snapshot = await loadTarget(htmlPath, { fetchImpl: neverFetch });

  assert.equal(snapshot.input.kind, "file");
  assert.equal(snapshot.input.identity, await realpath(htmlPath));
  assert.equal(snapshot.input.root, path.dirname(await realpath(htmlPath)));
  assert.match(snapshot.html, /^<!doctype html>/);
  assert.deepEqual(snapshot.diagnostics, []);

  // Cascade order: imports precede their importer, document order otherwise.
  assert.deepEqual(
    snapshot.stylesheets.map((sheet) => [sheet.kind, path.basename(sheet.identity.split("#")[0])]),
    [
      ["import", "reset.css"],
      ["import", "theme.css"],
      ["link", "main.css"],
      ["inline", "index.html"],
    ],
  );
  const [reset, theme, main, inline] = snapshot.stylesheets;
  assert.deepEqual(main.imports, [reset.id, theme.id]);
  assert.equal(theme.conditions.media, "screen");
  assert.equal(theme.referrer, main.id);
  assert.equal(main.referrer, null);
  assert.ok(snapshot.stylesheets.every((sheet) => sheet.withinRoot === true));
  assert.equal(new Set(snapshot.stylesheets.map((sheet) => sheet.id)).size, 4);

  const important = main.declarations.find((decl) => decl.prop === "color");
  assert.equal(important.value, "var(--brand)");
  assert.equal(important.important, true);
  assert.equal(important.selector, "a");
  assert.equal(important.source.file, main.source);
  assert.equal(important.source.start.line, 4);
  assert.deepEqual(
    main.atRules.map((rule) => [rule.name, rule.params]),
    [
      ["import", '"reset.css"'],
      ["import", 'url("./nested/theme.css") screen'],
    ],
  );

  const dark = theme.declarations.find((decl) => decl.prop === "--brand");
  assert.deepEqual(
    dark.context.map((rule) => [rule.name, rule.params]),
    [["media", "(prefers-color-scheme: dark)"]],
  );

  // Inline spans are expressed in document coordinates.
  const inlineColor = inline.declarations.find((decl) => decl.prop === "color");
  assert.equal(inlineColor.source.file, snapshot.input.identity);
  assert.equal(inlineColor.source.start.line, 8);
  assert.equal(inlineColor.source.start.column, 15);
  assert.equal(inlineColor.source.start.offset, snapshot.html.indexOf("color: #123456"));

  assert.equal(snapshot.nodes.length, walkElements(snapshot.document).length);
  const paragraph = queryAll(snapshot.document, "p.inline");
  assert.equal(paragraph.length, 1);
  assert.equal(getAttribute(queryAll(snapshot.document, "main")[0], "ID"), "app");

  // Scripts are recorded and never fetched or executed.
  assert.equal(snapshot.scripts.length, 2);
  assert.equal(snapshot.scripts[0].src, "js/app.js");
  assert.equal(snapshot.scripts[0].inline, false);
  assert.equal(snapshot.scripts[0].defer, true);
  assert.equal(snapshot.scripts[0].resolved, path.join(path.dirname(await realpath(htmlPath)), "js", "app.js"));
  assert.equal(snapshot.scripts[1].inline, true);
  assert.equal(snapshot.scripts[1].src, null);

  assert.equal(snapshot.capabilities.staticDocument, true);
  assert.equal(snapshot.capabilities.runtimeDom, false);
  assert.equal(snapshot.capabilities.layout, false);
  assert.deepEqual(snapshot.capabilities.unavailableStylesheets, []);
  assert.equal(snapshot.capabilities.applicationShell.probable, false);
});

test("preserves repeated stylesheet occurrences and terminates import cycles", async () => {
  const snapshot = await loadTarget(fixture("cycle", "index.html"), { fetchImpl: neverFetch });

  assert.deepEqual(
    snapshot.stylesheets.map((sheet) => path.basename(sheet.identity)),
    ["b.css", "a.css", "b.css", "a.css", "a.css", "b.css"],
  );
  assert.equal(new Set(snapshot.stylesheets.map((sheet) => sheet.id)).size, 6);
  for (let index = 0; index < snapshot.stylesheets.length; index += 2) {
    const [imported, importer] = snapshot.stylesheets.slice(index, index + 2);
    assert.deepEqual(importer.imports, [imported.id]);
    assert.deepEqual(imported.imports, []);
  }

  const cycles = snapshot.diagnostics.filter((diagnostic) => diagnostic.code === "import-cycle");
  assert.equal(cycles.length, 3);
  assert.ok(snapshot.diagnostics.some((diagnostic) => diagnostic.code === "duplicate-stylesheet"));
  assert.ok(cycles.every((diagnostic) => diagnostic.severity === "notice"));
});

test("inherits link and import conditions through the imported stylesheet graph", async () => {
  const fetchImpl = fakeFetch({
    "https://site.test/index.html": {
      body: '<link rel="stylesheet" href="parent.css" media="screen"><p>x</p>',
    },
    "https://site.test/parent.css": {
      body: '@import "child.css" layer(theme) supports(display: grid) (prefers-color-scheme: dark);',
    },
    "https://site.test/child.css": {
      body: '@import "leaf.css" layer(colors) supports(color: red) print;',
    },
    "https://site.test/leaf.css": { body: ".leaf { color: red; }" },
  });

  const snapshot = await loadTarget("https://site.test/index.html", { fetchImpl });
  const [leaf, child, parent] = snapshot.stylesheets;
  assert.deepEqual(parent.conditions, { media: "screen", supports: null, layer: null });
  assert.deepEqual(child.conditions, {
    media: "screen and (prefers-color-scheme: dark)",
    supports: "display: grid",
    layer: "theme",
  });
  assert.deepEqual(leaf.conditions, {
    media: "screen and (prefers-color-scheme: dark) and print",
    supports: "(display: grid) and (color: red)",
    layer: "theme.colors",
  });
});

test("keeps repeated URL occurrences in cascade order while caching network reads", async () => {
  const fetchImpl = fakeFetch({
    "https://site.test/index.html": {
      body: [
        '<link rel="stylesheet" href="shared.css" media="(prefers-color-scheme: light)">',
        "<style>.between { color: black; }</style>",
        '<link rel="stylesheet" href="shared.css" media="(prefers-color-scheme: dark)">',
      ].join("\n"),
    },
    "https://site.test/shared.css": { body: '@import "base.css"; .shared { color: red; }' },
    "https://site.test/base.css": { body: ".base { color: blue; }" },
  });

  const snapshot = await loadTarget("https://site.test/index.html", { fetchImpl });
  assert.deepEqual(snapshot.stylesheets.map((sheet) => sheet.kind), ["import", "link", "inline", "import", "link"]);
  const links = snapshot.stylesheets.filter((sheet) => sheet.kind === "link");
  const imports = snapshot.stylesheets.filter((sheet) => sheet.kind === "import");
  assert.deepEqual(links.map((sheet) => sheet.conditions.media), [
    "(prefers-color-scheme: light)",
    "(prefers-color-scheme: dark)",
  ]);
  assert.deepEqual(imports.map((sheet) => sheet.conditions.media), [
    "(prefers-color-scheme: light)",
    "(prefers-color-scheme: dark)",
  ]);
  assert.notEqual(links[0].id, links[1].id);
  assert.notEqual(links[0].referrerSpan.start.offset, links[1].referrerSpan.start.offset);
  assert.deepEqual(links.map((sheet) => sheet.imports), [[imports[0].id], [imports[1].id]]);
  assert.equal(fetchImpl.calls.filter((call) => call.url === "https://site.test/shared.css").length, 1);
  assert.equal(fetchImpl.calls.filter((call) => call.url === "https://site.test/base.css").length, 1);
});

test("records cross-origin CSS as unavailable unless explicitly supplied", async () => {
  const htmlPath = fixture("cross-origin", "index.html");

  const plain = await loadTarget(htmlPath, { fetchImpl: neverFetch });
  assert.deepEqual(plain.stylesheets.map((sheet) => path.basename(sheet.identity)), ["local.css"]);
  assert.deepEqual(
    plain.capabilities.unavailableStylesheets.map(({ href, reason, referrer }) => ({ href, reason, referrer })),
    [
      { href: "https://cdn.example.test/lib.css", reason: "cross-origin", referrer: null },
      {
        href: "https://cdn.example.test/more.css",
        reason: "cross-origin",
        referrer: plain.stylesheets[0].id,
      },
    ],
  );
  assert.ok(plain.capabilities.unavailableStylesheets.every((entry) => entry.conditional === false));
  assert.ok(plain.diagnostics.some((diagnostic) => diagnostic.code === "stylesheet-unavailable"));

  const fetchImpl = fakeFetch({
    "https://cdn.example.test/lib.css": { body: ".lib { color: red; }" },
  });
  const supplied = await loadTarget(htmlPath, {
    extraStylesheets: ["https://cdn.example.test/lib.css"],
    fetchImpl,
  });
  assert.deepEqual(fetchImpl.calls.map((call) => call.url), ["https://cdn.example.test/lib.css"]);
  assert.equal(fetchImpl.calls[0].init.redirect, "manual");
  const lib = supplied.stylesheets.find((sheet) => sheet.identity === "https://cdn.example.test/lib.css");
  assert.equal(lib.kind, "link");
  assert.equal(lib.supplied, true);
  assert.equal(lib.withinRoot, false);
  assert.equal(lib.declarations[0].prop, "color");
  assert.deepEqual(
    supplied.capabilities.unavailableStylesheets.map((entry) => entry.href),
    ["https://cdn.example.test/more.css"],
  );

  // A supplied sheet that the document never references is still analyzed.
  const extra = fixture("basic", "css", "reset.css");
  const withLocal = await loadTarget(htmlPath, { extraStylesheets: [extra], fetchImpl: neverFetch });
  const resetSheet = byBasename(withLocal, "reset.css");
  assert.equal(resetSheet.kind, "supplied");
  assert.equal(resetSheet.supplied, true);
  assert.equal(resetSheet.withinRoot, false);
});

test("throws an operational error for a missing required same-origin stylesheet", async () => {
  await assert.rejects(
    loadTarget(fixture("missing", "index.html"), { fetchImpl: neverFetch }),
    (error) => {
      assert.ok(error instanceof TargetLoadError);
      assert.equal(error.code, "STYLESHEET_UNAVAILABLE");
      assert.match(error.message, /nope\.css/);
      assert.equal(path.basename(error.identity), "nope.css");
      return true;
    },
  );

  await assert.rejects(loadTarget(fixture("missing", "absent.html"), { fetchImpl: neverFetch }), (error) => {
    assert.ok(error instanceof TargetLoadError);
    assert.equal(error.code, "TARGET_UNREADABLE");
    return true;
  });

  const fetchImpl = fakeFetch({
    "https://site.test/index.html": { body: '<link rel="stylesheet" href="/s.css"><p>x</p>' },
  });
  await assert.rejects(loadTarget("https://site.test/index.html", { fetchImpl }), (error) => {
    assert.equal(error.code, "STYLESHEET_UNAVAILABLE");
    assert.match(error.message, /404/);
    return true;
  });

  // A conditional import cannot be shown to affect the selected scheme, so it
  // is recorded for the report layer instead of failing the whole run.
  const dir = await mkdtemp(path.join(os.tmpdir(), "dc-cond-"));
  try {
    await writeFile(path.join(dir, "index.html"), '<link rel="stylesheet" href="a.css"><p>x</p>');
    await writeFile(path.join(dir, "a.css"), '@import url("dark.css") (prefers-color-scheme: dark);\na{color:red}');
    const snapshot = await loadTarget(path.join(dir, "index.html"), { fetchImpl: neverFetch });
    assert.equal(snapshot.stylesheets.length, 1);
    const [entry] = snapshot.capabilities.unavailableStylesheets;
    assert.equal(entry.reason, "not-found");
    assert.equal(entry.conditional, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loads URL targets through the injected fetch and never follows redirects off-origin", async () => {
  const fetchImpl = fakeFetch({
    "https://site.test/app/index.html": {
      body: '<link rel="stylesheet" href="s.css"><link rel="stylesheet" href="hop.css"><p>x</p>',
    },
    "https://site.test/app/s.css": { body: "@import '/shared.css';\n.s { color: red; }" },
    "https://site.test/shared.css": { body: ".shared { color: blue; }" },
    "https://site.test/app/hop.css": {
      status: 302,
      headers: { location: "https://evil.test/x.css" },
    },
  });
  const snapshot = await loadTarget("https://site.test/app/index.html", { fetchImpl });

  assert.equal(snapshot.input.kind, "url");
  assert.equal(snapshot.input.root, "https://site.test");
  assert.equal(snapshot.input.identity, "https://site.test/app/index.html");
  assert.deepEqual(
    snapshot.stylesheets.map((sheet) => sheet.identity),
    ["https://site.test/shared.css", "https://site.test/app/s.css"],
  );
  assert.ok(fetchImpl.calls.every((call) => !call.url.startsWith("https://evil.test")));
  assert.deepEqual(
    snapshot.capabilities.unavailableStylesheets.map(({ href, reason }) => ({ href, reason })),
    [{ href: "hop.css", reason: "cross-origin-redirect" }],
  );
});

test("resolves page resources and CSS imports from same-origin redirect destinations", async () => {
  const fetchImpl = fakeFetch({
    "https://site.test/start": { status: 302, headers: { location: "/final/page.html" } },
    "https://site.test/final/page.html": {
      body: '<link rel="stylesheet" href="assets/entry.css"><script src="app.js"></script><p>x</p>',
    },
    "https://site.test/final/assets/entry.css": {
      status: 302,
      headers: { location: "../styles/main.css" },
    },
    "https://site.test/final/styles/main.css": { body: '@import "nested.css"; .main { color: red; }' },
    "https://site.test/final/styles/nested.css": { body: ".nested { color: blue; }" },
  });

  const snapshot = await loadTarget("https://site.test/start", { fetchImpl });
  assert.equal(snapshot.input.identity, "https://site.test/final/page.html");
  assert.equal(snapshot.input.base, "https://site.test/final/page.html");
  assert.equal(snapshot.scripts[0].resolved, "https://site.test/final/app.js");
  assert.deepEqual(snapshot.stylesheets.map((sheet) => sheet.identity), [
    "https://site.test/final/styles/nested.css",
    "https://site.test/final/styles/main.css",
  ]);
  assert.ok(fetchImpl.calls.some((call) => call.url === "https://site.test/final/assets/entry.css"));
  assert.ok(fetchImpl.calls.some((call) => call.url === "https://site.test/final/styles/nested.css"));
  assert.ok(!fetchImpl.calls.some((call) => call.url === "https://site.test/final/assets/nested.css"));
});

test("preserves source locations for UTF-8 BOM and CRLF input", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dc-bom-"));
  try {
    const html =
      '﻿<!doctype html>\r\n<html><head><link rel="stylesheet" href="x.css"><style>\r\n.a {\r\n  color: red;\r\n}\r\n</style></head><body>\r\n<p id="x">hi</p></body></html>';
    await writeFile(path.join(dir, "index.html"), html, "utf8");
    await writeFile(path.join(dir, "x.css"), "﻿.b {\r\n  color: blue;\r\n}\r\n", "utf8");

    const snapshot = await loadTarget(path.join(dir, "index.html"), { fetchImpl: neverFetch });

    assert.equal(snapshot.input.bom, true);
    assert.ok(!snapshot.html.startsWith("﻿"));
    assert.equal(snapshot.html.startsWith("<!doctype html>\r\n"), true);

    const [p] = queryAll(snapshot.document, "p");
    const span = sourceOf(p);
    assert.equal(span.file, snapshot.input.identity);
    assert.deepEqual(span.start, { line: 7, column: 1, offset: snapshot.html.indexOf("<p id") });
    assert.deepEqual(span.end, { line: 7, column: 17, offset: snapshot.html.indexOf("</body>") });
    assert.equal(getAttributeSource(p, "id").start.offset, snapshot.html.indexOf('id="x"'));

    const external = snapshot.stylesheets.find((sheet) => sheet.kind === "link");
    assert.equal(external.bom, true);
    assert.ok(!external.text.startsWith("﻿"));
    const blue = external.declarations[0];
    assert.deepEqual(blue.source.start, { line: 2, column: 3, offset: external.text.indexOf("color") });

    const inline = snapshot.stylesheets.find((sheet) => sheet.kind === "inline");
    const red = inline.declarations[0];
    assert.deepEqual(red.source.start, { line: 4, column: 3, offset: snapshot.html.indexOf("color: red") });
    assert.equal(snapshot.html.slice(red.source.start.offset, red.source.end.offset), "color: red;");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("detects a probable client-rendered application shell", async () => {
  const shell = await loadTarget(fixture("shell", "index.html"), { fetchImpl: neverFetch });
  assert.equal(shell.capabilities.applicationShell.probable, true);
  assert.ok(shell.capabilities.applicationShell.signals.includes("empty-mount-point"));
  assert.ok(shell.capabilities.applicationShell.signals.includes("noscript-required"));
  assert.equal(shell.scripts[0].type, "module");
  assert.equal(shell.scripts[0].module, true);
  assert.ok(
    shell.capabilities.unsupportedFeatures.some((entry) => entry.feature === "client-rendered-shell"),
  );
  const warning = shell.diagnostics.find((diagnostic) => diagnostic.code === "application-shell");
  assert.equal(warning.severity, "warning");

  const staticPage = await loadTarget(fixture("shell", "static.html"), { fetchImpl: neverFetch });
  assert.equal(staticPage.capabilities.applicationShell.probable, false);
  assert.deepEqual(staticPage.capabilities.unsupportedFeatures, []);
});

test("preserves resolved source identity and target root so containment can be checked", async () => {
  const htmlPath = fixture("contain", "site", "index.html");
  const snapshot = await loadTarget(htmlPath, { fetchImpl: neverFetch });
  const root = path.dirname(await realpath(htmlPath));
  const outside = path.join(path.dirname(root), "outside.css");

  assert.equal(snapshot.input.root, root);
  assert.equal(snapshot.input.base, pathToFileURL(snapshot.input.identity).href);
  // An unsupplied local stylesheet outside the root is refused, not read.
  assert.deepEqual(snapshot.stylesheets, []);
  assert.deepEqual(
    snapshot.capabilities.unavailableStylesheets.map(({ href, resolved, reason, conditional }) => ({ href, resolved, reason, conditional })),
    [{ href: "../outside.css", resolved: outside, reason: "outside-root", conditional: false }],
  );

  // Explicitly supplying it is the only opt-in; it is then read and marked outside the root.
  const supplied = await loadTarget(htmlPath, { fetchImpl: neverFetch, extraStylesheets: [outside] });
  const [sheet] = supplied.stylesheets;
  assert.equal(sheet.identity, outside);
  assert.equal(sheet.withinRoot, false);
  assert.equal(sheet.supplied, true);
  assert.equal(sheet.href, "../outside.css");
  assert.equal(sheet.declarations[0].prop, "color");
  assert.deepEqual(supplied.capabilities.unavailableStylesheets, []);
});

test("resolves root-relative references for a file target against the document root", async () => {
  const htmlPath = fixture("rootrel", "index.html");
  const snapshot = await loadTarget(htmlPath, { fetchImpl: neverFetch });
  const root = path.dirname(await realpath(htmlPath));

  assert.equal(snapshot.input.root, root);
  assert.deepEqual(
    snapshot.stylesheets.map((sheet) => [sheet.kind, sheet.identity, sheet.withinRoot]),
    [
      ["import", path.join(root, "assets", "base.css"), true],
      ["link", path.join(root, "assets", "app.css"), true],
    ],
  );
  assert.equal(snapshot.stylesheets[1].href, "/assets/app.css");
  assert.equal(snapshot.scripts[0].resolved, path.join(root, "assets", "app.js"));
  assert.deepEqual(snapshot.capabilities.unavailableStylesheets, []);

  // Protocol-relative references are not root-relative paths.
  const dir = await mkdtemp(path.join(os.tmpdir(), "dc-proto-"));
  try {
    await writeFile(path.join(dir, "index.html"), '<link rel="stylesheet" href="//cdn.example.test/x.css"><p>x</p>');
    const proto = await loadTarget(path.join(dir, "index.html"), { fetchImpl: neverFetch });
    assert.deepEqual(proto.capabilities.unavailableStylesheets.map((entry) => entry.reason), ["cross-origin"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolves a root-relative <base href> against the document root for file targets only", async () => {
  const htmlPath = fixture("basehref", "index.html");
  const snapshot = await loadTarget(htmlPath, { fetchImpl: neverFetch });
  const root = path.dirname(await realpath(htmlPath));

  assert.equal(snapshot.input.root, root);
  assert.equal(snapshot.input.base, `${pathToFileURL(root).href}/static/`);
  assert.deepEqual(
    snapshot.stylesheets.map((sheet) => [sheet.identity, sheet.withinRoot]),
    [[path.join(root, "static", "app.css"), true]],
  );
  assert.ok(snapshot.diagnostics.some((diagnostic) => diagnostic.code === "base-href"));

  // URL targets keep standard URL semantics: the base is origin-relative.
  const fetchImpl = fakeFetch({
    "https://site.test/pages/index.html": {
      body: '<base href="/static/"><link rel="stylesheet" href="app.css"><p>x</p>',
    },
    "https://site.test/static/app.css": { body: ".u { color: red; }" },
  });
  const remote = await loadTarget("https://site.test/pages/index.html", { fetchImpl });
  assert.equal(remote.input.base, "https://site.test/static/");
  assert.deepEqual(remote.stylesheets.map((sheet) => sheet.identity), ["https://site.test/static/app.css"]);
});

test("parses style attributes once with node, selector, and source provenance", async () => {
  const file = fixture("inline-style", "index.html");
  const target = await loadTarget(file, { fetchImpl: neverFetch });
  const html = target.html;
  const lines = html.split("\n");
  const at = (lineNumber, needle) => ({ line: lineNumber, column: lines[lineNumber - 1].indexOf(needle) + 1 });

  assert.deepEqual(target.stylesheets, [], "style attributes are not stylesheets");
  const models = target.styleAttributes;
  const lead = queryAll(target.document, "#lead")[0];
  const card = queryAll(target.document, "div.card")[0];
  assert.deepEqual(
    models.map((model) => [model.kind, model.element, model.nodeId, model.selector, model.source]),
    [
      ["style-attribute", "html", nodeId(queryAll(target.document, "html")[0]), "html", file],
      ["style-attribute", "p", nodeId(lead), "html > body > p:nth-child(1)", file],
      ["style-attribute", "div", nodeId(card), "html > body > div", file],
      ["style-attribute", "span", nodeId(queryAll(target.document, "span")[0]), "html > body > span", file],
    ],
    "empty style attributes are skipped and script-assigned styles are never applied",
  );
  assert.equal(new Set(models.map((model) => model.id)).size, models.length);

  const leadModel = models[1];
  assert.equal(leadModel.text, "color: #111111; background: var(--brand) !important");
  assert.deepEqual(
    leadModel.declarations.map(({ prop, value, important, custom, inline, nodeId: id, element, selector, context }) => ({
      prop, value, important, custom, inline, nodeId: id, element, selector, context,
    })),
    [
      { prop: "color", value: "#111111", important: false, custom: false, inline: true, nodeId: nodeId(lead), element: "p", selector: "html > body > p:nth-child(1)", context: [] },
      { prop: "background", value: "var(--brand)", important: true, custom: false, inline: true, nodeId: nodeId(lead), element: "p", selector: "html > body > p:nth-child(1)", context: [] },
    ],
  );
  const color = leadModel.declarations[0].source;
  assert.equal(color.file, file);
  assert.deepEqual({ line: color.start.line, column: color.start.column }, at(5, "color: #111111"));
  assert.equal(html.slice(color.start.offset, color.end.offset), "color: #111111;", "spans include the terminator, as in stylesheets");

  // Multi-line single-quoted values keep file coordinates on every line.
  const [fontSize, cardColor] = models[2].declarations;
  assert.deepEqual({ line: fontSize.source.start.line, column: fontSize.source.start.column }, at(8, "font-size"));
  assert.deepEqual({ line: cardColor.source.start.line, column: cardColor.source.start.column }, at(9, "color: rgb"));
  assert.equal(html.slice(cardColor.source.start.offset, cardColor.source.end.offset), "color: rgb(0 0 0)");

  // Values are parsed from the decoded attribute value.
  assert.equal(models[3].declarations[0].value, '"quoted"');
  assert.equal(models[0].declarations[0].custom, true);
});

test("maps decoded style-attribute declarations back to raw HTML character references", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dc-style-refs-"));
  try {
    const file = path.join(dir, "index.html");
    const html = '<p style="color: red&#59; background: url(&quot;x&amp;y&quot;)">x</p>';
    await writeFile(file, html);
    const snapshot = await loadTarget(file, { fetchImpl: neverFetch });
    const [color, background] = snapshot.styleAttributes[0].declarations;

    assert.equal(snapshot.styleAttributes[0].text, 'color: red; background: url("x&y")');
    assert.equal(html.slice(color.source.start.offset, color.source.end.offset), "color: red&#59;");
    assert.equal(
      html.slice(background.source.start.offset, background.source.end.offset),
      "background: url(&quot;x&amp;y&quot;)",
    );
    assert.deepEqual(
      { line: background.source.start.line, column: background.source.start.column },
      { line: 1, column: html.indexOf("background") + 1 },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("uses direct offsets for unchanged style values and indexed remapping for entities and CRLF", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dc-style-offsets-"));
  try {
    const file = path.join(dir, "index.html");
    const ordinary = Array.from({ length: 128 }, (_, index) => `<i style="color: rgb(${index} 0 0)"></i>`).join("");
    const html = `${"x".repeat(65_536)}${ordinary}\r\n<p style="color: red&#59;\r\n background: blue">x</p>`;
    await writeFile(file, html);
    const snapshot = await loadTarget(file, { fetchImpl: neverFetch });

    assert.equal(snapshot.styleAttributes.length, 129);
    const first = snapshot.styleAttributes[0].declarations[0];
    assert.equal(html.slice(first.source.start.offset, first.source.end.offset), "color: rgb(0 0 0)");
    const [color, background] = snapshot.styleAttributes.at(-1).declarations;
    assert.equal(html.slice(color.source.start.offset, color.source.end.offset), "color: red&#59;");
    assert.equal(html.slice(background.source.start.offset, background.source.end.offset), "background: blue");
    assert.deepEqual(
      { line: background.source.start.line, column: background.source.start.column },
      { line: 3, column: 2 },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("DOM helpers give stable ids, case-insensitive attributes, and skip template contents", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dc-dom-"));
  try {
    const file = path.join(dir, "index.html");
    await writeFile(
      file,
      '<!doctype html><div ID="a" Class="x y"><span class="x">1</span></div><template><p class="x">hidden</p></template><p class="x">2</p>',
    );
    const first = await loadTarget(file, { fetchImpl: neverFetch });
    const second = await loadTarget(file, { fetchImpl: neverFetch });

    const ids = (snapshot) => walkElements(snapshot.document).map((node) => `${node.name}:${nodeId(node)}`);
    assert.deepEqual(ids(first), ids(second));
    assert.deepEqual(
      walkElements(first.document).map((node) => node.name),
      ["html", "head", "body", "div", "span", "template", "p"],
    );
    assert.equal(new Set(ids(first)).size, ids(first).length);

    const matches = queryAll(first.document, ".x");
    assert.deepEqual(matches.map((node) => node.name), ["div", "span", "p"]);
    assert.equal(getAttribute(matches[0], "class"), "x y");
    assert.equal(getAttribute(matches[0], "missing"), null);
    assert.equal(nodeId(matches[0]), nodeId(queryAll(second.document, "div")[0]));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("parseStylesheet retains spans for declarations, rules, and at-rules and reports syntax errors", () => {
  const model = parseStylesheet({
    id: "s",
    source: "/x/y.css",
    text: '@font-face { font-family: "F"; }\n@media print { a { color: red !important; } }\n.b { --x: 1px }',
  });
  assert.equal(model.id, "s");
  assert.equal(model.source, "/x/y.css");
  assert.equal(model.parsed, true);

  const face = model.declarations.find((decl) => decl.prop === "font-family");
  assert.equal(face.context[0].name, "font-face");
  assert.equal(face.selector, null);

  const red = model.declarations.find((decl) => decl.prop === "color");
  assert.equal(red.important, true);
  assert.equal(red.value, "red");
  assert.equal(red.selector, "a");
  assert.deepEqual(red.context.map((rule) => rule.name), ["media"]);
  assert.deepEqual(red.source.start, { line: 2, column: 20, offset: 52 });

  const custom = model.declarations.find((decl) => decl.prop === "--x");
  assert.equal(custom.custom, true);
  assert.equal(custom.value, "1px");
  assert.deepEqual(model.rules.map((rule) => rule.selector), ["a", ".b"]);
  assert.deepEqual(model.atRules.map((rule) => rule.name), ["font-face", "media"]);
  assert.deepEqual(
    model.declarations.map((decl) => decl.order),
    [0, 1, 2],
  );

  const broken = parseStylesheet({ id: "bad", source: "/x/bad.css", text: "a { color: red" });
  assert.equal(broken.parsed, false);
  assert.equal(broken.diagnostics[0].code, "css-parse-error");
  assert.equal(broken.diagnostics[0].severity, "error");
  assert.equal(broken.diagnostics[0].source.start.line, 1);
  assert.deepEqual(broken.declarations, []);
});
