# Pause safely

1. Finish or back out the current atomic step. Start nothing new and stop delegates.
2. Take no new outward-facing or irreversible action merely to pause.
3. Make edits durable without discarding unrelated work. If committing was not authorized, leave the tree intact and
   record exact paths instead of creating a commit.
4. Write a resume note with goal, progress, evidence, state, next action, key files, and gotchas.
5. Report what is on disk, what remains only in the note, and the first action on resume.
