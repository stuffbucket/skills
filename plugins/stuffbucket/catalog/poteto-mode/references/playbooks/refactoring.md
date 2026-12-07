# Refactoring

Change structure without changing behavior.

1. Pin existing behavior with a characterization test, snapshot, or equivalence harness.
2. Name the missing structure and the target shape you would build today.
3. Delete dead code, one-caller wrappers, duplicate validation, and orphan references first.
4. Move in small steps while the behavior pin stays green.
5. Migrate every caller and delete the old API in one wave. Do not leave compatibility shims.
6. Prove equivalence on the real artifact, not only through compilation.
7. Keep the change only if it reduces reader load.

Split any newly discovered feature or bug into separate work.
