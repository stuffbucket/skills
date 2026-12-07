import { SCHEMES, declarationApplicability, findVarReferences, isDescriptor, resolveValue, sourcePoint } from "./token-resolver.mjs";
import {
  ANGLE_UNITS,
  familyKey,
  identOf,
  isCssWide,
  isDimension,
  isSystemFamily,
  parseFamilyList,
  parseVariationSettings,
  readStretch,
  readWeight,
  requestedStyle,
  requestedWeight,
  significant,
  tryParse,
  validateTypographyValue,
} from "./typography-values.mjs";

/**
 * Local `@font-face` inventory, face-coverage checks, and face requests.
 *
 * Absence of a weight or style is claimed only from a locally complete
 * inventory. System families, families without local faces, unavailable
 * stylesheets, a probable client-rendered shell, conditional faces that could
 * cover a request, and unknown (`auto`) descriptors all yield `unresolved`.
 * Nothing here claims that a font downloads or renders.
 */

/** `[min, max]` of a weight/stretch descriptor with one or two values, or null. */
function parseRange(value, read) {
  const items = significant(tryParse(value) ?? []);
  if (items.length < 1 || items.length > 2) return null;
  const numbers = items.map(read);
  if (numbers.some((number) => number === null)) return null;
  return { min: Math.min(...numbers), max: Math.max(...numbers) };
}

function parseFaceStyle(value) {
  const items = significant(tryParse(value) ?? []);
  const first = identOf(items[0]);
  if (items.length === 1 && (first === "normal" || first === "italic")) return { kind: first };
  if (first === "oblique" && items.length <= 3 && items.slice(1).every((node) => isDimension(node, ANGLE_UNITS))) {
    return { kind: "oblique" };
  }
  return null;
}

/** Group a sheet's `@font-face` descriptors by rule. */
function facesOfSheet(sheet) {
  const faces = new Map();
  const keyOf = (span, fallback) => (span ? `${span.start.line}:${span.start.column}:${span.start.offset}` : fallback);
  (sheet.atRules ?? []).forEach((atRule, index) => {
    if (atRule.name !== "font-face") return;
    faces.set(keyOf(atRule.source, `at-${index}`), { atRule, outer: atRule.context, declarations: [] });
  });
  for (const declaration of sheet.declarations ?? []) {
    const context = declaration.context ?? [];
    const at = context.map((rule) => rule.name).lastIndexOf("font-face");
    if (at < 0 || at !== context.length - 1) continue;
    const face = faces.get(keyOf(context[at].source, null));
    if (face) face.declarations.push(declaration);
  }
  return [...faces.values()];
}

/**
 * Collect the local `@font-face` inventory of loaded stylesheets.
 *
 * Absence can be proven only from this inventory: every unavailable
 * stylesheet that may apply in a scheme (for example cross-origin font CSS),
 * and a probable client-rendered shell, make that scheme incomplete.
 *
 * @param {object[]} stylesheets Loaded stylesheet models in cascade order.
 * @param {("light" | "dark")[]} [schemes]
 * @param {{ unavailable?: object[], applicationShell?: boolean }} [options]
 * @returns {{ schemes: string[], faces: object[], families: Record<string, { name: string, faces: object[] }>,
 *   incomplete: Record<string, string[]>, problems: object[] }}
 */
