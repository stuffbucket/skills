# Feature

1. Trace the affected subsystem and name the user-visible outcome.
2. Name the data shape and function boundaries before logic.
3. Record a throughput checkpoint: blocking work, independent workstreams, shared mutable state, and the smallest
   safe decomposition. Mark genuinely inapplicable dimensions with a reason.
4. Compare alternatives when the design is contested. Prototype empirical forks instead of debating them.
5. Implement in verifiable units. Parallelize only disjoint ownership.
6. Verify on the real surface and run affected automated checks.
7. Shape commits in dependency order when commits are requested.

Report what changed, why this shape won, the throughput checkpoint, evidence, and open decisions.
