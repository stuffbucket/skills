import { HtmlValidate, StaticConfigLoader, version } from "html-validate";

/**
 * Standards-based HTML validation through html-validate's in-memory API.
 *
 * Only `validateString` is used, with a `StaticConfigLoader`. The validator
 * therefore never searches the filesystem for configuration, never resolves
 * glob patterns, and never runs the html-validate CLI. The configuration is
 * fixed here so that every run of the same source yields the same messages.
 *
 * This module only normalizes the validator's report. Deciding which messages
 * are objective markup findings, which belong to semantic analysis, and which
 * are stylistic is the job of the analyzers that consume it (see `markup.mjs`).
 *
 * @typedef {{
 *   ruleId: string | null, severity: "error" | "warning", message: string,
 *   line: number, column: number, offset: number, size: number,
 *   selector: string | null, ruleUrl: string | null
 * }} HtmlValidationMessage
 *   `line` and `column` are 1-based positions in the validated source. `offset`
 *   and `size` index that same string, so `source.slice(offset, offset + size)`
 *   is the offending token. `severity` is the validator's own, not an analyzer's.
 *
 * @typedef {{
 *   validator: { name: "html-validate", version: string },
 *   file: string | null, messages: HtmlValidationMessage[]
 * }} HtmlValidation
 */

/**
 * `html-validate:recommended` plus `missing-doctype`, which is a content-model
 * level error (a missing doctype puts the parser in quirks mode) but belongs
 * to a preset we do not otherwise enable.
 */
export const HTML_VALIDATE_CONFIG = Object.freeze({
  root: true,
  extends: ["html-validate:recommended"],
  rules: { "missing-doctype": "error" },
});

let validator = null;

function getValidator() {
  validator ??= new HtmlValidate(new StaticConfigLoader(JSON.parse(JSON.stringify(HTML_VALIDATE_CONFIG))));
  return validator;
}

/**
 * html-validate honours `<!-- [html-validate-disable ...] -->` comments found in
 * the validated document. A report-only conformance run must not be silenced by
 * markup in the target, so the directive marker is rewritten to a same-length
 * ordinary comment. Offsets, lines and columns are unchanged.
 */
function neutralizeDirectives(source) {
  return source.replace(/(<!--\s*\[html-validate)-/g, "$1_");
}

const SEVERITY = new Map([
  [1, "warning"],
  [2, "error"],
]);

function compareMessages(a, b) {
  return (
    a.offset - b.offset ||
    String(a.ruleId).localeCompare(String(b.ruleId)) ||
    a.message.localeCompare(b.message)
  );
}

/**
 * Validate HTML source text once and normalize the validator's report.
 * @param {{ source: string, file?: string | null }} input
 * @returns {Promise<HtmlValidation>}
 */
export async function validateHtmlSource({ source, file = null }) {
  const report = await getValidator().validateString(neutralizeDirectives(source), file ?? "inline.html");
  const messages = report.results
    .flatMap((result) => result.messages)
    .map((message) => ({
      ruleId: message.ruleId ?? null,
      severity: SEVERITY.get(message.severity) ?? "error",
      message: message.message,
      line: message.line,
      column: message.column,
      offset: message.offset ?? 0,
      size: message.size ?? 0,
      selector: message.selector ?? null,
      ruleUrl: message.ruleUrl ?? null,
    }))
    .sort(compareMessages);
  return { validator: { name: "html-validate", version }, file, messages };
}
