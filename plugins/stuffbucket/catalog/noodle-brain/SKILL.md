---
name: noodle-brain
description: "Use when a project maintains a brain or knowledge vault and durable architecture, principles, gotchas, plans, or decisions need to be read, written, linked, or pruned."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/brain"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Project brain

Maintain durable project knowledge. Do not create a brain directory unless the project already uses one or the user
asks for it.

## Before writing

1. Read the root index and the topic's nearest index.
2. Search for an existing note to update.
3. Apply the durability test: would this improve a different future task?
4. Prefer a structural rule, test, script, or skill update when it can enforce the lesson.

## Conventions

- Keep one topic per file with lowercase hyphenated names.
- Use concise bullets and plain Markdown.
- Link related notes with the vault's existing link style.
- Make every note reachable from the root index.
- Keep plan-specific state in the plan, skill mechanics in the skill, and follow-up work in the backlog.
- Delete or merge stale and overlapping notes instead of accumulating variants.

Never store credentials, private transcripts, speculative claims, completed session state, or facts obvious from code and
git history.
