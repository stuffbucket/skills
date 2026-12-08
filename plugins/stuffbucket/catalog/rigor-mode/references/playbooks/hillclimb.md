# Hillclimb

Improve one measurable outcome through controlled iterations.

1. Freeze a representative workload, metric, direction, regression gate, and checkable stop predicate.
2. Build a repeatable harness, prove it distinguishes known cases, sample past noise, and record a baseline.
3. Keep a decision log with hypothesis, change, before, after, delta, tests, verdict, and note.
4. Run one hypothesis per iteration. Measure before and after with the frozen harness.
5. Keep a change only when it moves beyond noise and the regression gate stays green. Otherwise revert it fully.
6. Commit each accepted change separately when commits are requested.
7. On a plateau, change hypothesis category instead of stacking unmeasured tweaks.
8. Stop only when the predicate is met or remaining ideas are not worth their cost.

Report attempts, kept versus reverted changes, baseline to final, and the best remaining hypothesis.
