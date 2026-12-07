import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFile as fsReadFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  createDiscoveryDesign,
  loadDesignContract,
} from "../../plugins/stuffbucket/catalog/design-conform/scripts/lib/design-loader.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const designDir = path.join(here, "fixtures", "design");
const validContract = path.join(designDir, "valid", ".design-conform.json");
const validTokens = path.join(designDir, "valid", "tokens.css");
const invalid = (name) => path.join(designDir, "invalid", name);

test("loads canonical CSS sources and returns a stable SHA-256 fingerprint", async () => {
  const first = await loadDesignContract(validContract);
  const second = await loadDesignContract(validContract);

  assert.equal(first.mode, "conformance");
  assert.equal(first.name, "Fixture Design");
  assert.equal(first.source, validContract);
  assert.match(first.fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.equal(first.fingerprint, second.fingerprint);
  assert.deepEqual(first.diagnostics, []);
  assert.deepEqual(first.themes.map((theme) => theme.name), ["light", "dark"]);

  assert.deepEqual(
    first.sources.map(({ id, role, type, path: sourcePath, domains, themes }) => ({
      id,
      role,
      type,
      path: sourcePath,
      domains,
      themes,
    })),
    [
      {
        id: "core-colors",
        role: "canonical",
        type: "css",
        path: validTokens,
        domains: ["color"],
        themes: ["light", "dark"],
      },
      {
        id: "core-typography",
        role: "canonical",
        type: "inline",
        path: null,
        domains: ["typography"],
        themes: ["light", "dark"],
      },
    ],
  );
  const cssSource = first.sources[0];
  assert.match(cssSource.text, /--color-action: #0b5fff/);
  assert.match(cssSource.sha256, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(first.tokenPatterns, {
    color: ["--color-*"],
    typography: ["--font-*", "--text-*"],
  });
  assert.deepEqual(first.typography.families, [
    "Inter, system-ui, sans-serif",
    "Fraunces, Georgia, serif",
  ]);
  // Optional semantic requirements are preserved; nothing is inferred for entries without them.
  assert.deepEqual(first.components, [
    { name: "button", selector: '[data-ui="button"]', allowedElements: ["button"], requires: ["accessible-name"] },
    { name: "card", selector: ".card" },
  ]);
  assert.ok(Object.isFrozen(first.components[0].allowedElements));
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.sources[0]));

  // The fingerprint covers canonical source bytes, not just the contract.
  const edited = await loadDesignContract(validContract, {
    readFile: async (file, ...rest) => {
      const bytes = await fsReadFile(file, ...rest);
      return file === validTokens
        ? Buffer.concat([bytes, Buffer.from("/* edited */")])
        : bytes;
    },
  });
  assert.notEqual(edited.fingerprint, first.fingerprint);
});

test("rejects unknown contract properties and unsupported schema versions", async () => {
  await assert.rejects(loadDesignContract(invalid("unknown-property.json")), (error) => {
    assert.equal(error.code, "DESIGN_CONTRACT_INVALID");
    assert.match(error.message, /palette/);
    assert.ok(error.errors.some((e) => e.keyword === "additionalProperties"));
    return true;
  });

  await assert.rejects(loadDesignContract(invalid("unsupported-version.json")), (error) => {
    assert.equal(error.code, "DESIGN_CONTRACT_INVALID");
    assert.match(error.message, /schemaVersion/);
    return true;
  });

  // Component requirements are a closed vocabulary and element names must be valid tag names.
  await assert.rejects(loadDesignContract(invalid("component-requirements.json")), (error) => {
    assert.equal(error.code, "DESIGN_CONTRACT_INVALID");
    assert.ok(error.errors.some((e) => e.instancePath === "/components/0/requires/0" && e.keyword === "enum"));
    assert.ok(error.errors.some((e) => e.instancePath === "/components/1/allowedElements/0" && e.keyword === "pattern"));
    return true;
  });

  const malformed = async () => Buffer.from("{ not json");
  await assert.rejects(loadDesignContract("/virtual/.design-conform.json", { readFile: malformed }), {
    code: "DESIGN_CONTRACT_INVALID",
  });
});

test("rejects duplicate canonical authority in one domain and theme", async () => {
  const snapshot = await loadDesignContract(invalid("duplicate-authority.json"));
  const duplicates = snapshot.diagnostics.filter((d) => d.code === "duplicate-authority");

  assert.equal(snapshot.mode, "conformance");
  assert.deepEqual(
    duplicates.map(({ severity, domain, theme, sourceIds }) => ({ severity, domain, theme, sourceIds })),
    [
      { severity: "error", domain: "color", theme: "light", sourceIds: ["colors-a", "colors-b"] },
      { severity: "error", domain: "color", theme: "dark", sourceIds: ["colors-a", "colors-b"] },
    ],
  );

  // A single canonical source plus non-canonical roles is not duplicate authority.
  const contract = {
    schemaVersion: 1,
    name: "Roles",
    sources: [
      { id: "a", role: "canonical", type: "inline", domains: ["color"], tokens: { "--color-a": "#000" } },
      { id: "b", role: "generated", type: "inline", domains: ["color"], tokens: { "--color-a": "#000" } },
      { id: "c", role: "supplemental", type: "inline", domains: ["typography"], tokens: { "--font-a": "serif" } },
    ],
  };
  const roles = await loadDesignContract("/virtual/.design-conform.json", {
    readFile: async () => Buffer.from(JSON.stringify(contract)),
  });
  assert.deepEqual(roles.diagnostics, []);
  assert.deepEqual(roles.sources.map((s) => s.role), ["canonical", "generated", "supplemental"]);
});

test("blocks supplemental sources that overlap canonical authority by domain and theme", async () => {
  const contract = {
    schemaVersion: 1,
    name: "Supplemental",
    themes: ["light", "dark"],
    sources: [
      { id: "core", role: "canonical", type: "inline", domains: ["color"], tokens: { "--color-a": "#000" } },
      { id: "extra", role: "supplemental", type: "inline", domains: ["color"], themes: ["light"], tokens: { "--color-b": "#fff" } },
      { id: "type", role: "canonical", type: "inline", domains: ["typography"], tokens: { "--font-a": "serif" } },
      { id: "extra-dark", role: "supplemental", type: "inline", domains: ["color"], themes: ["dark"], tokens: { "--color-c": "#eee" } },
    ],
  };
  const contractPath = "/virtual/.design-conform.json";
  const snapshot = await loadDesignContract(contractPath, {
    readFile: async () => Buffer.from(JSON.stringify(contract)),
  });

  // Both supplemental color sources overlap the all-theme canonical color source, one per theme.
  assert.deepEqual(
    snapshot.diagnostics.map(({ severity, domain, theme, code, sourceIds }) => ({ severity, domain, theme, code, sourceIds })),
    [
      { severity: "error", domain: "color", theme: "light", code: "supplemental-overlap", sourceIds: ["core", "extra"] },
      { severity: "error", domain: "color", theme: "dark", code: "supplemental-overlap", sourceIds: ["core", "extra-dark"] },
    ],
  );
  for (const theme of snapshot.themes) {
    assert.equal(theme.authority.color.status, "blocked");
    assert.equal(theme.authority.typography.status, "canonical");
  }

  // Supplemental sources in a theme or domain with no canonical source are disjoint and fine.
  const disjoint = { ...contract, sources: [
    { id: "core", role: "canonical", type: "inline", domains: ["color"], themes: ["light"], tokens: { "--color-a": "#000" } },
    { id: "extra", role: "supplemental", type: "inline", domains: ["color"], themes: ["dark"], tokens: { "--color-b": "#fff" } },
    { id: "type-extra", role: "supplemental", type: "inline", domains: ["typography"], tokens: { "--font-b": "serif" } },
  ] };
  const clean = await loadDesignContract(contractPath, {
    readFile: async () => Buffer.from(JSON.stringify(disjoint)),
  });
  assert.deepEqual(clean.diagnostics, []);
  assert.equal(clean.themes[0].authority.color.status, "canonical");
  assert.equal(clean.themes[1].authority.color.status, "not-configured");
});

test("keeps independent domains available when one canonical domain is invalid", async () => {
  const snapshot = await loadDesignContract(invalid("duplicate-authority.json"));
  const authority = (theme, domain) => theme.authority[domain];

  for (const theme of snapshot.themes) {
    assert.deepEqual(authority(theme, "color"), { status: "blocked", sourceIds: ["colors-a", "colors-b"] });
    assert.deepEqual(authority(theme, "typography"), { status: "canonical", sourceIds: ["type-only"] });
  }
  assert.equal(snapshot.diagnostics.some((d) => d.domain === "typography"), false);
  assert.equal(snapshot.typography.status, "canonical");
  assert.deepEqual(snapshot.typography.families, ["Inter, system-ui, sans-serif"]);

  // An unreadable canonical source blocks only the domains it covers.
  const unreadable = await loadDesignContract(validContract, {
    readFile: async (file, ...rest) => {
      if (file === validTokens) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      return fsReadFile(file, ...rest);
    },
  });
  assert.deepEqual(
    unreadable.diagnostics.map(({ code, domain, sourceIds }) => ({ code, domain, sourceIds })),
    [
      { code: "source-unreadable", domain: "color", sourceIds: ["core-colors"] },
    ],
  );
  assert.equal(unreadable.themes[0].authority.color.status, "blocked");
  assert.equal(unreadable.themes[0].authority.typography.status, "canonical");
  assert.equal(unreadable.typography.status, "canonical");
});

test("creates discovery mode without inventing canonical tokens", () => {
  const design = createDiscoveryDesign();

  assert.equal(design.mode, "discovery");
  assert.equal(design.name, null);
  assert.equal(design.source, null);
  assert.equal(design.fingerprint, null);
  assert.deepEqual(design.themes, []);
  assert.deepEqual(design.sources, []);
  assert.deepEqual(design.tokenPatterns, { color: [], typography: [] });
  assert.deepEqual(design.typography, { status: "not-configured", families: [] });
  assert.deepEqual(design.components, []);
  assert.deepEqual(design.themeSelectors, {});
  assert.deepEqual(design.diagnostics, []);
  assert.ok(Object.isFrozen(design));
});

test("preserves configured theme selectors and rejects malformed selector maps", async () => {
  const contractPath = "/virtual/.design-conform.json";
  const base = {
    schemaVersion: 1,
    name: "Themes",
    themes: ["light", "dark"],
    sources: [{ id: "core", role: "canonical", type: "inline", domains: ["color"], tokens: { "--color-a": "#000" } }],
  };
  const load = (contract) =>
    loadDesignContract(contractPath, { readFile: async () => Buffer.from(JSON.stringify(contract)) });

  const configured = await load({ ...base, themeSelectors: { dark: [':root[data-theme="dark"]', ".theme-dark"] } });
  assert.deepEqual(configured.themeSelectors, { dark: [':root[data-theme="dark"]', ".theme-dark"] });
  assert.ok(Object.isFrozen(configured.themeSelectors.dark));
  assert.deepEqual(configured.diagnostics, []);
  const reordered = await load({ themeSelectors: { dark: [':root[data-theme="dark"]', ".theme-dark"] }, ...base });
  assert.equal(reordered.fingerprint, configured.fingerprint);
  assert.notEqual((await load(base)).fingerprint, configured.fingerprint, "selectors are part of the design fingerprint");

  assert.deepEqual((await load(base)).themeSelectors, {}, "absent selectors default to an empty map");
  assert.deepEqual((await loadDesignContract(validContract)).themeSelectors, {});

  for (const themeSelectors of [{ sepia: [".sepia"] }, { dark: [] }, { dark: [".a", ".a"] }, { dark: [""] }, { dark: ".a" }]) {
    await assert.rejects(load({ ...base, themeSelectors }), { code: "DESIGN_CONTRACT_INVALID" }, JSON.stringify(themeSelectors));
  }
});

test("blocks a domain whose canonical CSS cannot be parsed", async () => {
  const snapshot = await loadDesignContract(validContract, {
    readFile: async (file, ...rest) => (file === validTokens ? Buffer.from(":root {\n  --color-bg: #fff;\n}}\n") : fsReadFile(file, ...rest)),
  });
  assert.deepEqual(
    snapshot.diagnostics.map(({ severity, code, domain, theme, sourceIds }) => ({ severity, code, domain, theme, sourceIds })),
    [{ severity: "error", code: "source-unparseable", domain: "color", theme: null, sourceIds: ["core-colors"] }],
  );
  for (const theme of snapshot.themes) {
    assert.equal(theme.authority.color.status, "blocked", theme.name);
    assert.equal(theme.authority.typography.status, "canonical", theme.name);
  }
  const source = snapshot.sources.find(({ id }) => id === "core-colors");
  assert.equal(source.status, "loaded", "the text is still available as evidence");
  assert.equal(source.parseError.line, 3);
  assert.equal(typeof source.parseError.message, "string");
  assert.equal(snapshot.sources.find(({ id }) => id === "core-typography").parseError, null);
});
