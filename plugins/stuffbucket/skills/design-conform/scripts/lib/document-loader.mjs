import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { URL, fileURLToPath, pathToFileURL } from "node:url";

import * as parse5 from "parse5";
import { adapter } from "parse5-htmlparser2-tree-adapter";

import { parseImportParams, parseStyleAttribute, parseStylesheet } from "./css-model.mjs";
import {
  getAttribute,
  nodeId,
  selectorPath,
  setDocumentSource,
  sourceOf,
  textContent,
  walkElements,
} from "./dom-utils.mjs";

/**
 * Static loader for a target document and its stylesheet graph.
 *
 * The loader never executes target code. It reads the document, inline
 * `<style>` elements, linked stylesheets and `@import` chains. Cross-origin
 * stylesheets are never fetched implicitly; they are reported as unavailable
 * unless the caller supplies them through `extraStylesheets`. Scripts are
 * recorded and never fetched.
 *
 * Every resolved source keeps its normalized identity (absolute path, or URL
 * without fragment) and a `withinRoot` flag computed against `input.root`, so a
 * later layer can decide how to treat sources outside the intended root. The
 * loader itself does not refuse to read them.
 *
 * @typedef {import("./css-model.mjs").StylesheetModel & {
 *   kind: "inline" | "link" | "import" | "supplied",
 *   identity: string, realPath: string | null, href: string | null,
 *   resolved: string | null, referrer: string | null,
 *   referrerSpan: import("./css-model.mjs").SourceSpan | null,
 *   conditions: { media: string | null, supports: string | null, layer: string | null },
 *   supplied: boolean, withinRoot: boolean, imports: string[]
 * }} LoadedStylesheet
 *
 * @typedef {{
 *   raw: string, kind: "file" | "url", identity: string, url: string,
 *   root: string, base: string, origin: string, bom: boolean
 * }} TargetInput
 *   `root` is the directory of a file target or the origin of a URL target;
 *   `base` is the effective base URL for relative references (after `<base href>`).
 *
 * @typedef {{
 *   input: TargetInput, html: string, document: object, nodes: object[],
 *   stylesheets: LoadedStylesheet[],
 *   styleAttributes: import("./css-model.mjs").StyleAttributeModel[],
 *   scripts: object[], capabilities: object, diagnostics: object[]
 * }} TargetSnapshot
 *   `styleAttributes` holds each non-empty `style` attribute in document order,
 *   parsed once with node id, selector path, and file-coordinate spans.
 */

const MAX_STYLESHEETS = 256;
const MAX_REDIRECTS = 5;
const SHELL_MOUNT_SELECTOR_IDS = new Set(["root", "app", "__next", "__nuxt", "svelte", "q-app", "___gatsby"]);

/**
 * Locate the value of an attribute inside its raw source text.
 * @returns {{ raw: string, offset: { line: number, column: number, offset: number } } | null}
 */
function attributeValueLocation(html, location) {
  if (!location) {
    return null;
  }
  const raw = html.slice(location.startOffset, location.endOffset);
  const equals = raw.indexOf("=");
  if (equals < 0) {
    return null;
  }
  let index = equals + 1;
  while (index < raw.length && /\s/.test(raw[index])) {
    index += 1;
  }
  const quote = raw[index] === '"' || raw[index] === "'" ? raw[index] : null;
  if (quote) {
    index += 1;
  }
  const end = quote && raw.endsWith(quote) ? raw.length - 1 : raw.length;
  const prefix = raw.slice(0, index);
  const lines = prefix.split(/\r\n|\r|\n/);
  return {
    raw: raw.slice(index, end),
    offset: {
      line: location.startLine + lines.length - 1,
      column: lines.length === 1 ? location.startCol + prefix.length : lines[lines.length - 1].length + 1,
      offset: location.startOffset + index,
    },
  };
}

/** Parse every non-empty `style` attribute once, in document order. */
function collectStyleAttributes(nodes, html, identity, diagnostics) {
  const models = [];
  for (const element of nodes) {
    const value = getAttribute(element, "style");
    if (value === null || value.trim() === "") {
      continue;
    }
    const located = attributeValueLocation(html, element.sourceCodeLocation?.attrs?.style);
    const model = parseStyleAttribute({
      id: `style-${models.length}`,
      text: value,
      source: identity,
      // Spans are exact when the decoded value equals its source text (no character references).
      offset: located?.offset ?? null,
      nodeId: nodeId(element),
      element: element.name,
      selector: selectorPath(element),
      span: sourceOf(element),
    });
    for (const diagnostic of model.diagnostics) {
      diagnostics.push(diagnostic);
    }
    models.push(model);
  }
  return models;
}

