---
description: Turn a Stuffbucket mode (design, noodle, or rigor) on or off for this session
argument-hint: "[design|noodle|rigor|off]"
---
stuffbucket-mode: $ARGUMENTS

The Stuffbucket session hook reads the line above and adds its result to the context for this request.
Report that result in one sentence, then wait for the next request. If the context has no Stuffbucket mode
result for this request, say that the mode switch did not take effect.
