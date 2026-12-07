#!/usr/bin/env node

// Minimal MCP-compatible skill router server.
// Exposes two tools:
//   list_skills  — returns the compact index (tiny context cost)
//   get_skill    — returns instructions/resources or explicitly runs a bundled script
//
// Two modes of operation (auto-detected):
//   TTY (interactive):  human-friendly REPL — type "list", "get <name>", etc.
//   Pipe (MCP client):  JSON-RPC over stdin/stdout per MCP stdio transport spec.
//
// Usage (the root directory argument is required):
//   node mcp-server.js <rootDir>    # MCP mode when piped from a client,
//                                   # interactive REPL in a terminal
//
// <rootDir> is either the repository root (plugins/stuffbucket/...) or an
// installed/staged plugin root (router/..., plugin.json or
// .claude-plugin/plugin.json). See runtime-paths.js for the layout and
// containment rules.

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { spawnSync } = require("child_process");
const { TextDecoder } = require("util");
const Fuse = require("fuse.js");
const { createFuse, blendedSearch } = require("./search");
const {
  resolveCatalogLayout,
  resolveSkillManifestPath,
  resolveSkillResourcePath,
} = require("./runtime-paths");
const { ROUTING_POLICY } = require("../routing-policy");

// The catalog root is always explicit; there is no package-root or cwd guessing.
function startupFail(message) {
  process.stderr.write(`stuffbucket: ${message}\n`);
  process.exit(1);
}

let LAYOUT;
let PLUGIN_VERSION;
try {
  LAYOUT = resolveCatalogLayout(process.argv[2]);
  PLUGIN_VERSION = readPluginVersion(LAYOUT.pluginManifestPath);
} catch (err) {
  startupFail(err.message);
}

function readPluginVersion(manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (typeof manifest.version !== "string" || manifest.version === "") {
    throw new Error("Plugin manifest has no version");
  }
  return manifest.version;
}

const INDEX_PATH = LAYOUT.indexPath;
const NAMESPACE_CONFIG_ENV = "STUFFBUCKET_NAMESPACES";
const MAX_RESOURCE_BYTES = 1024 * 1024;
const SCRIPT_TIMEOUT_MS = 30_000;
const MAX_SCRIPT_OUTPUT_BYTES = 1024 * 1024;

// MCP BlobResourceContents uses base64 for binary resource data. Keep MIME
// detection local so the shipped server does not need another runtime package.
const RESOURCE_MIME_TYPES = new Map([
  [".avif", "image/avif"],
  [".bin", "application/octet-stream"],
  [".bmp", "image/bmp"],
  [".gif", "image/gif"],
  [".gz", "application/gzip"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".ogg", "audio/ogg"],
  [".otf", "font/otf"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".tar", "application/x-tar"],
  [".ttf", "font/ttf"],
  [".wasm", "application/wasm"],
  [".wav", "audio/wav"],
  [".webm", "video/webm"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".zip", "application/zip"],
]);

