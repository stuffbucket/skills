# Bug fix

Be scientific. Every shipped line must trace to evidence.

1. Reproduce the bug on the matching surface and save the exact failing evidence.
2. Form hypotheses and eliminate them with the highest-information checks first. Instrument uncertain state.
3. Confirm the surviving mechanism. Do not ship speculative safeguards.
4. Name the smallest fix and the data shape it changes. Delegate a tightly scoped implementation when useful.
5. Add a failing behavioral regression test before the fix when the path is cheap and reliable.
6. Verify the original reproduction on the same surface, then run related regression checks.
7. Keep failing-test and fix commits separately when commits are requested.

Report the symptom, root cause, fix, failing-then-passing evidence, and any unverified surface.
