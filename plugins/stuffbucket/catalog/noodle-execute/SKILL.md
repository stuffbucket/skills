---
name: noodle-execute
description: "Use when implementing a clearly scoped task or approved plan phase with decomposition, safe isolation, verification, scope discipline, and a completion packet."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/execute"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Execute

Implement the bounded scope and do not stop at a self-reported success.

## Process

1. Read the user request or approved plan phase. State what changes and what does not.
2. Inspect `git status` before branch, history, merge, or worktree operations. Preserve unrelated work.
3. Decompose only when changes are independently verifiable. Keep coupled types and callers with one owner.
4. Use worktree isolation for concurrent or autonomous edits. Do not create a second worktree when already inside
   the assigned isolated checkout.
5. Name data shapes and boundaries before logic. Implement the smallest complete change.
6. Write or update behavior-focused tests. Avoid speculative compatibility paths and unrelated cleanup.
7. Run the affected fast checks, then the repository's required suite. Exercise the real user path when feasible.
8. Review the diff against the stated scope. Remove accidental or generated noise.
9. Commit only when requested, using `noodle-commit`.

## Delegation

Delegate only disjoint work with precise paths, contracts, and done checks. For parallel write scopes, follow the
parallel-team ordering and merge rules in `noodle-worktree`. Never use another agent to bypass a permission denial.
Review every returned diff and verify it locally.

## Completion packet

Return:

- implemented scope and exclusions;
- changed files;
- tests and runtime checks with outcomes;
- unresolved risks or pre-existing failures;
- recommended next stage, normally `noodle-quality`.
