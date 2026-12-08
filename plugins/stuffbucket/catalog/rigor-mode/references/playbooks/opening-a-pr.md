# Opening a pull request

Opening a pull request is outward-facing. Confirm authorization unless the user already asked for it.

1. Run `git status` and keep unrelated changes out of the branch and commits.
2. Verify the current branch, base, and required checks.
3. Use a conventional title: `type(scope): subject`.
4. Keep the body under about 40 lines with applicable headings in this order: `Why`, `What changed`, `Scope`,
   `Tradeoffs`, `Blast Radius`, `Verification`.
5. Include only rejected alternatives a reviewer would otherwise ask about.
6. Open ready for review unless the user asked for a draft.
7. Report the URL and checks run. Opening a PR does not authorize merging or continued babysitting.
