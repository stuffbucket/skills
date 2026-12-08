---
name: noodle-testing
description: "Use when reproducing bugs, writing behavior-focused tests, fixing failing tests, selecting test layers, creating fixtures or test doubles, or verifying changes with a test-first workflow."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/testing"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Testing

Prove the problem before solving it when a stable local reproduction is practical.

## Bug-first workflow

1. Reproduce the behavior and save the exact failure.
2. Write the smallest behavioral test that fails for the right reason.
3. Keep the failing test separate from the fix in history when commits are requested.
4. Implement the root-cause fix.
5. Run the focused test, related suite, and real user path.
6. Confirm the test would fail if the bug returned.

## Test design

- Assert observable outputs, state transitions, and side effects rather than private implementation.
- Cover success, boundaries, and plausible failures named by the contract.
- Choose unit tests for pure logic, integration tests for boundaries, and end-to-end tests for load-bearing flows.
- Prefer deterministic fixtures. Record and explain any intentionally regenerated expected output.
- Fake only external boundaries such as the network, filesystem, database, and clock. Never fake the code under test.
  Prefer injecting a dependency over patching it, and reset fakes between tests.
- When a test fails, decide whether its expectation or the code is wrong before editing either. Run it alone to rule
  out order dependence.
- Use repository-documented commands. Do not guess a framework from a filename.
- Never bypass a failing test or weaken an assertion to make a run green.

Report commands, pass and fail counts, skipped tests, runtime evidence, and coverage gaps.
