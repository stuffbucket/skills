# Autopilot stack

Run Autopilot full with two changes.

1. Do not merge. Stop when every pull request is green and independently verified at its current revision.
2. Stack a pull request only when it depends on the one below it. Rebase the root onto trunk and each child onto its
   parent only when authorized.
3. Re-verify any child whose effective patch changes after its parent moves.
4. Hand the verified stack to the user and make no further pushes without a new instruction.
