#!/usr/bin/env node
/* global process */
"use strict";
// Golden-corpus helper: .cjs resources run with node.
const path = require("path");

process.stdout.write(`cjs-ext ${process.argv.length - 2} ${path.basename(process.cwd())}\n`);
