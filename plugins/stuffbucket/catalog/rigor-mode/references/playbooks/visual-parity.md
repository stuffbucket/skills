# Visual parity

Treat the baseline as immutable and verify equivalence with image comparison.

1. Capture baseline states before migration.
2. Do not alter the baseline, harness, or component structure merely to make a diff pass.
3. Migrate shared primitives first, then one component at a time.
4. Capture each target state on the same surface and compare images.
5. Investigate every nonzero delta. Do not claim parity by eye.
6. Report each component, baseline location, diff result, and remaining work.
