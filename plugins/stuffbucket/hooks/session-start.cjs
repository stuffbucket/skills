#!/usr/bin/env node

"use strict";

const process = require("process");
const { ROUTING_POLICY } = require("../router/routing-policy");

const output = {
  hookSpecificOutput: {
    hookEventName: "SessionStart",
    additionalContext: `<EXTREMELY_IMPORTANT>\n${ROUTING_POLICY}\n</EXTREMELY_IMPORTANT>`,
  },
};

process.stdout.write(`${JSON.stringify(output)}\n`);
