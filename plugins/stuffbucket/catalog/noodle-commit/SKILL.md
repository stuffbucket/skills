---
name: noodle-commit
description: "Use when the user asks to create a commit or commit message, save a logical change in Git history, or format a conventional commit without including unrelated work."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/commit"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Commit safely

Create one conventional commit per logical change.

1. Run `git status --short --branch` and inspect the diff before staging.
2. If changes you did not make are present, leave them untouched and surface them.
3. Verify the required checks for the staged change.
4. Stage explicit paths, never everything by default.
5. Inspect the staged diff and check for secrets, generated noise, unrelated edits, and accidental deletions.
6. Write `type(scope): subject` followed by a body that explains what changed and why.
7. Do not mention the coding assistant, add decorative symbols, or include unsupported claims.
8. Create the commit only when the user asked for it. Never bypass hooks.
9. Read back the commit summary and report its hash and checks.

Common types are `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, and `build`. Follow repository-specific rules when
they differ.
