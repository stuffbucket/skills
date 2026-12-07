---
name: noodle-codex
description: "Use when the user explicitly wants Codex CLI for bounded analysis, mechanical edits, parallel work, or an independent model pass while the current agent retains review and verification ownership."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/codex"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Codex CLI delegation

Use the installed Codex CLI and project configuration. Do not hard-code a model version that the project did not
request.

## Process

1. Confirm the CLI exists and inspect its local help for current flags. Do not infer a stale command shape.
2. Run `git status --short --branch` and record unrelated changes before delegation.
3. Give Codex a bounded brief with goal, allowed paths, forbidden paths, project instructions, done checks, and whether
   edits are allowed.
4. Use read-only execution for analysis. Grant workspace writes only for an authorized editing task. Do not broaden
   network or filesystem access without need.
5. Capture output in a temporary file or the host's background-task result. Do not poll with short sleep loops.
6. After completion, inspect the actual diff and status. Never trust a self-reported file list.
7. Run the required checks yourself and revert or repair out-of-scope edits without discarding unrelated work.
8. Report the delegation command class, result, changed paths, and verification.

Never send secrets or private user details in the prompt. Never use Codex to bypass a permission denied in the current
session.
