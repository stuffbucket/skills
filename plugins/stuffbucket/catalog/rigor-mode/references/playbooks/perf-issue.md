# Performance issue

1. Capture a representative baseline and record workload, environment, sample count, and noise.
2. Trace the measured path. Try, in order: stop unused work; avoid repeating it; do less; defer it; hide it off the
   critical path; run independent work concurrently; make it cheaper.
3. Stop at the first approach that meets the target without harming behavior.
4. Implement one evidence-backed change at a time.
5. Capture the post-change measurement with the same harness and compare artifacts.
6. Run correctness checks and explain the number.

Report baseline, final value, delta, confidence or noise, workload, and artifact paths.