// --- Tool definitions (these are what go into the model's context) ---
// Keep the static definitions generator-readable. buildTools adds the enabled
// namespace choices without changing the documented two-tool contract.
const TOOLS = [
  {
    name: "list_skills",
    description: "Search enabled packaged skills by namespace and intent.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Keyword to filter skills by name, description, or tags. Omit to return all in the selected namespaces.",
        },
        namespaces: {
          type: "array",
          description:
            "Enabled namespace IDs to include as a union. Omit to search all enabled namespaces.",
          items: { type: "string" },
          uniqueItems: true,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_skill",
    description:
      "Load skill instructions, retrieve a bundled text or binary resource, or explicitly run a bundled script by globally unique name or namespace/name. Binary resources use an MCP embedded resource block with a base64 blob and MIME type when known.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description:
            "Skill name or qualified namespace/name, e.g. git-workflow-skill or general/git-workflow-skill.",
        },
        namespace: {
          type: "string",
          description: "Optional namespace used to disambiguate a skill name.",
        },
        resource: {
          type: "string",
          description:
            "Optional relative file under references/, scripts/, assets/, or templates/. Omit to load SKILL.md.",
        },
        execute: {
          type: "boolean",
          description:
            "Set true to execute the selected scripts/ resource. This is explicit and never implied by retrieval.",
          default: false,
        },
        scriptArgs: {
          type: "array",
          description:
            "Arguments passed verbatim to an explicitly executed script without shell interpolation.",
          items: { type: "string", maxLength: 4096 },
          maxItems: 32,
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
];

function buildTools() {
  const namespaces = NAMESPACE_CONFIGURATION.enabledInventory;
  const namespaceIds = [...NAMESPACE_CONFIGURATION.enabledIds];
  const namespaceSummary =
    namespaces
      .map((namespace) => `${namespace.id} (${namespace.count})`)
      .join(", ") || "none";
  const listProperties = { ...TOOLS[0].inputSchema.properties };
  const getProperties = { ...TOOLS[1].inputSchema.properties };

  if (namespaceIds.length > 0) {
    listProperties.namespaces = {
      ...listProperties.namespaces,
      items: {
        ...listProperties.namespaces.items,
        enum: namespaceIds,
      },
    };
    getProperties.namespace = {
      ...getProperties.namespace,
      enum: namespaceIds,
    };
  } else {
    delete listProperties.namespaces;
    delete getProperties.namespace;
  }

  return [
    {
      ...TOOLS[0],
      description:
        `${TOOLS[0].description} Enabled: ${namespaceSummary}. ` +
        "Omit arguments to browse all enabled skills.",
      inputSchema: {
        ...TOOLS[0].inputSchema,
        properties: listProperties,
      },
    },
    {
      ...TOOLS[1],
      inputSchema: {
        ...TOOLS[1].inputSchema,
        properties: getProperties,
      },
    },
  ];
}

// --- Load index ---
function loadIndex() {
  return JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
}

function getNamespaceInventory(index = loadIndex()) {
  const counts = new Map();
  for (const skill of index.skills || []) {
    const namespace = skill.namespace || "general";
    counts.set(namespace, (counts.get(namespace) || 0) + 1);
  }

  const definitions = Array.isArray(index.namespaces)
    ? index.namespaces
    : [{ id: "general", description: "General skills" }];
  return definitions
    .map((namespace) => ({
      id: namespace.id,
      description: namespace.description,
      count: counts.get(namespace.id) || 0,
    }))
    .filter((namespace) => namespace.count > 0);
}

function resolveNamespaceConfiguration(index = loadIndex()) {
  const inventory = getNamespaceInventory(index);
  const knownIds = new Set(inventory.map((namespace) => namespace.id));
  const raw = process.env[NAMESPACE_CONFIG_ENV];
  const normalized = raw?.trim().toLowerCase();
  let enabledIds;

  if (!normalized || normalized === "*" || normalized === "all") {
    enabledIds = new Set(knownIds);
  } else if (normalized === "none") {
    enabledIds = new Set();
  } else {
    enabledIds = new Set(
      normalized.split(/[\s,]+/).filter(Boolean),
    );
    const unknown = [...enabledIds].filter((id) => !knownIds.has(id));
    if (unknown.length > 0) {
      startupFail(
        `${NAMESPACE_CONFIG_ENV} contains unknown namespace${unknown.length === 1 ? "" : "s"}: ` +
          `${unknown.join(", ")}. Valid namespaces: ${[...knownIds].join(", ")}`,
      );
    }
  }

  return {
    inventory,
    enabledIds,
    enabledInventory: inventory.filter((namespace) =>
      enabledIds.has(namespace.id),
    ),
  };
}

const NAMESPACE_CONFIGURATION = resolveNamespaceConfiguration();

// --- Load semantic index (optional — enhances search when present) ---
const SEMANTIC_PATH = LAYOUT.semanticPath;

function loadSemanticIndex() {
  if (!fs.existsSync(SEMANTIC_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(SEMANTIC_PATH, "utf8"));
  } catch {
    return null;
  }
}

// --- Shared search (search.js) ---

let searcher = null;
let cachedSkills = null;
let semanticIdx = null;

function getSearcher() {
  const index = loadIndex();

  if (cachedSkills === index.skills && searcher)
    return { searcher, skills: cachedSkills };

  cachedSkills = index.skills;
  searcher = createFuse(cachedSkills, Fuse);
  semanticIdx = loadSemanticIndex();

  return { searcher, skills: cachedSkills };
}

function searchSkills(query, candidates) {
  const s = candidates
    ? createFuse(candidates, Fuse)
    : getSearcher().searcher;
  if (candidates && semanticIdx === null) semanticIdx = loadSemanticIndex();
  return blendedSearch(query, {
    fuse: s.fuse,
    items: s.items,
    semanticIdx,
    idField: "name",
  });
}

// Find the best fuzzy match for a skill name in get_skill.
// Returns { exact, matches[] } where matches are sorted by relevance.
function fuzzyFindSkill(skills, name) {
  const q = name.toLowerCase().trim();

  // 1. Exact match on qualified ID or globally unique name.
  const qualified = skills.find((s) => s.id === q);
  if (qualified) return { exact: qualified, matches: [qualified] };
  const exactMatches = skills.filter((s) => s.name === q);
  if (exactMatches.length === 1) {
    return { exact: exactMatches[0], matches: exactMatches };
  }
  if (exactMatches.length > 1) {
    return { exact: null, matches: exactMatches };
  }

  // 2. Prefix match (e.g., "file-management" → "file-management-skill")
  const prefixMatches = skills.filter(
    (s) => s.name.startsWith(q) || q.startsWith(s.name),
  );
  if (prefixMatches.length === 1)
    return { exact: prefixMatches[0], matches: prefixMatches };

  // 3. Fuse.js fuzzy search across the selected namespace candidates.
  const fuseResults = searchSkills(q, skills);
  if (fuseResults.length > 0) {
    // If the top result is clearly better (Fuse sorts by score), use it
    if (fuseResults.length === 1) {
      return { exact: fuseResults[0], matches: fuseResults };
    }
    // Check if there's a strong top match (name contains the query)
    if (fuseResults[0].name.includes(q) || q.includes(fuseResults[0].name)) {
      return { exact: fuseResults[0], matches: fuseResults };
    }
    return { exact: null, matches: fuseResults };
  }

  return { exact: null, matches: [] };
}

// --- Tool handlers ---

// Group skills by prefix family for the empty-query case.
// A "family root" is a skill whose name is the shared prefix of >=2 other skills
// (e.g. `tauri` is root for `tauri-architecture`, `tauri-bundling`, …).
// Returns markdown with families first, "Other" bucket last.
function groupByFamily(skills) {
  const byName = new Map(skills.map((s) => [s.name, s]));

  // First pass: figure out which first-segment prefixes have >=2 skills
  // (the root itself, if present, doesn't count toward the 2 — we want >=2 children OR root+2 children).
  const firstSegBuckets = new Map();
  for (const s of skills) {
    const seg = s.name.split("-")[0];
    if (!firstSegBuckets.has(seg)) firstSegBuckets.set(seg, []);
    firstSegBuckets.get(seg).push(s);
  }

  // A family qualifies if it has >=3 skills sharing the first segment,
  // OR has an explicit root skill (name === seg) plus >=2 others.
  const families = [];
  const claimed = new Set();
  for (const [seg, members] of firstSegBuckets.entries()) {
    const root = byName.get(seg);
    const nonRoot = members.filter((m) => m.name !== seg);
    if ((root && nonRoot.length >= 2) || members.length >= 3) {
      families.push({ seg, root, members });
      for (const m of members) claimed.add(m.name);
    }
  }

  // Sort families by size, largest first
  families.sort((a, b) => b.members.length - a.members.length);

  const other = skills.filter((s) => !claimed.has(s.name));

  const lines = [];
  const truncDesc = (d, n = 140) => {
    if (!d) return "";
    const oneLine = d.replace(/\s+/g, " ").trim();
    return oneLine.length > n ? oneLine.slice(0, n - 1) + "…" : oneLine;
  };

  for (const fam of families) {
    const { seg, root, members } = fam;
    const heading = root
      ? `## ${seg} (${members.length} skills, including root)`
      : `## ${seg} (${members.length} skills)`;
    lines.push(heading);

    // Sort members: root first, then alphabetically
    const sorted = [...members].sort((a, b) => {
      if (a.name === seg) return -1;
      if (b.name === seg) return 1;
      return a.name.localeCompare(b.name);
    });

    // Build indent depth: count hyphens beyond the root segment.
    // Examples (root = "tauri"):
    //   tauri                          -> depth 0
    //   tauri-architecture             -> depth 1
    //   tauri-architecture-ipc-internals -> depth 2 (if tauri-architecture exists as a member)
    const memberNames = new Set(sorted.map((m) => m.name));
    const depthFor = (name) => {
      if (name === seg) return 0;
      // Walk back through hyphenated prefixes and count intermediate members
      const parts = name.split("-");
      let depth = 1;
      // intermediate prefixes between root and this name
      for (let i = 2; i < parts.length; i++) {
        const prefix = parts.slice(0, i).join("-");
        if (memberNames.has(prefix)) depth++;
      }
      return depth;
    };

    for (const m of sorted) {
      const depth = depthFor(m.name);
      const indent = "  ".repeat(depth);
      lines.push(`${indent}- \`${m.name}\` — ${truncDesc(m.description)}`);
    }
    lines.push("");
  }

  if (other.length > 0) {
    lines.push(`## Other (${other.length} skills)`);
    other.sort((a, b) => a.name.localeCompare(b.name));
    for (const s of other) {
      lines.push(`- \`${s.name}\` — ${truncDesc(s.description)}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function namespaceError(message, inventory, label = "Valid namespaces") {
  const choices = inventory
    .map(
      (namespace) =>
        `${namespace.id} (${namespace.count}) — ${namespace.description}`,
    )
    .join("; ");
  return {
    content: [
      {
        type: "text",
        text: `${message} ${label}: ${choices || "none"}.`,
      },
    ],
    isError: true,
  };
}

function selectNamespaces(index, rawNamespaces) {
  const inventory = NAMESPACE_CONFIGURATION.inventory;
  const enabledInventory = NAMESPACE_CONFIGURATION.enabledInventory;
  const enabledIds = NAMESPACE_CONFIGURATION.enabledIds;
  const enabledSkills = index.skills.filter((skill) =>
    enabledIds.has(skill.namespace || "general"),
  );

  if (rawNamespaces === undefined || rawNamespaces === null) {
    return { inventory: enabledInventory, selected: null, skills: enabledSkills };
  }

  const values = Array.isArray(rawNamespaces)
    ? rawNamespaces
    : typeof rawNamespaces === "string"
      ? rawNamespaces.split(/[\s,]+/)
      : null;
  if (!values || values.some((value) => typeof value !== "string")) {
    return {
      error: namespaceError(
        "namespaces must be an array of strings.",
        enabledInventory,
        "Enabled namespaces",
      ),
    };
  }

  const selected = new Set(
    values.map((value) => value.trim().toLowerCase()).filter(Boolean),
  );
  if (selected.size === 0) {
    return { inventory: enabledInventory, selected: null, skills: enabledSkills };
  }

  const known = new Set(inventory.map((namespace) => namespace.id));
  const unknown = [...selected].filter((namespace) => !known.has(namespace));
  if (unknown.length > 0) {
    return {
      error: namespaceError(
        `Unknown namespace${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}.`,
        inventory,
      ),
    };
  }

  const disabled = [...selected].filter(
    (namespace) => !enabledIds.has(namespace),
  );
  if (disabled.length > 0) {
    return {
      error: namespaceError(
        `Namespace${disabled.length === 1 ? "" : "s"} disabled by ${NAMESPACE_CONFIG_ENV}: ${disabled.join(", ")}.`,
        enabledInventory,
        "Enabled namespaces",
      ),
    };
  }

  return {
    inventory: enabledInventory,
    selected,
    skills: enabledSkills.filter((skill) =>
      selected.has(skill.namespace || "general"),
    ),
  };
}

function explicitlyNamesSkill(query, skill) {
  const queryTokens = query.toLowerCase().match(/[a-z0-9]+/g) || [];
  const skillTokens = skill.name.split("-");
  if (skill.name.endsWith("-mode")) {
    return queryTokens.includes(skillTokens[0]);
  }
  return skillTokens.every((token) => queryTokens.includes(token));
}

function handleListSkills(params) {
  const query = params && params.query;
  if (query !== undefined && typeof query !== "string") {
    return {
      content: [{ type: "text", text: "query must be a string." }],
      isError: true,
    };
  }

  const index = loadIndex();
  const selection = selectNamespaces(index, params && params.namespaces);
  if (selection.error) return selection.error;
  const explicitMatches = query
    ? selection.skills.filter(
        (skill) =>
          skill.routing === "explicit" && explicitlyNamesSkill(query, skill),
      )
    : [];
  const candidates = query
    ? selection.skills.filter(
        (skill) =>
          skill.routing !== "explicit" || explicitMatches.includes(skill),
      )
    : selection.skills;
  const rankedSkills = searchSkills(query, candidates);
  const explicitIds = new Set(explicitMatches.map((skill) => skill.id));
  const skills = [
    ...explicitMatches,
    ...rankedSkills.filter((skill) => !explicitIds.has(skill.id)),
  ];

  // Empty-query path: grouped markdown by family.
  if (!query) {
    const grouped =
      skills.length > 0
        ? groupByFamily(skills)
        : `No Stuffbucket namespaces are enabled. Set ${NAMESPACE_CONFIG_ENV} to * or a namespace ID.`;
    return {
      content: [
        {
          type: "text",
          text: grouped,
        },
      ],
    };
  }

  // Query path: existing JSON shape (unchanged).
  const summaries = skills.map((s) => ({
    id: s.id || `${s.namespace || "general"}/${s.name}`,
    name: s.name,
    namespace: s.namespace || "general",
    description: s.description,
    tags: s.tags,
  }));

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(summaries, null, 2),
      },
    ],
  };
}

// Build a markdown "Related skills" footer for get_skill responses.
// Uses blendedSearch with the loaded skill's name + description as the query,
// excludes the skill itself, and returns the top 5 as markdown bullets.
function buildRelatedFooter(skill) {
  try {
    const query = `${skill.name} ${skill.description || ""}`.trim();
    if (!query) return "";

    const namespace = skill.namespace || "general";
    const includeExplicit = skill.routing === "explicit";
    const candidates = loadIndex().skills.filter(
      (candidate) =>
        (candidate.namespace || "general") === namespace &&
        (includeExplicit || candidate.routing !== "explicit"),
    );
    const family = skill.name.split("-")[0];
    const familyCandidates = candidates.filter(
      (candidate) =>
        candidate.name === family || candidate.name.startsWith(`${family}-`),
    );
    const relatedCandidates =
      familyCandidates.length > 1 ? familyCandidates : candidates;
    const results = searchSkills(query, relatedCandidates).filter(
      (candidate) => candidate.id !== skill.id,
    );
    const top = results.slice(0, 5);
    if (top.length === 0) return "";

    const trunc = (d, n = 100) => {
      if (!d) return "";
      const oneLine = d.replace(/\s+/g, " ").trim();
      return oneLine.length > n ? oneLine.slice(0, n - 1) + "…" : oneLine;
    };

    const lines = ["", "---", "", "## Related skills", ""];
    for (const s of top) {
      lines.push(`- \`${s.name}\` — ${trunc(s.description)}`);
    }
    lines.push("");
    return "\n" + lines.join("\n");
  } catch {
    return "";
  }
}

function readSkillResource(resourcePath) {
  const stat = fs.statSync(resourcePath);
  if (stat.size > MAX_RESOURCE_BYTES) {
    throw new Error(
      `Resource is ${stat.size} bytes; maximum retrievable size is ${MAX_RESOURCE_BYTES} bytes`,
    );
  }

  const bytes = fs.readFileSync(resourcePath);
  const mimeType = RESOURCE_MIME_TYPES.get(
    path.extname(resourcePath).toLowerCase(),
  );
  if (!mimeType) {
    try {
      return {
        text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      };
    } catch {
      // An unknown extension can still hold binary data. BlobResourceContents
      // permits omitting mimeType when it cannot be inferred safely.
    }
  }

  return {
    blob: bytes.toString("base64"),
    ...(mimeType ? { mimeType } : {}),
  };
}

function skillResourceUri(skill, resourceName) {
  const segments = [
    skill.namespace || "general",
    skill.name,
    ...resourceName.split("/"),
  ];
  return `stuffbucket://skills/${segments.map(encodeURIComponent).join("/")}`;
}

function scriptCommand(resourcePath) {
  switch (path.extname(resourcePath).toLowerCase()) {
    case ".sh":
    case ".bash":
      return { command: "sh", prefixArgs: [resourcePath] };
    case ".js":
    case ".cjs":
    case ".mjs":
      return { command: process.execPath, prefixArgs: [resourcePath] };
    case ".py":
      return { command: "python3", prefixArgs: [resourcePath] };
    default:
      throw new Error(
        "Executable skill resources must use .sh, .bash, .js, .cjs, .mjs, or .py",
      );
  }
}

function executeSkillScript(skill, resourceName, resourcePath, scriptArgs) {
  if (!resourceName.startsWith("scripts/")) {
    throw new Error("Only resources under scripts/ can be executed");
  }
  const invocation = scriptCommand(resourcePath);
  const skillDir = path.dirname(resolveSkillManifestPath(LAYOUT, skill.path));
  const result = spawnSync(
    invocation.command,
    [...invocation.prefixArgs, ...scriptArgs],
    {
      cwd: skillDir,
      encoding: "utf8",
      shell: false,
      timeout: SCRIPT_TIMEOUT_MS,
      maxBuffer: MAX_SCRIPT_OUTPUT_BYTES,
    },
  );

  const execution = {
    skill: skill.name,
    script: resourceName,
    exitCode: result.status,
    signal: result.signal,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    timedOut: result.error?.code === "ETIMEDOUT",
  };
  if (result.error) execution.error = result.error.message;
  return {
    content: [{ type: "text", text: JSON.stringify(execution, null, 2) }],
    ...(result.error || result.status !== 0 ? { isError: true } : {}),
  };
}

function validateGetSkillResourceParams(params) {
  if (
    params.resource !== undefined &&
    (typeof params.resource !== "string" || !params.resource.trim())
  ) {
    return "resource must be a non-empty string.";
  }
  if (params.execute !== undefined && typeof params.execute !== "boolean") {
    return "execute must be a boolean.";
  }
  if (params.execute && params.resource === undefined) {
    return "execute requires a scripts/ resource.";
  }
  if (params.scriptArgs !== undefined) {
    if (!params.execute) return "scriptArgs requires execute: true.";
    if (
      !Array.isArray(params.scriptArgs) ||
      params.scriptArgs.length > 32 ||
      params.scriptArgs.some(
        (arg) =>
          typeof arg !== "string" || arg.length > 4096 || arg.includes("\0"),
      )
    ) {
      return "scriptArgs must be an array of at most 32 strings, each at most 4096 characters and without NUL bytes.";
    }
  }
  return null;
}

function handleGetSkill(params) {
  if (!params || typeof params.name !== "string" || !params.name.trim()) {
    return {
      content: [{ type: "text", text: "Error: name parameter is required." }],
      isError: true,
    };
  }
  const resourceParamError = validateGetSkillResourceParams(params);
  if (resourceParamError) {
    return {
      content: [{ type: "text", text: resourceParamError }],
      isError: true,
    };
  }

  const index = loadIndex();
  let requestedName = params.name.trim().toLowerCase();
  let requestedNamespace = params.namespace;
  if (
    requestedNamespace !== undefined &&
    (typeof requestedNamespace !== "string" || !requestedNamespace.trim())
  ) {
    return {
      content: [{ type: "text", text: "namespace must be a non-empty string." }],
      isError: true,
    };
  }
  if (requestedNamespace) {
    requestedNamespace = requestedNamespace.trim().toLowerCase();
  }

  if (requestedName.includes("/")) {
    const parts = requestedName.split("/");
    if (parts.length !== 2 || parts.some((part) => !part)) {
      return {
        content: [
          {
            type: "text",
            text: "Qualified skill names must use namespace/name.",
          },
        ],
        isError: true,
      };
    }
    if (requestedNamespace && requestedNamespace !== parts[0]) {
      return {
        content: [
          {
            type: "text",
            text: `Conflicting namespaces: "${requestedNamespace}" and "${parts[0]}".`,
          },
        ],
        isError: true,
      };
    }
    [requestedNamespace, requestedName] = parts;
  }

  if (NAMESPACE_CONFIGURATION.enabledIds.size === 0) {
    return {
      content: [
        {
          type: "text",
          text: `No Stuffbucket namespaces are enabled. Set ${NAMESPACE_CONFIG_ENV} to * or a namespace ID.`,
        },
      ],
      isError: true,
    };
  }

  if (!requestedNamespace) {
    const exactCandidate = index.skills.find(
      (skill) => skill.name === requestedName,
    );
    const candidateNamespace = exactCandidate?.namespace || "general";
    if (
      exactCandidate &&
      !NAMESPACE_CONFIGURATION.enabledIds.has(candidateNamespace)
    ) {
      return namespaceError(
        `Namespace disabled by ${NAMESPACE_CONFIG_ENV}: ${candidateNamespace}.`,
        NAMESPACE_CONFIGURATION.enabledInventory,
        "Enabled namespaces",
      );
    }
  }

  const selection = selectNamespaces(
    index,
    requestedNamespace ? [requestedNamespace] : undefined,
  );
  if (selection.error) return selection.error;
  const { exact, matches } = fuzzyFindSkill(
    selection.skills,
    requestedName,
  );

  if (exact) {
    // If the request was fuzzy rather than an exact name or qualified ID,
    // make the selected catalog identity explicit.
    const normalizedInput = params.name.toLowerCase().trim();
    const exactId = exact.id || `${exact.namespace || "general"}/${exact.name}`;
    const resolved =
      normalizedInput !== exact.name && normalizedInput !== exactId
        ? `Resolved "${params.name}" → ${exactId}\n\n`
        : "";

    if (params.resource !== undefined) {
      const resourceName = params.resource.trim();
      try {
        const resourcePath = resolveSkillResourcePath(
          LAYOUT,
          exact.path,
          resourceName,
        );
        if (params.execute) {
          return executeSkillScript(
            exact,
            resourceName,
            resourcePath,
            params.scriptArgs || [],
          );
        }
        const resource = readSkillResource(resourcePath);
        if (resource.text !== undefined) {
          return {
            content: [{ type: "text", text: resolved + resource.text }],
          };
        }

        const content = [];
        if (resolved) {
          content.push({ type: "text", text: resolved.trimEnd() });
        }
        content.push({
          type: "resource",
          resource: {
            uri: skillResourceUri(exact, resourceName),
            ...resource,
          },
        });
        return { content };
      } catch (err) {
        return {
          content: [
            {
              type: "text",
              text: `Cannot ${params.execute ? "execute" : "load"} resource "${resourceName}" from skill "${exact.name}": ${err.message}`,
            },
          ],
          isError: true,
        };
      }
    }

    let content;
    try {
      content = fs.readFileSync(
        resolveSkillManifestPath(LAYOUT, exact.path),
        "utf8",
      );
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Cannot load skill "${exact.name}": ${err.message}`,
          },
        ],
        isError: true,
      };
    }

    // Build a "Related skills" footer with top-5 siblings by blended search
    // against (name + description). Falls back to Fuse-only when no semantic idx.
    const relatedFooter = buildRelatedFooter(exact);

    return {
      content: [{ type: "text", text: resolved + content + relatedFooter }],
    };
  }

  // No exact match — provide suggestions
  if (matches.length > 0) {
    const suggestions = matches
      .slice(0, 3)
      .map(
        (skill) =>
          `  ${skill.id || `${skill.namespace || "general"}/${skill.name}`}: ${skill.description}`,
      )
      .join("\n");
    return {
      content: [
        {
          type: "text",
          text: `No exact match for "${params.name}". Did you mean:\n${suggestions}\n\nCall get_skill with one of these names.`,
        },
      ],
      isError: true,
    };
  }

  const available = selection.skills
    .map((skill) => skill.id || `${skill.namespace || "general"}/${skill.name}`)
    .join(", ");
  return {
    content: [
      {
        type: "text",
        text: `Skill "${params.name}" not found. Available: ${available}`,
      },
    ],
    isError: true,
  };
}

// --- MCP stdio transport ---
function handleRequest(request) {
  const { method, params, id } = request;

  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: "skill-router",
            version: PLUGIN_VERSION,
          },
          instructions: ROUTING_POLICY,
        },
      };

    case "notifications/initialized":
      return null;

    case "ping":
      return { jsonrpc: "2.0", id, result: {} };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: buildTools() },
      };

    case "tools/call": {
      const toolName = params && params.name;
      const toolArgs = (params && params.arguments) || {};
      let result;

      if (toolName === "list_skills") {
        result = handleListSkills(toolArgs);
      } else if (toolName === "get_skill") {
        result = handleGetSkill(toolArgs);
      } else {
        result = {
          content: [{ type: "text", text: `Unknown tool: ${toolName}` }],
          isError: true,
        };
      }

      return { jsonrpc: "2.0", id, result };
    }

    default:
      // Ignore unknown notifications (no id), error on unknown requests
      if (id === undefined || id === null) return null;
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
  }
}

// --- Main loop ---

if (process.stdin.isTTY) {
  // Interactive REPL mode — synthesize JSON-RPC from human-friendly commands
  startRepl();
} else {
  // MCP stdio transport — raw JSON-RPC over stdin/stdout
  startMcpTransport();
}

function startMcpTransport() {
  const rl = readline.createInterface({ input: process.stdin });

  rl.on("line", (line) => {
    try {
      const request = JSON.parse(line);
      const response = handleRequest(request);
      if (response) {
        process.stdout.write(JSON.stringify(response) + "\n");
      }
    } catch (err) {
      const errorResponse = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: " + err.message },
      };
      process.stdout.write(JSON.stringify(errorResponse) + "\n");
    }
  });
}

function startRepl() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "skill-router> ",
  });

  console.log("skill-router interactive mode");
  console.log("Commands:");
  console.log("  list [query]        List skills, optionally filtered");
  console.log("  get <name>          Load a skill by name (fuzzy matching)");
  console.log("  tools               Show available MCP tool definitions");
  console.log("  help                Show this help");
  console.log("  quit                Exit");
  console.log("");

  rl.prompt();

  rl.on("line", (line) => {
    const input = line.trim();
    if (!input) {
      rl.prompt();
      return;
    }

    const [cmd, ...rest] = input.split(/\s+/);
    const arg = rest.join(" ");

    switch (cmd.toLowerCase()) {
      case "list":
      case "ls": {
        const result = handleListSkills(arg ? { query: arg } : {});
        printResult(result);
        break;
      }

      case "get":
      case "load": {
        if (!arg) {
          console.log("Usage: get <skill-name>\n");
          break;
        }
        const result = handleGetSkill({ name: arg });
        printResult(result);
        break;
      }

      case "tools": {
        for (const tool of buildTools()) {
          console.log(`  ${tool.name}`);
          console.log(`    ${tool.description}`);
          const params = Object.keys(tool.inputSchema.properties || {});
          if (params.length) {
            console.log(`    params: ${params.join(", ")}`);
          }
        }
        console.log("");
        break;
      }

      case "help":
      case "?": {
        console.log("  list [query]        List skills, optionally filtered");
        console.log(
          "  get <name>          Load a skill by name (fuzzy matching)",
        );
        console.log(
          "  tools               Show available MCP tool definitions",
        );
        console.log("  help                Show this help");
        console.log("  quit                Exit");
        console.log("");
        break;
      }

      case "quit":
      case "exit":
      case "q": {
        rl.close();
        return;
      }

      default: {
        // Treat bare input as a fuzzy get_skill attempt
        const result = handleGetSkill({ name: input });
        printResult(result);
        break;
      }
    }

    rl.prompt();
  });

  rl.on("close", () => {
    process.exit(0);
  });
}

function printResult(result) {
  if (!result || !result.content) return;
  for (const item of result.content) {
    if (item.type === "text") {
      console.log(item.text);
    }
  }
  if (result.isError) {
    console.log("");
  }
  console.log("");
}
