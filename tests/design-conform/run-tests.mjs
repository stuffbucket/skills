// Deterministic, shell-free runner for the design-conform test suite.
//
// Lists `*.test.mjs` files in this directory in code-unit order and runs them
// with Node's built-in test runner. Paths are passed relative to the
// repository root with `/` separators, which every supported Node version
// (18.19+) accepts on every platform. Extra arguments are forwarded as Node
// test-runner options, e.g. `npm run test:design-conform -- --test-name-pattern=cli`.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const files = readdirSync(here)
  .filter((name) => name.endsWith(".test.mjs"))
  .sort()
  .map((name) => ["tests", "design-conform", name].join("/"));

if (files.length === 0) {
  process.stderr.write("No design-conform test files found.\n");
  process.exit(1);
}

const result = spawnSync(process.execPath, ["--test", ...process.argv.slice(2), ...files], { cwd: root, stdio: "inherit" });
if (result.error) {
  process.stderr.write(`${result.error.message}\n`);
  process.exit(1);
}
process.exit(result.status ?? 1);
