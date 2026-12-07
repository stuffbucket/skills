---
name: noodle-ruminate
description: "Use when the user asks to mine authorized project conversation history for recurring corrections, preferences, technical learnings, workflow friction, or missing skills not already captured."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/ruminate"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Ruminate

Mine only conversation history the user authorized for the current project. Never scan unrelated workspaces or upload
private transcripts to an external service.

## Process

1. Read the existing project knowledge snapshot so already-captured topics can be excluded.
2. Identify transcript roots from the active host or paths the user supplied. Constrain every read to the current
   project.
3. Extract user requests, corrections, decisions, and final outcomes into bounded local batches. Strip tool noise and
   secrets from derived notes.
4. Analyze batches independently when volume justifies it. Ask for recurring corrections, preferences, codebase
   gotchas, workflow friction, and wished-for capabilities.
5. Deduplicate and cross-reference existing knowledge.
6. Keep only findings supported by repeated evidence, a factual correction, or high impact. One-off incidents are
   usually noise.
7. Present every surviving finding for approval in a table with the finding, frequency or evidence, and proposed
   destination or action.
8. Persist only findings the user approves. Route them to structural enforcement, project brain, skill changes, user
   preferences, or backlog.
9. Delete temporary extracts when finished.

Quote only the minimum needed evidence and identify its local source path. Do not preserve secrets or third-party
personal data.
