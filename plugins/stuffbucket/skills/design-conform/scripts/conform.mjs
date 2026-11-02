#!/usr/bin/env node
// design-conform: static, report-only design conformance.
//
// Loads a built HTML file or URL and its static stylesheet graph, optionally a
// `.design-conform.json` design contract, and reports markup, semantic, color,
// and typography findings. Nothing in the target is executed and no browser is
// launched. With --compare, findings are classified against an earlier report
// as new, unchanged, resolved, or unverified. Findings never change the exit status:
//
//   0  analysis completed (with or without findings)
//   1  operational failure: unreadable target, design contract, required
//      stylesheet, or comparison report (unreadable, not JSON, or schema-invalid)
//   2  invalid arguments, including a comparison report that cannot be compared
//      (schema version, design fingerprint, mode, analysis options, target,
//      working directory, or supplied stylesheets differ)
//   3  internal failure, including a report that violates its JSON schema and a
//      run without the package's npm dependencies installed
//
// This file is the executable entry and the npm `design-conform` bin. It has no
// npm imports of its own: a plugin-marketplace install ships the skill
// directory without node_modules, so the implementation is loaded dynamically
// and a missing dependency becomes an actionable message rather than a raw
// module-resolution crash that would look like an unreadable input (exit 1).
import { realpathSync, writeSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** The invocation that works from any channel, including plugin installs. */
export const PORTABLE_COMMAND = "npx -y -p @stuffbucket/skills design-conform <target>";

const INTERNAL_EXIT = 3;

/**
 * The npm package name when `error` is a failure to resolve a bare package
 * specifier; null for every other error (including a missing relative module).
 */
export function missingDependency(error) {
  if (error?.code !== "ERR_MODULE_NOT_FOUND") return null;
  const match = /Cannot find package '([^']+)'/.exec(String(error.message));
  return match ? match[1] : null;
}

/** Actionable text for a run whose npm dependencies are not installed. */
export function missingDependencyMessage(name) {
  return (
    `design-conform: missing npm dependency "${name}". This copy of the skill has no installed dependencies ` +
    "(plugin installs ship the skill directory without node_modules).\n" +
    `Run it through npm instead:\n\n  ${PORTABLE_COMMAND} [options]\n\n` +
    "or run `npm install` in a checkout of the @stuffbucket/skills repository, then rerun.\n"
  );
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

const entry = isEntryPoint();

async function loadImplementation() {
  try {
    return await import("./lib/cli.mjs");
  } catch (error) {
    const name = missingDependency(error);
    if (name === null || !entry) throw error;
    // Synchronous write: process.exit must not drop a buffered pipe write.
    writeSync(2, missingDependencyMessage(name));
    process.exit(INTERNAL_EXIT);
  }
}

export const {
  ANALYZERS,
  EXIT,
  USAGE,
  analyzeContext,
  buildReport,
  loadComparisonReport,
  parseCliArguments,
  runConform,
} = await loadImplementation();

if (entry) {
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
