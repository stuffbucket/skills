# Trace forensics

Analyze an existing capture as a fixed dataset. Do not rerun it.

1. Identify the format and choose a parser.
2. Convert large captures into a queryable form before reading them manually.
3. Find dominant frames, call paths, retainer chains, blocked threads, or wait reasons.
4. Resolve symbols to source locations. If symbols are absent, state that limitation.
5. Diff paired captures when available. Otherwise label the strongest supported hypothesis as unconfirmed.
6. Return cited findings and artifact paths, not a fix.
