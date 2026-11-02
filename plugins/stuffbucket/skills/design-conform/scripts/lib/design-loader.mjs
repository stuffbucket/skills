import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile as fsReadFile } from "node:fs/promises";
import path from "node:path";
import { URL } from "node:url";

import Ajv from "ajv";

import { parseStylesheet } from "./css-model.mjs";

/**
 * Design contract loader.
 *
 * Reads a `.design-conform.json` contract, validates it against the strict
 * version-1 schema, loads its canonical CSS sources as inert text (nothing is
 * ever executed), reports source-authority problems per domain, and returns an
 * immutable DesignSnapshot with a SHA-256 content fingerprint.
 *
 * @typedef {"color" | "typography"} DesignDomain
 * @typedef {"light" | "dark"} DesignTheme
 *
 * @typedef {object} DesignDiagnostic
 * @property {"error" | "warning"} severity
 * @property {DesignDomain | "contract"} domain
 * @property {DesignTheme | null} theme
 * @property {string} code
 * @property {string} message
 * @property {string[]} sourceIds
 *
 * @typedef {object} DesignSource
 * @property {string} id
 * @property {"canonical" | "generated" | "supplemental"} role
 * @property {"css" | "inline"} type
 * @property {string | null} path Absolute path (css sources) or null (inline).
 * @property {DesignDomain[]} domains
 * @property {DesignTheme[]} themes
 * @property {"loaded" | "unreadable"} status
 * @property {string | null} text CSS text (BOM stripped) for loaded css sources.
 * @property {string | null} sha256 "sha256:<hex>" of the raw bytes for loaded css sources.
 * @property {Record<string, string> | null} tokens Direct values for inline sources.
 * @property {string | null} error Read failure code for unreadable sources.
 * @property {{ message: string, line: number | null, column: number | null } | null} parseError
 *   CSS syntax error for a loaded css source that cannot be parsed; such a
 *   canonical source blocks the domains it covers.
 *
 * @typedef {object} DomainAuthority
 * @property {"canonical" | "blocked" | "not-configured"} status
 * @property {string[]} sourceIds Canonical sources covering the domain and theme.
 *
 * @typedef {object} DesignSnapshot
 * @property {"conformance" | "discovery"} mode
 * @property {string | null} name
 * @property {string | null} source Absolute path of the contract.
 * @property {string | null} fingerprint "sha256:<hex>", null in discovery mode.
 * @property {{ name: DesignTheme, authority: Record<DesignDomain, DomainAuthority> }[]} themes
 * @property {DesignSource[]} sources
 * @property {{ color: string[], typography: string[] }} tokenPatterns
 * @property {{ status: "canonical" | "blocked" | "not-configured", families: string[] }} typography
 * @property {DesignComponent[]} components
 * @property {Partial<Record<DesignTheme, string[]>>} themeSelectors Selectors that apply
 *   at the root element in one scheme (e.g. `:root[data-theme="dark"]`); `{}` when absent.
 * @property {DesignDiagnostic[]} diagnostics
 *
 * @typedef {object} DesignComponent A reviewed component mapping. Only the
 *   optional `allowedElements` and `requires` fields can produce project
 *   component findings; nothing is inferred from `name` or `selector`.
 * @property {string} name
 * @property {string} selector CSS selector matched against the target DOM.
 * @property {string[]} [allowedElements] Element names a matched node may use.
 * @property {"accessible-name"[]} [requires] Semantic requirements for matched nodes.
 */

export const DESIGN_DOMAINS = Object.freeze(["color", "typography"]);
export const DEFAULT_THEMES = Object.freeze(["light"]);

const schema = JSON.parse(
  readFileSync(new URL("./design-contract.schema.json", import.meta.url), "utf8"),
);
const validateContract = new Ajv({ allErrors: true, strict: true }).compile(schema);

/** Thrown when the contract cannot be parsed or fails schema validation. */
export class DesignContractError extends Error {
  constructor(message, errors = []) {
    super(message);
    this.name = "DesignContractError";
    this.code = "DESIGN_CONTRACT_INVALID";
    this.errors = errors;
  }
}