export function collectFontFaces(stylesheets, schemes = SCHEMES, { unavailable = [], applicationShell = false } = {}) {
  const selected = [...schemes];
  const faces = [];
  const problems = [];
  stylesheets.forEach((sheet, sheetIndex) => {
    for (const { atRule, outer, declarations } of facesOfSheet(sheet)) {
      const descriptors = {};
      for (const declaration of declarations) {
        descriptors[declaration.prop.toLowerCase()] = { value: declaration.value, source: sourcePoint(declaration, sheet), order: declaration.order };
      }
      const source = atRule.source
        ? { file: atRule.source.file ?? sheet.source ?? null, line: atRule.source.start.line, column: atRule.source.start.column }
        : { file: sheet.source ?? null, line: null, column: null };
      const order = declarations[0]?.order ?? 0;
      const face = {
        family: null,
        familyKey: null,
        weight: { min: 400, max: 400 },
        style: { kind: "normal" },
        stretch: { min: 100, max: 100 },
        authored: { weight: descriptors["font-weight"]?.value ?? null, style: descriptors["font-style"]?.value ?? null },
        src: descriptors.src?.value ?? null,
        unicodeRange: descriptors["unicode-range"]?.value ?? null,
        variationSettings: descriptors["font-variation-settings"]?.value ?? null,
        applicability: declarationApplicability(sheet, { context: outer }, selected),
        conditions: outer.map((rule) => `@${rule.name} ${rule.params}`.trim()),
        source,
        sheetIndex,
        order,
        valid: true,
        problems: [],
      };
      const problem = (descriptor, value, reason, at = descriptors[descriptor]?.source ?? source, position = descriptors[descriptor]?.order ?? order) => {
        const entry = { descriptor, value, reason, source: at, sheetIndex, order: position, nodeId: null };
        face.problems.push(entry);
        problems.push(entry);
      };

      const family = descriptors["font-family"];
      const parsed = family ? parseFamilyList(family.value) : null;
      if (!family) {
        face.valid = false;
        problem("font-family", "", "@font-face has no font-family descriptor");
      } else if (!parsed.valid || parsed.families.length !== 1 || parsed.families[0].generic) {
        face.valid = false;
        problem("font-family", family.value, parsed.valid ? "font-family descriptor must name exactly one non-generic family" : parsed.reason);
      } else {
        face.family = parsed.families[0].name;
        face.familyKey = parsed.families[0].key;
      }
      if (!descriptors.src || descriptors.src.value.trim() === "") {
        face.valid = false;
        problem("src", descriptors.src?.value ?? "", "@font-face has no src descriptor, so browsers ignore the rule");
      }
      for (const [descriptor, read] of [
        ["font-weight", readWeight],
        ["font-stretch", readStretch],
      ]) {
        const entry = descriptors[descriptor];
        if (!entry) continue;
        const key = descriptor === "font-weight" ? "weight" : "stretch";
        if (entry.value.trim().toLowerCase() === "auto") {
          face[key] = null;
          continue;
        }
        face[key] = parseRange(entry.value, read);
        if (!face[key]) problem(descriptor, entry.value, `"${entry.value}" is not a valid ${descriptor} descriptor`);
      }
      const style = descriptors["font-style"];
      if (style) {
        face.style = style.value.trim().toLowerCase() === "auto" ? null : parseFaceStyle(style.value);
        if (style.value.trim().toLowerCase() !== "auto" && !face.style) problem("font-style", style.value, `"${style.value}" is not a valid font-style descriptor`);
      }
      const variation = descriptors["font-variation-settings"];
      if (variation) {
        const settings = parseVariationSettings(variation.value);
        if (settings.status !== "valid") problem("font-variation-settings", variation.value, settings.reason);
      }
      faces.push(face);
    }
  });

  const families = {};
  for (const face of faces) {
    if (!face.valid) continue;
    if (!families[face.familyKey]) families[face.familyKey] = { name: face.family, faces: [] };
    families[face.familyKey].faces.push(face);
  }

  const incomplete = Object.fromEntries(selected.map((scheme) => [scheme, []]));
  for (const entry of unavailable) {
    const applies = declarationApplicability({ conditions: entry.conditions ?? null }, { context: [] }, selected);
    for (const scheme of selected) {
      if (applies[scheme].state !== "no") {
        incomplete[scheme].push(`stylesheet ${entry.resolved ?? entry.href ?? "(unknown)"} is unavailable and may declare font faces`);
      }
    }
  }
  if (applicationShell) {
    for (const scheme of selected) incomplete[scheme].push("a probable client-rendered shell may add font CSS at runtime");
  }
  return { schemes: selected, faces, families, incomplete, problems };
}

const STYLE_FALLBACK = { normal: ["normal"], italic: ["italic", "oblique"], oblique: ["oblique", "italic"] };

/**
 * Whether a family's local faces cover a request in one scheme.
 * `weight`/`style` null means "not requested" (inherited and unknown), so the
 * other dimension must be absent for every possible value before absence is
 * claimed.
 * @returns {{ status: "present" | "missing-weight" | "missing-style" | "unresolved", reason: string | null, faces: object[] }}
 */
export function checkFontFace(inventory, family, { weight = null, style = null } = {}, scheme) {
  const key = familyKey(family);
  if (isSystemFamily(key)) {
    return { status: "unresolved", reason: `${family} is a generic or system family; its faces are provided by the platform`, faces: [] };
  }
  const incomplete = inventory.incomplete[scheme] ?? [`scheme ${scheme} was not inventoried`];
  if (incomplete.length > 0) return { status: "unresolved", reason: incomplete[0], faces: [] };
  const candidates = (inventory.families[key]?.faces ?? []).filter((face) => face.applicability[scheme]?.state !== "no");
  if (candidates.length === 0) {
    return { status: "unresolved", reason: `no local @font-face declares ${family}; it may be installed locally or provided elsewhere`, faces: [] };
  }
  // Three-valued: true, false, or "maybe" (unknown descriptor).
  const styleMatch = (face) => (style === null ? true : face.style === null ? "maybe" : STYLE_FALLBACK[style].includes(face.style.kind));
  const weightMatch = (face) => (weight === null ? true : face.weight === null ? "maybe" : face.weight.min <= weight && weight <= face.weight.max);
  const certain = (face) => face.applicability[scheme].state === "yes";
  const both = (face) => [styleMatch(face), weightMatch(face)];

  if (candidates.some((face) => certain(face) && both(face).every((match) => match === true))) {
    return { status: "present", reason: null, faces: [] };
  }
  const possible = candidates.find((face) => both(face).every((match) => match !== false));
  if (possible) {
    const why = certain(possible) ? "a face has an unknown (auto) weight or style descriptor" : `a face is conditional (${possible.conditions.join(", ") || possible.applicability[scheme].reason})`;
    return { status: "unresolved", reason: why, faces: [] };
  }
  const settled = candidates.filter(certain);
  if (style !== null && !candidates.some((face) => styleMatch(face) !== false)) {
    return { status: "missing-style", reason: null, faces: settled };
  }
  return { status: "missing-weight", reason: null, faces: settled.filter((face) => styleMatch(face) === true) };
}

