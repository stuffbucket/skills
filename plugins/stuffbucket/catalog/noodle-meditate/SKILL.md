---
name: noodle-meditate
description: "Use after several reflection cycles to audit a project's knowledge vault, instructions, memory, and skills for stale, redundant, low-value, verbose, or structurally enforceable content."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/.agents/skills/meditate"
  source-commit: "82d2921c52370f23f29086de81ccfb600939c037"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
---

# Meditate

Audit the knowledge system. A lean, precise vault beats a comprehensive but noisy one.

## Quality bar

A note earns its place when it is high-signal, frequent enough to recur, or high-impact when wrong. Prefer deletion,
merging, and structural enforcement over accumulation.

## Process

1. Build snapshots when bulk review is useful. Through Stuffbucket, call `get_skill` with `name` set to
   `noodle-meditate`, `resource` set to `scripts/snapshot.sh`, `execute` set to `true`, and `scriptArgs` set to
   `["<input-dir>", "<output.md>"]`. A host with direct package-file access may instead run
   `sh scripts/snapshot.sh <input-dir> <output.md>`. If execution is unavailable, enumerate Markdown files with the
   host's file tools, sort them by relative path, exclude the output file, and concatenate each as
   `=== relative/path.md ===` followed by its contents.
2. Run a read-only audit of notes, project instructions, and authorized memory for staleness, redundancy, verbosity,
   orphaning, and facts now encoded in code. The audit returns a report and makes no edits.
3. If at least three actionable findings remain, run a separate read-only synthesis pass for missing links, principle
   tensions, recurring patterns, and skill contradictions. A proposed principle must be independent of existing
   principles, supported by at least two separate notes, and actionable; a domain-specific restatement does not count.
4. Verify every factual claim against the current repository.
5. Route skill-specific learning to the skill and enforceable learning to code, lint, tests, or scripts.
6. Apply only high-confidence reversible edits. Surface ambiguous principle rewrites and deletions for review.
7. Update indexes and remove stale generated state only inside the authorized project scope.

Report counts and paths for pruned, condensed, merged, linked, structurally encoded, and deferred findings.
