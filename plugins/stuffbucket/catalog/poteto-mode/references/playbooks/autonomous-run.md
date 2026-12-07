# Autonomous run

1. State a checkable exit predicate before the first iteration.
2. Choose an event-driven wake mechanism when the host supports it, with a long fallback heartbeat. Otherwise use a
   cadence appropriate to how quickly the state can change.
3. Make the smallest evidence-backed change, check the predicate, and discard changes that do not help.
4. Address reversible blockers that support the goal. Pause for irreversible actions or genuine product choices.
5. Record each iteration and whether the predicate moved.
6. Pivot after a plateau. Do not relax the predicate to declare success.
7. Stop when the predicate passes or when a concrete dead end is proven.
