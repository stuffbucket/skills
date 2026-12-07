---
name: noodle-plan
description: "Use when a feature, refactor, migration, or architectural change needs a phased implementation plan; the deliverable is a plan and no implementation occurs."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/plan"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Plan

Produce an implementation plan grounded in the repository. Do not implement it.

## Triage

An obvious one- or two-file change does not need a formal plan. Say so and stop. Continue for cross-cutting work,
new architecture, unclear boundaries, multiple viable approaches, or an explicit planning request.

## Process

1. Read project instructions and relevant principles or decision records.
2. State scope, exclusions, constraints, and a checkable definition of done. Ask only when a genuine product choice
   cannot be inferred or tested.
3. Explore affected code, callers, tests, data shapes, and infrastructure. Delegate broad independent reads when
   available.
4. Search the Stuffbucket catalog for domain skills and incorporate only relevant guidance.
5. Compare two or three architectural approaches when the decision is material. Recommend one with evidence.
6. Write phases sized around one behavior, function or type plus tests, or one bug fix. Keep dependencies explicit.
7. For each phase, name goal, files, data structures, exclusions, static checks, runtime proof, and edge cases.
8. Self-check that phases are independently verifiable, contain no implementation code, and do not hide shared
   mutable state. Split any phase that touches more than three files or needs more than five test cases.
9. Present the phase list and stop.

## Plan shape

For each phase include:

- **Goal**
- **Depends on**
- **Files and boundaries**
- **Data structures**
- **Applicable skills**
- **Changes**
- **Verification**
- **Out of scope**

Store the plan under the project's established plan location. If none exists, return it in the response rather than
inventing a persistent planning system.