/** UTF-8 text with any leading byte-order mark removed. */
function decodeUtf8(bytes) {
  const text = Buffer.from(bytes).toString("utf8");
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function sha256(...chunks) {
  const hash = createHash("sha256");
  for (const chunk of chunks) hash.update(chunk);
  return `sha256:${hash.digest("hex")}`;
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** JSON with object keys sorted, so formatting and key order never change the fingerprint. */
function normalizeJson(value) {
  if (Array.isArray(value)) return `[${value.map(normalizeJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${normalizeJson(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

function describeSchemaError(error) {
  const where = error.instancePath || "/";
  const extra = error.params?.additionalProperty ? ` "${error.params.additionalProperty}"` : "";
  return `${where} ${error.message}${extra}`;
}

function parseContract(filePath, bytes) {
  let contract;
  try {
    contract = JSON.parse(decodeUtf8(bytes));
  } catch (cause) {
    throw new DesignContractError(`Invalid design contract ${filePath}: not valid JSON (${cause.message})`);
  }
  if (!validateContract(contract)) {
    const errors = validateContract.errors.map((error) => ({ ...error }));
    throw new DesignContractError(
      `Invalid design contract ${filePath}: ${errors.map(describeSchemaError).join("; ")}`,
      errors,
    );
  }
  return contract;
}

async function loadSource(declared, contractDir, readFile) {
  const source = {
    id: declared.id,
    role: declared.role,
    type: declared.type,
    path: null,
    domains: declared.domains,
    themes: null,
    status: "loaded",
    text: null,
    sha256: null,
    tokens: declared.type === "inline" ? declared.tokens : null,
    error: null,
    parseError: null,
  };
  let bytes = null;
  if (declared.type === "css") {
    source.path = path.resolve(contractDir, declared.path);
    try {
      bytes = Buffer.from(await readFile(source.path));
      source.text = decodeUtf8(bytes);
      source.sha256 = sha256(bytes);
    } catch (cause) {
      source.status = "unreadable";
      source.error = cause.code ?? cause.message;
    }
  }
  if (source.text !== null) {
    const sheet = parseStylesheet({ id: declared.id, text: source.text, source: source.path });
    if (!sheet.parsed) {
      const [diagnostic] = sheet.diagnostics;
      source.parseError = {
        message: diagnostic?.message ?? "CSS syntax error",
        line: diagnostic?.source?.start.line ?? null,
        column: diagnostic?.source?.start.column ?? null,
      };
    }
  }
  return { source, bytes };
}

function coveringSources(role, domain, theme, sources) {
  return sources.filter(
    (source) => source.role === role && source.domains.includes(domain) && source.themes.includes(theme),
  );
}

function authorityFor(canonical, supplemental) {
  const sourceIds = canonical.map((source) => source.id);
  if (canonical.length === 0) return { status: "not-configured", sourceIds };
  const open =
    canonical.length > 1 ||
    supplemental.length > 0 ||
    canonical.some((source) => source.status === "unreadable" || source.parseError !== null);
  return { status: open ? "blocked" : "canonical", sourceIds };
}

/**
 * @param {string} filePath Path to `.design-conform.json`.
 * @param {{ readFile?: (path: string) => Promise<Buffer | string> }} [options]
 * @returns {Promise<DesignSnapshot>}
 * @throws {DesignContractError} when the contract is unparseable or violates the schema.
 *   Source-authority problems never throw; they are reported in `diagnostics`.
 */
export async function loadDesignContract(filePath, { readFile = fsReadFile } = {}) {
  const contractPath = path.resolve(filePath);
  const contract = parseContract(contractPath, await readFile(contractPath));
  const contractDir = path.dirname(contractPath);
  const themeNames = contract.themes ?? [...DEFAULT_THEMES];
  /** @type {DesignDiagnostic[]} */
  const diagnostics = [];

  const loaded = await Promise.all(contract.sources.map((declared) => loadSource(declared, contractDir, readFile)));
  const sources = loaded.map(({ source }, index) => {
    const declaredThemes = contract.sources[index].themes ?? themeNames;
    for (const theme of declaredThemes.filter((name) => !themeNames.includes(name))) {
      diagnostics.push({
        severity: "error",
        domain: "contract",
        theme,
        code: "undeclared-theme",
        message: `Source "${source.id}" targets theme "${theme}", which the contract does not declare`,
        sourceIds: [source.id],
      });
    }
    return { ...source, themes: declaredThemes.filter((name) => themeNames.includes(name)) };
  });

  const seen = new Set();
  for (const { id } of sources) {
    if (seen.has(id)) {
      diagnostics.push({
        severity: "error",
        domain: "contract",
        theme: null,
        code: "duplicate-source-id",
        message: `Source id "${id}" is declared more than once`,
        sourceIds: [id],
      });
    }
    seen.add(id);
  }

  for (const source of sources.filter((candidate) => candidate.status === "unreadable")) {
    const canonical = source.role === "canonical";
    for (const domain of source.domains) {
      diagnostics.push({
        severity: canonical ? "error" : "warning",
        domain,
        theme: null,
        code: "source-unreadable",
        message: `${source.role} source "${source.id}" could not be read (${source.error})`,
        sourceIds: [source.id],
      });
    }
  }

  for (const source of sources.filter((candidate) => candidate.parseError !== null)) {
    const canonical = source.role === "canonical";
    const { message, line, column } = source.parseError;
    for (const domain of source.domains) {
      diagnostics.push({
        severity: canonical ? "error" : "warning",
        domain,
        theme: null,
        code: "source-unparseable",
        message: `${source.role} source "${source.id}" is not valid CSS at ${line ?? "?"}:${column ?? "?"} (${message})`,
        sourceIds: [source.id],
      });
    }
  }

  const authorityByTheme = new Map(themeNames.map((name) => [name, {}]));
  for (const domain of DESIGN_DOMAINS) {
    for (const name of themeNames) {
      const canonical = coveringSources("canonical", domain, name, sources);
      // Version 1 has no namespace semantics: supplemental sources must be disjoint from
      // canonical sources by domain and theme.
      const supplemental = canonical.length > 0 ? coveringSources("supplemental", domain, name, sources) : [];
      const authority = authorityFor(canonical, supplemental);
      authorityByTheme.get(name)[domain] = authority;
      if (supplemental.length > 0) {
        diagnostics.push({
          severity: "error",
          domain,
          theme: name,
          code: "supplemental-overlap",
          message: `Supplemental sources overlap canonical ${domain} authority for the ${name} theme: ${supplemental.map((source) => source.id).join(", ")}`,
          sourceIds: [...authority.sourceIds, ...supplemental.map((source) => source.id)],
        });
      }
      if (authority.sourceIds.length > 1) {
        diagnostics.push({
          severity: "error",
          domain,
          theme: name,
          code: "duplicate-authority",
          message: `Multiple canonical sources define ${domain} for the ${name} theme: ${authority.sourceIds.join(", ")}`,
          sourceIds: authority.sourceIds,
        });
      }
    }
  }
  const themes = themeNames.map((name) => ({ name, authority: authorityByTheme.get(name) }));

  const families = contract.typography?.families ?? [];
  const typographyStatuses = themes.map((theme) => theme.authority.typography.status);
  let typographyStatus = "not-configured";
  if (typographyStatuses.includes("blocked")) typographyStatus = "blocked";
  else if (typographyStatuses.includes("canonical") || families.length > 0) typographyStatus = "canonical";

  // Fingerprint = normalized contract JSON + the bytes of every canonical CSS source.
  const fingerprintInput = ["design-conform-contract-v1\0", normalizeJson(contract)];
  loaded.forEach(({ source, bytes }) => {
    if (source.role === "canonical" && source.type === "css") {
      fingerprintInput.push(`\0${source.id}\0`, bytes ?? "unreadable");
    }
  });
  const fingerprint = sha256(...fingerprintInput);

  return deepFreeze({
    mode: "conformance",
    name: contract.name,
    source: contractPath,
    fingerprint,
    themes,
    sources,
    tokenPatterns: {
      color: contract.tokenPatterns?.color ?? [],
      typography: contract.tokenPatterns?.typography ?? [],
    },
    typography: { status: typographyStatus, families },
    components: contract.components ?? [],
    themeSelectors: contract.themeSelectors ?? {},
    diagnostics,
  });
}

/**
 * Snapshot used when no design contract is supplied. It carries no canonical
 * policy, so analyzers can only inventory and never issue off-design verdicts.
 * @returns {DesignSnapshot}
 */
export function createDiscoveryDesign() {
  return deepFreeze({
    mode: "discovery",
    name: null,
    source: null,
    fingerprint: null,
    themes: [],
    sources: [],
    tokenPatterns: { color: [], typography: [] },
    typography: { status: "not-configured", families: [] },
    components: [],
    themeSelectors: {},
    diagnostics: [],
  });
}