/** Operational failure that makes the requested report incomplete. */
export class TargetLoadError extends Error {
  /**
   * @param {string} message
   * @param {{ code: string, identity?: string | null, referrer?: string | null, cause?: unknown }} details
   */
  constructor(message, { code, identity = null, referrer = null, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "TargetLoadError";
    this.code = code;
    this.identity = identity;
    this.referrer = referrer;
  }
}

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** Normalize a URL into a source identity, or null for unsupported schemes. */
function describeUrl(url) {
  if (url.protocol === "file:") {
    if (url.hostname !== "") {
      // e.g. a protocol-relative `//host/x.css` resolved against a file document.
      return { key: url.href, identity: url.href, url, kind: "file-host" };
    }
    const identity = path.normalize(fileURLToPath(url));
    return { key: identity, identity, url, kind: "file" };
  }
  if (url.protocol === "http:" || url.protocol === "https:") {
    const clean = new URL(url.href);
    clean.hash = "";
    return { key: clean.href, identity: clean.href, url: clean, kind: "http" };
  }
  return null;
}

async function fetchText(url, fetchImpl, allowedOrigin) {
  if (typeof fetchImpl !== "function") {
    return { ok: false, reason: "no-fetch", message: "no fetch implementation is available" };
  }
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response;
    try {
      response = await fetchImpl(current.href, { redirect: "manual" });
    } catch (error) {
      return { ok: false, reason: "network-error", message: error?.message ?? String(error) };
    }
    const location = response.status >= 300 && response.status < 400 ? response.headers?.get?.("location") : null;
    if (location) {
      let next;
      try {
        next = new URL(location, current);
      } catch {
        return { ok: false, reason: "http-error", status: response.status, message: `HTTP ${response.status}` };
      }
      if (next.origin !== allowedOrigin) {
        return { ok: false, reason: "cross-origin-redirect", message: `redirects to ${next.href}` };
      }
      current = next;
      continue;
    }
    if (!response.ok) {
      return { ok: false, reason: "http-error", status: response.status, message: `HTTP ${response.status}` };
    }
    return { ok: true, text: await response.text() };
  }
  return { ok: false, reason: "network-error", message: "too many redirects" };
}

function isConditional({ media, supports }) {
  return Boolean((media && media.trim().toLowerCase() !== "all") || supports);
}

function isCssType(type) {
  return type === null || type.trim() === "" || type.trim().toLowerCase() === "text/css";
}

/**
 * Resolve a reference. For a file target, a root-relative reference such as
 * `/assets/app.css` resolves against the analyzed document directory (`root`),
 * never the host filesystem root. Protocol-relative (`//host/x`) references and
 * every URL-target reference keep standard URL semantics.
 */
function resolveReference(href, base, fileRoot) {
  if (fileRoot && base.protocol === "file:" && /^\/(?!\/)/.test(href)) {
    return new URL(`.${href}`, pathToFileURL(`${fileRoot}${path.sep}`));
  }
  return new URL(href, base);
}

const JS_TYPES = new Set(["", "module", "text/javascript", "application/javascript", "text/ecmascript", "application/ecmascript"]);

function describeScript(element, resolveIdentity) {
  const src = getAttribute(element, "src");
  const type = getAttribute(element, "type");
  const normalizedType = (type ?? "").trim().toLowerCase();
  let resolved = null;
  if (src !== null && src.trim() !== "") {
    try {
      resolved = resolveIdentity(src);
    } catch {
      resolved = null;
    }
  }
  return {
    nodeId: nodeId(element),
    src: src === null || src.trim() === "" ? null : src,
    resolved,
    inline: src === null || src.trim() === "",
    type,
    module: normalizedType === "module",
    async: getAttribute(element, "async") !== null,
    defer: getAttribute(element, "defer") !== null,
    nomodule: getAttribute(element, "nomodule") !== null,
    executable: JS_TYPES.has(normalizedType),
    source: sourceOf(element),
  };
}

