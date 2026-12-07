#!/usr/bin/env node
// Golden-corpus helper: echo arguments from an ES module.
import path from "node:path";
import process from "node:process";

process.stdout.write(
  JSON.stringify({ argv: process.argv.slice(2), cwd: path.basename(process.cwd()), esm: true }) + "\n",
);
process.exitCode = process.argv.includes("--exit-7") ? 7 : 0;
