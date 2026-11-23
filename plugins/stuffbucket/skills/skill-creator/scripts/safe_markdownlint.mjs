#!/usr/bin/env node

import { main } from "markdownlint-cli2";

const status = await main({
  argv: process.argv.slice(2),
  directory: process.cwd(),
  logError: console.error,
  logMessage: console.log,
  noGlobs: true,
  noImport: true,
});

process.exitCode = status;
