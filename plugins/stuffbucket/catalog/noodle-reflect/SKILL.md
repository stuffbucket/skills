---
name: noodle-reflect
description: "Use when wrapping up a substantial task, after a correction or failure, or when durable codebase knowledge or workflow improvements should be captured."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/reflect"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Reflect

Review the completed session and persist only durable lessons.

## Process

1. Read the project's existing knowledge index or memory convention before writing.
2. Scan for corrections, architectural decisions, codebase gotchas, tool behavior, repeated friction, and manual
   steps that should become mechanisms.
3. Skip one-off details, completed task state, facts already captured, and information visible in code or history.
4. Ask whether each lesson can become a type, lint rule, test, script, metadata field, or runtime check. Prefer that
   structural form.
5. Route remaining lessons to project knowledge, the relevant skill, a user preference store, or a backlog item.
6. Update indexes for files added, moved, or removed.
7. Report exactly what was persisted and why it will matter on a different task.

Do not save secrets, private transcript content, temporary paths, or speculative conclusions.
