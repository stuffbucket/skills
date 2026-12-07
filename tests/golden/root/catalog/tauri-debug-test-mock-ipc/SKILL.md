---
name: tauri-debug-test-mock-ipc
description: "Use when unit-testing the frontend of a Tauri v2 app under jsdom/happy-dom — intercepting `invoke()` calls with `mockIPC`, faking multiple windows with `mockWindows`, spying on `__TAURI_INTERNALS__.invoke` for call-count assertions, simulating Rust→JS events with `shouldMockEvents` (Tauri 2.7+), wiring `clearMocks()` into `afterEach`, polyfilling `globalThis.crypto.subtle` under jsdom, and the Vitest-vs-bun-test compatibility notes."
---

# tauri-debug-test-mock-ipc

Golden-corpus stub for `tauri/tauri-debug-test-mock-ipc`. The real instructions are not needed to freeze router behaviour.
