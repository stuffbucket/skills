---
name: noodle-todo
description: "Use when adding, editing, completing, archiving, or listing project backlog items in a Markdown todo file while preserving permanent IDs and plan links."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/todo"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Manage todos

Use the project's existing backlog file and format. If the project has none, propose this minimal shape before
creating it:

```markdown
# Todos

<!-- next-id: 1 -->

## Open

1. [ ] Self-contained task description
```

## Operations

- **Add:** read `next-id`, append the new item under the requested section, then increment the marker.
- **Complete:** change the checkbox, append the completion reason or evidence, and move it to the established archive.
- **Edit:** replace only the requested description and preserve plan links and permanent IDs.
- **List:** summarize open items by section, dependency, and blocker without rewriting the file.

Never renumber or reuse IDs. Do not silently move items between sections. Remove empty sections only when the local
convention does so.