// ---- Face requests ------------------------------------------------------------

/**
 * Group non-custom, non-descriptor declarations into blocks: the innermost
 * rule containing each declaration, or a whole `style` attribute. Blocks bound
 * same-rule reasoning (face requests, variation contradictions); there is no
 * cascade across blocks.
 */
export function declarationBlocks(sheet) {
  const declarations = (sheet.declarations ?? []).filter((declaration) => !declaration.custom && !isDescriptor(declaration));
  if (sheet.kind === "style-attribute") return declarations.length > 0 ? [declarations] : [];
  const rules = (sheet.rules ?? [])
    .filter((rule) => rule.source)
    .map((rule) => ({ start: rule.source.start.offset, end: rule.source.end.offset }))
    .sort((a, b) => a.start - b.start);
  const groups = new Map();
  const stack = [];
  let next = 0;
  for (const declaration of declarations) {
    if (declaration.selector === null || !declaration.source) continue;
    const at = declaration.source.start.offset;
    while (next < rules.length && rules[next].start <= at) {
      while (stack.length > 0 && stack[stack.length - 1].end <= rules[next].start) stack.pop();
      stack.push(rules[next]);
      next += 1;
    }
    while (stack.length > 0 && stack[stack.length - 1].end <= at) stack.pop();
    const parent = stack[stack.length - 1] ?? null;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(declaration);
  }
  return [...groups.values()];
}

/** The declaration that wins for `property` inside one block. */
export function blockWinner(block, property) {
  let winner = null;
  for (const declaration of block) {
    if (declaration.prop.toLowerCase() !== property) continue;
    if (!winner || declaration.important || !winner.important) winner = declaration;
  }
  return winner;
}

/**
 * Face requests: blocks that declare a family together with a weight and/or
 * style, checked per scheme against `inventory`. Inherited families or
 * weights are unknown, so they are not requests; unresolved or invalid inputs
 * already have their own findings.
 * @param {object[]} sources Stylesheets then `style` attributes, in analysis order.
 * @param {{ schemes: string[], graph: object, inventory: object }} options
 */
export function collectFaceRequests(sources, { schemes, graph, inventory }) {
  const requests = [];
  sources.forEach((sheet, sheetIndex) => {
    for (const block of declarationBlocks(sheet)) {
      const familyDecl = blockWinner(block, "font-family");
      const weightDecl = blockWinner(block, "font-weight");
      const styleDecl = blockWinner(block, "font-style");
      if (!familyDecl || (!weightDecl && !styleDecl)) continue;
      const anchor = weightDecl ?? styleDecl;
      const involved = [familyDecl, weightDecl, styleDecl].filter(Boolean);
      for (const scheme of schemes) {
        if (involved.some((declaration) => declarationApplicability(sheet, declaration, [scheme])[scheme].state === "no")) continue;
        const read = (declaration) => {
          if (!declaration) return { value: null };
          if (findVarReferences(declaration.value).length === 0) return { value: declaration.value };
          const resolution = resolveValue(graph, declaration.value, scheme);
          return resolution.status === "resolved" ? { value: resolution.value } : { unknown: true };
        };
        const family = read(familyDecl);
        const weightValue = read(weightDecl);
        const styleValue = read(styleDecl);
        if (family.unknown || weightValue.unknown || styleValue.unknown || isCssWide(family.value)) continue;
        const invalidInput = [
          ["font-weight", weightValue.value],
          ["font-style", styleValue.value],
        ].some(([property, value]) => value !== null && validateTypographyValue(property, value).status !== "valid");
        if (invalidInput) continue;
        const parsed = parseFamilyList(family.value);
        if (!parsed.valid || parsed.families.length === 0) continue;
        const weight = weightValue.value === null ? null : requestedWeight(weightValue.value);
        const style = styleValue.value === null ? null : requestedStyle(styleValue.value);
        // Neither dimension is statically requested (absent or a CSS-wide keyword): nothing to check.
        if (weight === null && style === null) continue;
        const first = parsed.families[0];
        const relative = weight === undefined || style === undefined;
        const check = relative
          ? { status: "unresolved", reason: "the requested weight or style is relative or computed", faces: [] }
          : checkFontFace(inventory, first.name, { weight, style }, scheme);
        requests.push({
          sheetIndex,
          sheet,
          familyDecl,
          weightDecl,
          styleDecl,
          anchor,
          scheme,
          family: first.name,
          weight: weight ?? null,
          style: style ?? null,
          check,
          source: sourcePoint(anchor, sheet),
        });
      }
    }
  });
  return requests;
}
