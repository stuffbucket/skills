---
name: noodle-adversarial-review
description: "Use when a large diff, plan, or high-risk change needs independent reviewers to challenge correctness, architecture, and unnecessary complexity before a lead verdict."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/adversarial-review"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Adversarial review

Challenge whether the work achieves its stated intent. Do not modify the candidate.

## Lenses

- **Skeptic:** find concrete counterexamples, missing failure modes, and unsupported claims.
- **Architect:** examine boundaries, ownership, data flow, state, and downstream effects.
- **Minimalist:** find scope creep, unnecessary layers, compatibility paths, and simpler designs.

Size the review by changed lines and files:

| Size | Threshold | Lenses |
| --- | --- | --- |
| Small | Fewer than 50 lines across 1-2 files | 1 |
| Medium | 50-200 lines across 3-5 files | 2 |
| Large | More than 200 lines or more than 5 files | 3 |

Use all three lenses for a high-risk change regardless of size.

## Process

1. State intent, scope, and acceptance criteria.
2. Give each reviewer the same candidate and a distinct lens. Use independent model providers when available and
   proportionate; otherwise use fresh isolated reviewers.
3. Require concrete paths, lines, failure scenarios, and evidence. Reviewers return findings only.
4. Confirm every reviewer completed. Record missing or failed lanes.
5. Deduplicate findings and adversarially verify each one.
6. Render a lead judgment that accepts, rejects, or narrows each finding. Independence does not make a finding true.

Return the lane roster, verified findings, rejected false positives, unresolved disagreements, and final verdict.
