---
name: noodle-refine
description: "Use when backlog or todo items are too vague to execute and need a single focused clarification pass that turns them into self-contained prompts."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/refine"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Refine backlog items

1. Read the backlog and identify items that lack a problem, location, desired behavior, or done check.
2. Skip items that another agent could execute without additional context.
3. Infer answers from linked issues, plans, code, and recent decisions before asking the user.
4. For remaining ambiguity, ask one grouped round of concrete questions. Offer options when the tradeoff is known.
5. In autonomous work, choose reversible defaults and record assumptions instead of blocking.
6. Rewrite each item in place as a self-contained prompt with scope, constraints, and acceptance evidence.
7. Remove or archive items proven complete or obsolete only when the backlog convention authorizes it.
8. Report changed, skipped, removed, and still-blocked items.
