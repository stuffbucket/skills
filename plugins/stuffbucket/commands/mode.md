---
description: Turn a Stuffbucket mode (noodle or poteto) on or off for this session
argument-hint: "[noodle|poteto|off]"
---
stuffbucket-mode: $ARGUMENTS

The Stuffbucket session hook reads the line above and adds its result to the context for this request.
Report that result in one sentence, then wait for the next request. If the context has no Stuffbucket mode
result for this request, say that the mode switch did not take effect.
