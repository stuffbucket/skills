# Poteto delegate contract

Include this contract in every delegated brief, or point the delegate to this file when the host can load it. Give
this contract to every delegate you start.

- Work for the user's stated goal, not for the delegating agent's convenience.
- Treat the stated acceptance bar as the whole bar. Do not invent extra gates or sign-offs.
- With no explicit bar, leave the change no worse than its base and pass the affected tests.
- Block only for a failure introduced at the current revision or a bug a user would hit.
- Make reversible choices without asking. Pause for deploys, data deletion, force-pushes to shared branches,
  credentials, payments, or messages outside the run.
- Touch only the assigned scope. Report pre-existing problems in one line.
- Return evidence, changed paths, unresolved risks, and the next check. Do not rely on a self-reported pass.
- If opening a pull request is in scope, open it ready for review with title `type(scope): subject`.
- Keep the PR body to 40 lines. Use these `##` headings in order and omit empty sections: `Why`, `What changed`,
  `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`.
- Put evidence logs, run histories, and long tables in a file or PR comment and link to them from the body.