function detectApplicationShell(document, scripts) {
  const signals = [];
  const executable = scripts.filter((script) => script.executable);
  const elements = walkElements(document);

  const mounts = elements.filter(
    (element) =>
      SHELL_MOUNT_SELECTOR_IDS.has(getAttribute(element, "id") ?? "") ||
      getAttribute(element, "data-reactroot") !== null ||
      getAttribute(element, "ng-version") !== null ||
      element.name === "app-root",
  );
  const emptyMount = mounts.find(
    (element) => !(element.children ?? []).some((child) => child.type === "tag" || child.type === "script" || child.type === "style") && textContent(element).trim() === "",
  );
  if (emptyMount) {
    signals.push("empty-mount-point");
  }

  const noscript = elements.filter((element) => element.name === "noscript").map(textContent).join(" ");
  if (/(enable|requires?|needs?)\s+javascript|javascript\s+(is\s+)?(required|disabled)/i.test(noscript)) {
    signals.push("noscript-required");
  }

  const body = elements.find((element) => element.name === "body");
  const visibleText = (node) => {
    if (node.type === "text") {
      return node.data;
    }
    if (["script", "style", "noscript", "template"].includes(node.name)) {
      return "";
    }
    return (node.children ?? []).map(visibleText).join("");
  };
  if (body && visibleText(body).replace(/\s+/g, " ").trim().length < 20) {
    signals.push("sparse-body");
  }

  const probable =
    executable.length > 0 && (signals.includes("empty-mount-point") || (signals.includes("sparse-body") && signals.includes("noscript-required")));
  return { probable, signals, mount: emptyMount ?? null };
}

/**
 * Load a target document and its static stylesheet graph.
 *
 * @param {string} input file path, `file:` URL, or `http(s):` URL
 * @param {{ extraStylesheets?: string[], fetchImpl?: typeof fetch }} [options]
 *   `extraStylesheets` are file paths or URLs the caller explicitly supplies,
 *   including cross-origin ones. `fetchImpl` is the only network path.
 * @returns {Promise<TargetSnapshot>}
 */
