# Runtime forensics

Diagnose a live process. Do not fix it unless asked.

1. Capture the matching signal: CPU profile, heap snapshot, trace, logs, or another real artifact.
2. Reduce it to the hot path, retainer chain, blocked thread, or loop firing without input.
3. Confirm the mechanism with bounded instrumentation when safe.
4. Map the finding to a source file, symbol, and line.
5. Return the signal, reduced finding, proof, source location, and artifact paths.

Route confirmed causes to bug fix or performance work.
