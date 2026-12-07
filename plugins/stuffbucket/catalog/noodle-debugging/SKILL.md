---
name: noodle-debugging
description: "Use for errors, failures, unexpected behavior, flaky results, or investigations that require systematic root-cause diagnosis rather than speculative fixes."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/debugging"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Debugging

Trace the first incorrect state. Never paper over a symptom.

1. Reproduce the exact failure on the matching surface.
2. Read the complete error, stack, logs, and source locations before forming a theory.
3. Check persistent state, environment, configuration, caches, locks, and recent changes before assuming code is
   wrong.
4. Reduce to the smallest failing case. Change one variable at a time.
5. Rank hypotheses and run the highest-information discriminator first.
6. Instrument uncertain values and transitions. Do not guess from source when runtime evidence is available.
7. Fix the root cause and add a behavioral regression test when practical.
8. Re-run the original reproduction, affected tests, and the real user path.
9. Search for the same pattern elsewhere or make it structurally impossible.

Anti-patterns include bypass flags, unbounded retry loops, shotgun edits, and null guards that do not explain why the
value is absent.