export async function loadTarget(input, { extraStylesheets = [], fetchImpl = globalThis.fetch } = {}) {
  const raw = String(input);
  const diagnostics = [];
  const unavailable = [];
  const unsupportedFeatures = [];

  // ---- Target document -------------------------------------------------
  let kind;
  let identity;
  let targetUrl;
  let htmlText;
  if (/^https?:/i.test(raw)) {
    kind = "url";
    targetUrl = new URL(raw);
    targetUrl.hash = "";
    identity = targetUrl.href;
    const fetched = await fetchText(targetUrl, fetchImpl, targetUrl.origin);
    if (!fetched.ok) {
      throw new TargetLoadError(`Cannot load target ${identity}: ${fetched.message}`, {
        code: "TARGET_UNREADABLE",
        identity,
      });
    }
    htmlText = fetched.text;
  } else {
    kind = "file";
    const requested = /^file:/i.test(raw) ? fileURLToPath(raw) : path.resolve(raw);
    try {
      identity = await realpath(requested);
      htmlText = (await readFile(identity)).toString("utf8");
    } catch (error) {
      throw new TargetLoadError(`Cannot read target ${requested}: ${error.message}`, {
        code: "TARGET_UNREADABLE",
        identity: requested,
        cause: error,
      });
    }
    targetUrl = pathToFileURL(identity);
  }

  const bom = htmlText.charCodeAt(0) === 0xfeff;
  const html = bom ? htmlText.slice(1) : htmlText;
  const document = parse5.parse(html, { treeAdapter: adapter, sourceCodeLocationInfo: true });
  setDocumentSource(document, identity);
  const nodes = walkElements(document);

  const targetOrigin = kind === "url" ? targetUrl.origin : "file://";
  const root = kind === "url" ? targetUrl.origin : path.dirname(identity);
  const fileRoot = kind === "file" ? root : null;

  // ---- Effective base URL ------------------------------------------------
  let base = targetUrl;
  const baseElement = nodes.find((element) => element.name === "base" && getAttribute(element, "href") !== null);
  if (baseElement) {
    try {
      base = resolveReference(getAttribute(baseElement, "href"), targetUrl, fileRoot);
      diagnostics.push({
        severity: "notice",
        code: "base-href",
        message: `Relative references resolve against <base href> ${base.href}`,
        source: sourceOf(baseElement),
      });
    } catch {
      base = targetUrl;
    }
  }

  const targetInput = { raw, kind, identity, url: targetUrl.href, root, base: base.href, origin: targetOrigin, bom };

  // ---- Explicitly supplied stylesheets ----------------------------------
  const supplied = new Map();
  for (const entry of extraStylesheets) {
    const text = String(entry);
    const url = /^(https?|file):/i.test(text) ? new URL(text) : pathToFileURL(path.resolve(text));
    const described = describeUrl(url);
    if (!described) {
      throw new TargetLoadError(`Unsupported supplied stylesheet: ${text}`, { code: "STYLESHEET_UNAVAILABLE", identity: text });
    }
    if (!supplied.has(described.key)) {
      supplied.set(described.key, { raw: text, resource: described });
    }
  }

  // ---- Stylesheet graph ---------------------------------------------------
  const stylesheets = [];
  const loaded = new Map();
  const inProgress = new Set();
  let counter = 0;

  const sameOrigin = (resource) =>
    kind === "file" ? resource.kind === "file" : resource.kind === "http" && resource.url.origin === targetOrigin;

  const record = ({ href, resource, reason, status, message, referrer, referrerSpan, conditions, conditional, required, identity: unavailableIdentity }) => {
    const entry = {
      href,
      resolved: resource?.identity ?? unavailableIdentity ?? null,
      reason,
      status: status ?? null,
      referrer,
      conditional,
      conditions,
      source: referrerSpan,
    };
    unavailable.push(entry);
    if (required) {
      throw new TargetLoadError(`Required stylesheet ${href} is unavailable (${message ?? reason})`, {
        code: "STYLESHEET_UNAVAILABLE",
        identity: entry.resolved,
        referrer,
      });
    }
    diagnostics.push({
      severity: "warning",
      code: "stylesheet-unavailable",
      message: `Stylesheet ${href} was not loaded (${message ?? reason})${conditional ? "; it is conditional" : ""}`,
      source: referrerSpan,
    });
    return null;
  };

  const registerSheet = (model, meta) => {
    Object.assign(model, meta);
    for (const diagnostic of model.diagnostics) {
      diagnostics.push(diagnostic);
    }
    return model;
  };

  const followImports = async (sheet, sheetBase) => {
    for (const atRule of sheet.atRules) {
      if (atRule.name !== "import" || atRule.context.length > 0) {
        continue;
      }
      const parsed = parseImportParams(atRule.params);
      if (!parsed) {
        diagnostics.push({
          severity: "warning",
          code: "invalid-import",
          message: `Cannot read @import ${atRule.params}`,
          source: atRule.source,
        });
        continue;
      }
      const conditions = { media: parsed.media, supports: parsed.supports, layer: parsed.layer };
      const child = await loadExternal({
        href: parsed.href,
        resolveBase: sheetBase,
        kind: "import",
        referrer: sheet.id,
        referrerSpan: atRule.source,
        conditions,
        conditional: isConditional(conditions),
      });
      if (child) {
        sheet.imports.push(child.id);
      }
    }
  };

  /** Load an external sheet; returns the sheet, an existing duplicate, or null. */
  const loadExternal = async ({ href, resolveBase, kind: sheetKind, referrer, referrerSpan, conditions, conditional, resource: preResolved }) => {
    const noConditions = conditions ?? { media: null, supports: null, layer: null };
    let resource = preResolved ?? null;
    if (!resource) {
      let url;
      try {
        url = resolveReference(href, resolveBase, fileRoot);
      } catch {
        return record({ href, reason: "invalid-url", referrer, referrerSpan, conditions: noConditions, conditional, required: false });
      }
      resource = describeUrl(url);
      if (!resource) {
        return record({
          href,
          identity: url.href,
          reason: "unsupported-scheme",
          referrer,
          referrerSpan,
          conditions: noConditions,
          conditional,
          required: false,
        });
      }
    }

    if (inProgress.has(resource.key)) {
      diagnostics.push({
        severity: "notice",
        code: "import-cycle",
        message: `Skipped @import cycle back to ${resource.identity}`,
        source: referrerSpan,
      });
      return null;
    }
    if (loaded.has(resource.key)) {
      diagnostics.push({
        severity: "notice",
        code: "duplicate-stylesheet",
        message: `Stylesheet ${resource.identity} is referenced more than once and was loaded once`,
        source: referrerSpan,
      });
      return loaded.get(resource.key);
    }

    const isSupplied = supplied.has(resource.key) || sheetKind === "supplied";
    if (!isSupplied && !sameOrigin(resource)) {
      return record({
        href,
        resource,
        reason: "cross-origin",
        referrer,
        referrerSpan,
        conditions: noConditions,
        conditional,
        required: false,
      });
    }
    if (resource.kind === "file-host") {
      return record({
        href,
        resource,
        reason: "unsupported-scheme",
        referrer,
        referrerSpan,
        conditions: noConditions,
        conditional,
        required: false,
      });
    }
    if (stylesheets.length + inProgress.size >= MAX_STYLESHEETS) {
      throw new TargetLoadError(`Stylesheet graph exceeds ${MAX_STYLESHEETS} stylesheets`, {
        code: "STYLESHEET_LIMIT",
        identity: resource.identity,
        referrer,
      });
    }

    const required = !conditional;
    let text;
    let realPath = null;
    if (resource.kind === "file") {
      const unreadable = (error) =>
        record({
          href,
          resource,
          reason: error.code === "ENOENT" || error.code === "ENOTDIR" ? "not-found" : "read-error",
          message: error.message,
          referrer,
          referrerSpan,
          conditions: noConditions,
          conditional,
          required,
        });
      try {
        realPath = await realpath(resource.identity);
      } catch (error) {
        return unreadable(error);
      }
      // Containment: only an explicit --stylesheet may read a local file outside the
      // target root. Anything else is refused before its bytes are read.
      if (!isSupplied && !(kind === "file" && isWithin(root, realPath))) {
        return record({
          href,
          resource,
          reason: "outside-root",
          message: "outside the analysis root; supply it with --stylesheet to analyze it",
          referrer,
          referrerSpan,
          conditions: noConditions,
          conditional,
          required: false,
        });
      }
      try {
        text = (await readFile(realPath)).toString("utf8");
      } catch (error) {
        return unreadable(error);
      }
    } else {
      const fetched = await fetchText(resource.url, fetchImpl, resource.url.origin);
      if (!fetched.ok) {
        const offOrigin = fetched.reason === "cross-origin-redirect";
        return record({
          href,
          resource,
          reason: fetched.reason,
          status: fetched.status,
          message: fetched.message,
          referrer,
          referrerSpan,
          conditions: noConditions,
          conditional,
          required: required && !offOrigin,
        });
      }
      text = fetched.text;
    }

    const id = `css-${counter++}`;
    inProgress.add(resource.key);
    try {
      const model = parseStylesheet({ id, text, source: resource.identity });
      const withinRoot = resource.kind === "file" ? kind === "file" && isWithin(root, realPath) : kind === "url" && resource.url.origin === targetOrigin;
      const sheet = registerSheet(model, {
        kind: sheetKind,
        identity: resource.identity,
        realPath,
        href,
        resolved: resource.url.href,
        referrer,
        referrerSpan,
        conditions: noConditions,
        supplied: isSupplied,
        withinRoot,
        imports: [],
      });
      await followImports(sheet, resource.url);
      stylesheets.push(sheet);
      loaded.set(resource.key, sheet);
      return sheet;
    } finally {
      inProgress.delete(resource.key);
    }
  };

  let inlineCount = 0;
  for (const element of nodes) {
    if (element.name === "style") {
      const type = getAttribute(element, "type");
      if (!isCssType(type)) {
        diagnostics.push({
          severity: "notice",
          code: "stylesheet-skipped",
          message: `Ignored <style type="${type}">`,
          source: sourceOf(element),
        });
        continue;
      }
      const textNode = (element.children ?? []).find((child) => child.type === "text");
      const location = textNode?.sourceCodeLocation;
      // The HTML parser normalizes CRLF in text nodes; slice the raw source so
      // CSS offsets and columns match the file on disk.
      const text = location ? html.slice(location.startOffset, location.endOffset) : textContent(element);
      if (!textNode || text.trim() === "") {
        continue;
      }
      const id = `css-${counter++}`;
      const inlineIdentity = `${identity}#inline-${inlineCount++}`;
      const model = parseStylesheet({
        id,
        text,
        source: identity,
        offset: location ? { line: location.startLine, column: location.startCol, offset: location.startOffset } : null,
      });
      const media = getAttribute(element, "media");
      const conditions = { media: media && media.trim() !== "" ? media : null, supports: null, layer: null };
      const sheet = registerSheet(model, {
        kind: "inline",
        identity: inlineIdentity,
        realPath: null,
        href: null,
        resolved: null,
        referrer: null,
        referrerSpan: sourceOf(element),
        conditions,
        supplied: false,
        withinRoot: true,
        imports: [],
      });
      await followImports(sheet, base);
      stylesheets.push(sheet);
    } else if (element.name === "link") {
      const rel = (getAttribute(element, "rel") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      if (!rel.includes("stylesheet")) {
        continue;
      }
      const href = getAttribute(element, "href");
      const skip = (why) => {
        diagnostics.push({
          severity: "notice",
          code: "stylesheet-skipped",
          message: `Ignored <link rel="stylesheet" href="${href ?? ""}">: ${why}`,
          source: sourceOf(element),
        });
      };
      if (href === null || href.trim() === "") {
        skip("no href");
        continue;
      }
      if (rel.includes("alternate")) {
        skip("alternate stylesheets are not applied by default");
        continue;
      }
      if (getAttribute(element, "disabled") !== null) {
        skip("disabled");
        continue;
      }
      if (!isCssType(getAttribute(element, "type"))) {
        skip(`unsupported type ${getAttribute(element, "type")}`);
        continue;
      }
      const media = getAttribute(element, "media");
      const conditions = { media: media && media.trim() !== "" ? media : null, supports: null, layer: null };
      await loadExternal({
        href: href.trim(),
        resolveBase: base,
        kind: "link",
        referrer: null,
        referrerSpan: sourceOf(element),
        conditions,
        conditional: isConditional(conditions),
      });
    }
  }

  // Supplied stylesheets the document did not reference are still analyzed.
  for (const [key, entry] of supplied) {
    if (!loaded.has(key)) {
      await loadExternal({
        href: entry.raw,
        resource: entry.resource,
        kind: "supplied",
        referrer: null,
        referrerSpan: null,
        conditions: null,
        conditional: false,
      });
    }
  }

  // ---- Scripts and capabilities ------------------------------------------
  const resolveIdentity = (src) => {
    const url = resolveReference(src.trim(), base, fileRoot);
    return describeUrl(url)?.identity ?? url.href;
  };
  const scripts = nodes.filter((element) => element.name === "script").map((element) => describeScript(element, resolveIdentity));

  const shell = detectApplicationShell(document, scripts);
  if (shell.probable) {
    unsupportedFeatures.push({
      feature: "client-rendered-shell",
      source: shell.mount ? sourceOf(shell.mount) : null,
      impact: "The initial HTML looks like an application shell; DOM and styles created by JavaScript are not analyzed.",
    });
    diagnostics.push({
      severity: "warning",
      code: "application-shell",
      message: "Probable client-rendered application shell; runtime DOM and styles are absent from this analysis.",
      source: shell.mount ? sourceOf(shell.mount) : null,
    });
  }
  for (const element of nodes) {
    if (element.name === "template" && getAttribute(element, "shadowrootmode") !== null) {
      unsupportedFeatures.push({
        feature: "declarative-shadow-dom",
        source: sourceOf(element),
        impact: "Shadow root contents are not traversed; selectors and styles inside them are not analyzed.",
      });
    }
  }

  const capabilities = {
    staticDocument: true,
    runtimeDom: false,
    layout: false,
    applicationShell: { probable: shell.probable, signals: shell.signals },
    suppliedStylesheets: [...supplied.values()].map((entry) => entry.resource.identity),
    unavailableStylesheets: unavailable,
    unsupportedFeatures,
  };

  const styleAttributes = collectStyleAttributes(nodes, html, identity, diagnostics);

  return { input: targetInput, html, document, nodes, stylesheets, styleAttributes, scripts, capabilities, diagnostics };
}
