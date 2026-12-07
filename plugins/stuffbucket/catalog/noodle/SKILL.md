---
name: noodle
description: "Use when coordinating software work through the Noodle-inspired skill-only pipeline, choosing a stage such as schedule, plan, execute, quality, reflect, debug, review, testing, memory, or worktree isolation."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/noodle"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  mode: "noodle"
  mode-contract: "Stage contract"
---

# Noodle skill family

This is a skill-only adaptation of Noodle's orchestration workflow. It does not require the Noodle CLI, `.noodle`
runtime state, custom frontmatter, or a particular agent host.

## Core pipeline

1. **Schedule** chooses one actionable outcome and an ordered stage pipeline.
2. **Plan** resolves architecture and phase boundaries when the change is not obvious.
3. **Execute** implements bounded units and gathers evidence.
4. **Quality** independently accepts or rejects the result with diagnostics.
5. **Reflect** routes durable lessons into structure, project knowledge, skills, or backlog.

Use the smallest pipeline that fits. A small bug may need execute and quality only. For unplanned cross-cutting work,
run plan and adversarial review, then stop. A later scheduling cycle can run the approved plan through execute,
quality, and reflect. Never chain planning directly into implementation in one order.

## Router

| Need | Skill |
| --- | --- |
| Choose and order work | `noodle-schedule` |
| Write a plan without implementing | `noodle-plan` |
| Implement a bounded change | `noodle-execute` |
| Gate completed work | `noodle-quality` |
| Capture session lessons | `noodle-reflect` |
| Fix broken infrastructure | `noodle-oops` |
| Diagnose a technical failure | `noodle-debugging` |
| Isolate concurrent changes | `noodle-worktree` |
| Review code or plans | `noodle-review` |
| Challenge work independently | `noodle-adversarial-review` |
| Create safe commits | `noodle-commit` |
| Refine vague backlog items | `noodle-refine` |
| Manage the project backlog | `noodle-todo` |
| Remove formulaic AI prose | `noodle-unslop` |
| Drive tests and TDD | `noodle-testing` |
| Maintain project knowledge | `noodle-brain` |
| Discover relevant Stuffbucket skills | `noodle-find-skills` |
| Delegate bounded work to Codex CLI | `noodle-codex` |
| Audit the knowledge system | `noodle-meditate` |
| Mine authorized project history | `noodle-ruminate` |

## Stage contract

Each stage returns:

- the input scope it used;
- artifacts created or changed;
- checks run and exact outcomes;
- a verdict or next stage;
- blockers that require a human decision.

Do not simulate runtime events or write orchestration state files. The calling agent owns stage transitions.
