import { parseStylesheet } from "./css-model.mjs";

/**
 * Helpers shared by the declaration-based design domains (colors and
 * typography): context-cached models, canonical design sources as
 * stylesheet models, per-scheme finding collection with merging, the common
 * finding shape, and reference/unresolved outcomes.
 *
 * A domain is identified by its rule prefix (`colors`, `typography`); its
 * design-contract domain name is passed separately (`color`, `typography`).
 */

/** Wrap `create(context)` so every analyzer sharing a context object shares one model. */
export function memoizeByContext(create) {
  const cache = new WeakMap();
  return (context) => {
    const cacheable = context !== null && typeof context === "object";
    if (cacheable && cache.has(context)) return cache.get(context);
    const model = create(context);
    if (cacheable) cache.set(context, model);
    return model;
  };
}

/** Schemes in which a declaration may apply. */
export const applicableSchemes = (applicability, schemes) => schemes.filter((scheme) => applicability[scheme].state !== "no");

/**
 * Canonical design sources covering `domain` ("color" | "typography") as
 * stylesheet models; inline contract tokens become `:root` declarations.
 * @returns {{ sheets: object[], problems: { source: object, diagnostic: object }[] }}
 */
export function canonicalSheets(design, domain) {
  const sheets = [];
  const problems = [];
  for (const source of design.sources ?? []) {
    if (source.role !== "canonical" || !source.domains.includes(domain) || source.status !== "loaded") continue;
    if (source.type === "css") {
      const sheet = parseStylesheet({ id: `design:${source.id}`, text: source.text, source: source.path });
      if (!sheet.parsed) problems.push({ source, diagnostic: sheet.diagnostics[0] });
      sheets.push(Object.assign(sheet, { conditions: null, themes: [...source.themes] }));
    } else {
      const at = { line: null, column: null, offset: null };
      sheets.push({
        id: `design:${source.id}`,
        source: design.source,
        conditions: null,
        themes: [...source.themes],
        atRules: [],
        declarations: Object.entries(source.tokens ?? {}).map(([prop, value], order) => ({
          prop,
          value,
          important: false,
          custom: true,
          selector: ":root",
          context: [],
          order,
          source: { file: design.source, start: at, end: at },
        })),
      });
    }
  }
  return { sheets, problems };
}

/**
 * Build `(outcome, scheme) => Finding` for one domain.
 * @param {string} domain Rule prefix and finding `domain`.
 * @param {Record<string, { severity: string, fixability: string, suggestedSkill: string, impact: string }>} ruleText
 */
export function findingFactory(domain, ruleText) {
  return (outcome, scheme) => {
    const text = ruleText[outcome.rule];
    return {
      findingId: null,
      domain,
      rule: outcome.rule,
      severity: text.severity,
      evidence: outcome.evidence,
      change: null,
      message: outcome.message,
      impact: outcome.impact ?? text.impact,
      recommendation: outcome.recommendation,
      fixability: outcome.fixability ?? text.fixability,
      suggestedSkill: text.suggestedSkill,
      token: outcome.token ?? null,
      expected: outcome.expected ?? null,
      actual: outcome.actual,
      scheme,
      selector: outcome.selector ?? null,
      nodeId: outcome.nodeId ?? null,
      component: null,
    };
  };
}

/**
 * Collect per-scheme outcomes, then merge identical outcomes: an outcome
 * present in every selected scheme gets `scheme: null`. Findings come out in
 * `[sheet, declaration, sub-position]` order, then scheme order. Set
 * `collector.nodeId` before adding outcomes for a `style` attribute.
 */
export function createCollector(schemes, makeFinding) {
  const outcomes = [];
  return {
    nodeId: null,
    add(position, scheme, outcome) {
      outcomes.push({ position, scheme, outcome: { nodeId: this.nodeId, ...outcome } });
    },
    findings() {
      const groups = new Map();
      for (const item of outcomes) {
        const { rule, token, selector, nodeId, actual, expected, evidence, message } = item.outcome;
        const key = JSON.stringify([item.position, rule, token, selector, nodeId, actual, expected, evidence, message]);
        if (!groups.has(key)) groups.set(key, { ...item, schemes: [] });
        groups.get(key).schemes.push(item.scheme);
      }
      const findings = [];
      for (const group of groups.values()) {
        const present = [...new Set(group.schemes)];
        const merged = present.includes(null) || (schemes.length > 1 && schemes.every((scheme) => present.includes(scheme)));
        if (merged) {
          findings.push({ position: group.position, schemeIndex: -1, finding: makeFinding(group.outcome, null) });
        } else {
          for (const scheme of present) {
            findings.push({ position: group.position, schemeIndex: schemes.indexOf(scheme), finding: makeFinding(group.outcome, scheme) });
          }
        }
      }
      findings.sort(
        (a, b) =>
          a.position[0] - b.position[0] || a.position[1] - b.position[1] || a.position[2] - b.position[2] || a.schemeIndex - b.schemeIndex,
      );
      return findings.map((entry) => entry.finding);
    },
  };
}

/** Outcome for a resolution that failed with a direct missing reference or cycle, else null. */
export function referenceOutcome(domain, resolution, record, base) {
  if (resolution.malformed) return null;
  if (resolution.status === "missing" && resolution.missing.length > 0) {
    const name = resolution.missing[0];
    return {
      ...base,
      rule: `${domain}/missing-reference`,
      evidence: "unresolved",
      token: name,
      message: `${record.prop}: var(${name}) has no definition and no fallback`,
      recommendation: `Define ${name}, reference an existing token, or add a fallback.`,
    };
  }
  if (resolution.status === "cycle" && (resolution.cycleRefs.length > 0 || resolution.cycle.includes(record.prop))) {
    const name = resolution.cycleRefs[0] ?? record.prop;
    return {
      ...base,
      rule: `${domain}/reference-cycle`,
      evidence: "unresolved",
      token: name,
      message: `${record.prop} depends on a var() reference cycle: ${resolution.cycle.join(" -> ")}`,
      recommendation: `Break the cycle so ${name} resolves to a concrete value.`,
    };
  }
  return null;
}

/** A `<domain>/unresolved-value` outcome. */
export function unresolvedOutcome(domain, base, token, reason) {
  return {
    ...base,
    rule: `${domain}/unresolved-value`,
    evidence: "unresolved",
    token,
    message: `Cannot resolve ${token ?? base.actual.property} statically: ${reason}`,
    recommendation: "Review this value manually or supply the missing stylesheet or theme selector configuration.",
  };
}

/** A `<domain>/malformed-reference` outcome. */
export function malformedOutcome(domain, base, record, token = null) {
  return {
    ...base,
    rule: `${domain}/malformed-reference`,
    evidence: "source",
    token,
    message: `${record.prop}: malformed var() reference in "${record.value}"`,
    recommendation: "Use var(--name) or var(--name, fallback).",
  };
}
