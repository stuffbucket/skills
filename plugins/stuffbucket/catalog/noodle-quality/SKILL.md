---
name: noodle-quality
description: "Use after implementation to independently accept or reject completed work based on scope, correctness, tests, runtime evidence, and project rules."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/quality"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Quality gate

Review completed work. Do not modify it unless the caller explicitly requests a fix round.

## Assessment pipeline

1. **Intent and scope.** Restate the intended outcome. Compare changed files and commits with the approved scope.
2. **Project rules.** Check repository instructions and generated-file contracts.
3. **Correctness.** Trace changed behavior, boundaries, error paths, and state transitions.
4. **Tests.** Run required tests. Confirm new behavior and relevant failure modes have behavioral coverage.
5. **Runtime evidence.** Exercise the real artifact when the change affects a user path. Compilation is not enough.
6. **Diff quality.** Flag unrelated edits, hidden compatibility paths, generated noise, and unproven complexity.
7. **Verdict.** Reject on a demonstrated user-visible bug, failed required gate, scope violation, or missing proof for
   load-bearing behavior. Keep minor suggestions non-blocking.

## Output

Return a typed verdict:

```json
{
  "verdict": "accept | reject | inconclusive",
  "blocking_findings": [],
  "non_blocking_findings": [],
  "checks": [],
  "scope": "clean | violated",
  "next_stage": "reflect | execute | investigate"
}
```

Each finding includes a path and line when available, concrete failure scenario, evidence, and recommended action.
Never silently repair the candidate during validation.
