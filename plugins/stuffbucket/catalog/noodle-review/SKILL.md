---
name: noodle-review
description: "Use when reviewing a plan or code change for architecture, correctness, tests, performance, and project rule compliance; the review is the deliverable and no edits are made."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/review"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Review

Do not make changes. Return findings grounded in the intended outcome.

## Process

1. Read project instructions and state the review intent and scope.
2. Inspect the diff, affected callers, tests, and relevant runtime paths.
3. For large changes, delegate independent areas and synthesize the evidence yourself.
4. Review architecture and boundaries, correctness and error handling, behavioral tests, performance, security, and
   operational impact.
5. Verify every potential issue. Drop style preferences and speculative concerns that lack a failure scenario.
6. Rank findings by severity.

## Finding format

For every issue include:

1. path and line;
2. defect statement;
3. concrete input or state that fails;
4. expected versus actual behavior;
5. evidence and confidence;
6. recommended action and realistic alternatives when tradeoffs matter.

If no verified findings survive, say so and list the checks performed. Do not invent issues to fill sections.
