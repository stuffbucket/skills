#!/usr/bin/env node
"use strict";
// Golden-corpus helper: echo arguments from a CommonJS script.
const path = require("path");

process.stdout.write(
  JSON.stringify({ argv: process.argv.slice(2), cwd: path.basename(process.cwd()), cjs: true }) + "\n",
);
