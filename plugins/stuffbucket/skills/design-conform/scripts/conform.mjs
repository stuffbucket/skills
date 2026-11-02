#!/usr/bin/env node
// design-conform: static, report-only design conformance.
//
// Loads a built HTML file or URL and its static stylesheet graph, optionally a
// `.design-conform.json` design contract, and reports markup, semantic, color,
// and typography findings. Nothing in the target is executed and no browser is
// launched. Findings never change the exit status:
//
//   0  analysis completed (with or without findings)
//   1  operational failure: unreadable target, design contract, or required stylesheet
//   2  invalid arguments
//   3  internal failure, including a report that violates its JSON schema
import { realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  AnalysisOptionError,
  createAnalysisContext,
  normalizeChecks,
  normalizeIdentityToken,
  normalizeSchemes,
} from "./lib/analysis-context.mjs";
import { analyzeColors } from "./lib/colors.mjs";
import { DesignContractError, createDiscoveryDesign, loadDesignContract } from "./lib/design-loader.mjs";
import { TargetLoadError, loadTarget } from "./lib/document-loader.mjs";
import { validateHtmlSource } from "./lib/html-validation.mjs";
import { analyzeMarkup } from "./lib/markup.mjs";
import { collectReport, formatJson, formatText, validateReport } from "./lib/report.mjs";
import { analyzeSemantics } from "./lib/semantics.mjs";
import { analyzeTypography } from "./lib/typography.mjs";

export const EXIT = Object.freeze({ ok: 0, operational: 1, usage: 2, internal: 3 });

/** One independent analyzer per domain; each reads only the shared context. */
export const ANALYZERS = Object.freeze({
  markup: analyzeMarkup,
  semantics: analyzeSemantics,
  colors: analyzeColors,
  typography: analyzeTypography,
});

export const USAGE = `usage: node conform.mjs <file-or-url> [options]

  --design <path>          design contract (.design-conform.json); enables conformance mode
  --checks <list>          markup,semantics,colors,typography (default: all)
  --schemes <list>         light,dark (default: both)
  --identity-token <name>  report background use of this color token (e.g. color-brand)
  --discover-components    include component candidates and suggested contract mappings
  --stylesheet <input>     extra stylesheet file or URL to analyze; repeatable
  --json                   print the versioned JSON report
  -h, --help               show this help

Findings never change the exit status. Exit codes: 0 analysis completed,
1 unreadable required input, 2 invalid arguments, 3 internal failure.
`;

class UsageError extends Error {}

/** Run the selected analyzers over one context, in canonical domain order. */
export function analyzeContext(context) {
  return context.checks.flatMap((domain) => ANALYZERS[domain](context));
}

const isUrl = (value) => /^(https?|file):/i.test(value);

/**
 * Parse CLI arguments into normalized options.
 * @throws {UsageError}
 */
export function parseCliArguments(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        design: { type: "string" },
        checks: { type: "string" },
        schemes: { type: "string" },
        "identity-token": { type: "string" },
        "discover-components": { type: "boolean" },
        stylesheet: { type: "string", multiple: true },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    if (typeof error?.code === "string" && error.code.startsWith("ERR_PARSE_ARGS")) throw new UsageError(error.message);
    throw error;
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  if (positionals.length !== 1) {
    throw new UsageError(positionals.length === 0 ? "a target file or URL is required" : `expected one target, got ${positionals.length}`);
  }
  if (values.design !== undefined && values.design.trim() === "") throw new UsageError("--design expects a path");
  const stylesheets = values.stylesheet ?? [];
  if (stylesheets.some((entry) => entry.trim() === "")) throw new UsageError("--stylesheet expects a path or URL");
  for (const value of [positionals[0], ...stylesheets]) {
    if (!isUrl(value)) continue;
    try {
      new URL(value);
    } catch {
      throw new UsageError(`"${value}" is not a valid URL`);
    }
  }
  try {
    return {
      help: false,
      input: positionals[0],
      design: values.design ?? null,
      checks: normalizeChecks(values.checks ?? undefined),
      schemes: normalizeSchemes(values.schemes ?? undefined),
      identityToken: normalizeIdentityToken(values["identity-token"] ?? null),
      discoverComponents: Boolean(values["discover-components"]),
      stylesheets,
      json: Boolean(values.json),
    };
  } catch (error) {
    if (error instanceof AnalysisOptionError) throw new UsageError(error.message);
    throw error;
  }
}

/**
 * Load inputs, analyze, and collect the report for parsed options.
 * @param {ReturnType<typeof parseCliArguments>} options
 * @param {{ cwd?: string, fetchImpl?: typeof fetch }} [environment]
 */
export async function buildReport(options, { cwd = process.cwd(), fetchImpl = globalThis.fetch } = {}) {
  const resolveInput = (value) => (isUrl(value) ? value : path.resolve(cwd, value));
  const design = options.design ? await loadDesignContract(path.resolve(cwd, options.design)) : createDiscoveryDesign();
  const target = await loadTarget(resolveInput(options.input), {
    extraStylesheets: options.stylesheets.map(resolveInput),
    fetchImpl,
  });
  const needsValidator = options.checks.includes("markup") || options.checks.includes("semantics");
  const htmlValidation = needsValidator ? await validateHtmlSource({ source: target.html, file: target.input.identity }) : null;
  const context = createAnalysisContext({
    design,
    target,
    checks: options.checks,
    schemes: options.schemes,
    identityToken: options.identityToken,
    htmlValidation,
    discoverComponents: options.discoverComponents,
    cwd,
  });
  return collectReport(context, analyzeContext(context));
}

/** Operational failures: required input that could not be read or used. */
function operationalMessage(error) {
  if (error instanceof DesignContractError) return error.message;
  if (error instanceof TargetLoadError) return error.message;
  if (error?.code && ["ENOENT", "EACCES", "EISDIR", "ENOTDIR", "EPERM"].includes(error.code)) {
    return `Cannot read ${error.path ?? "input"}: ${error.message}`;
  }
  return null;
}

/**
 * Run the CLI.
 * @param {string[]} argv Arguments after the script path.
 * @param {{ cwd?: string, fetchImpl?: typeof fetch,
 *   stdout?: { write(text: string): unknown }, stderr?: { write(text: string): unknown } }} [io]
 * @returns {Promise<number>} exit code
 */
export async function runConform(argv, { cwd = process.cwd(), fetchImpl = globalThis.fetch, stdout = process.stdout, stderr = process.stderr } = {}) {
  let options;
  try {
    options = parseCliArguments(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    stderr.write(`design-conform: invalid arguments: ${error.message}\n\n${USAGE}`);
    return EXIT.usage;
  }
  if (options.help) {
    stdout.write(USAGE);
    return EXIT.ok;
  }

  let report;
  try {
    report = await buildReport(options, { cwd, fetchImpl });
  } catch (error) {
    const message = operationalMessage(error);
    if (message !== null) {
      stderr.write(`design-conform: ${message}\n`);
      return EXIT.operational;
    }
    stderr.write(`design-conform: internal error: ${error?.stack ?? error}\n`);
    return EXIT.internal;
  }

  const { valid, errors } = validateReport(report);
  if (!valid) {
    stderr.write(`design-conform: internal error: report violates its schema: ${JSON.stringify(errors)}\n`);
    return EXIT.internal;
  }
  stdout.write(options.json ? formatJson(report) : formatText(report));
  return EXIT.ok;
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  runConform(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`design-conform: internal error: ${error?.stack ?? error}\n`);
      process.exitCode = EXIT.internal;
    },
  );
}
