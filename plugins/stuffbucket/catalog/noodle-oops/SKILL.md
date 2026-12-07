---
name: noodle-oops
description: "Use when builds, tests, tooling, configuration, caches, locks, or orchestration state break and an infrastructure-focused reproduce-diagnose-fix-verify flow is needed."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/oops"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Oops

Fix infrastructure failures through evidence.

## Flow

1. **Reproduce.** Run the failing command and capture the exact error. Repeat only when testing intermittency.
2. **Diagnose state first.** Check process state, environment and tool versions, configuration, lock files, caches,
   generated files, and incomplete writes before changing product code.
3. **Find the root cause.** Identify the first incorrect state or transition. Do not use force, skip, or no-verify
   flags to hide it.
4. **Fix.** Make the smallest change that restores the invariant. Search for the same pattern elsewhere.
5. **Verify.** Re-run the original command and related checks. Confirm the failure is gone for the right reason.
6. **Record.** If the issue can recur, encode detection or prevention structurally.
7. **Commit.** Commit only when requested. Describe the root cause rather than the symptom.

Report pre-existing failures separately. Do not claim they were introduced by the current work.
