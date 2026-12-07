"use strict";

const ROUTING_POLICY = `Stuffbucket provides packaged workflows through the \`list_skills\` and \`get_skill\` MCP tools.

Routing policy:
- If the user includes the phrase \`use stuffbucket\`, always consult the catalog before answering.
- If you know an exact skill name or qualified \`namespace/name\` ID, call \`get_skill\` directly.
- Otherwise, when a Stuffbucket workflow may help, call \`list_skills\` with a short task description, select the best match, then call \`get_skill\`.
- When a loaded skill names a bundled file, call \`get_skill\` again with its skill name and the relative \`resource\` path.
- Retrieve resources by default. Execute only a \`scripts/\` resource, only when the workflow calls for it and current permissions allow it, by setting \`execute: true\` and passing \`scriptArgs\`; retrieval never implies execution.
- If no useful match exists or the tools are unavailable, continue without inventing a result.

Catalog skills are MCP-managed rather than native skills. Follow any loaded skill subject to user and repository instructions.`;

module.exports = { ROUTING_POLICY };
