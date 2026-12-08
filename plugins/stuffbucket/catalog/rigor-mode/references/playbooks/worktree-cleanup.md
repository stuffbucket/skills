# Worktree cleanup

Cleanup can destroy uncommitted work. Inspect first and get explicit approval before removal.

1. Run `git status` in the primary worktree and list every worktree from Git rather than guessed paths.
2. Classify each by branch, merge or patch-equivalence state, age, size, uncommitted changes, and known active use.
3. Treat the classification as advice, not permission. User-designated active work always wins.
4. Never remove a worktree with tracked or untracked changes until the user reviews the paths and approves loss or
   preservation.
5. Remove only the confirmed set with the least destructive supported command, then prune metadata.
6. Re-list worktrees and report reclaimed space. Do not clean unrelated caches or simulator data without separate
   authorization.
