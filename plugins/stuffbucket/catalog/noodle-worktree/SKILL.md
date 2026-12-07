---
name: noodle-worktree
description: "Use when concurrent sessions or autonomous work need branch isolation, or when listing, creating, merging, or safely cleaning Git worktrees without losing uncommitted work."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/worktree"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Worktree isolation

Use linked worktrees for concurrent write scopes. Read-only research and small single-agent edits do not require one.

## Safety first

- Run `git status --short --branch` before every branch, history, merge, or cleanup operation.
- If the tree contains changes you did not make, stop and surface them.
- Never use `git reset --hard`, `git clean -fd`, `git checkout -- <path>`, or careless `git restore`.
- Never delete or force-remove a worktree with tracked or untracked changes.
- Do not change the persistent shell into a worktree that another operation may remove. Prefer tool working-directory
  options, `git -C`, absolute paths, or a subshell.

## Create

1. Inspect existing worktrees with `git worktree list --porcelain`.
2. Choose a unique branch and path under the repository's established worktree directory.
3. Create it with `git worktree add -b <branch> <path> <base>` after verifying the base.
4. Install dependencies only through the repository's documented setup.

## Parallel teams

- Commit shared foundational phases before creating teammate worktrees, then base every teammate on that commit.
- Merge sub-agent branches into the lead's branch, never directly into trunk.
- Review and verify each teammate's diff before merging it into the lead branch.
- Keep the shared knowledge vault on the lead branch; do not branch it across teammate worktrees.

## Integrate

1. Verify and commit work inside the isolated branch only when requested.
2. Recheck both trees for uncommitted changes.
3. Integrate with the repository's documented merge or pull-request workflow. Do not force-push without explicit
   authorization.
4. Remove the worktree only after its work is merged or otherwise preserved and the user authorized cleanup.
5. Re-list and prune metadata.

Report the branch, path, base, checks, integration state, and anything held back.
