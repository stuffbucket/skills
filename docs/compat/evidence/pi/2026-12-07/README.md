# Pi Compatibility Evidence — 2026-12-07

## Verdict

**Partial: offline pass, live fail** for Pi `1.7.0` on Node `24.22.3`, Linux ARM64.

- Native Agent Skills: Pi discovered one explicit `SKILL.md` from the read-only Stuffbucket plugin as the RPC command
  `skill:noodle-testing` with source `skill`.
- Built-in stdio MCP: `pi mcp list --json` connected to `stuffbucket` and reported exactly `get_skill` and
  `list_skills`.
- MCP configuration boundaries: the default exposure was `codemode`, and a literal `${PLUGIN_ROOT}` argument remained
  unexpanded.
- Live model acceptance: **failing.** Pi reached host inference and the model called `mcp__stuffbucket__get_skill`, but
  it filled the optional fields with empty defaults. The server rejects `resource: ""` and the probe rejects the extra
  fields, so the run never reaches the completion marker.

The live failure is not caused by this revision. The same run fails on `main` at `84027ad` with the earlier probe
skill, `git-workflow-skill`. The [2026-12-03 evidence](../2026-12-03/README.md) passed with the same Pi version and
model name, so the change is in what the model sends.

Evidence expires on **2027-03-07** under the 90-day compatibility policy, or earlier if the Pi minor version or
Stuffbucket packaging changes.

## Environment

| Item | Value |
| --- | --- |
| Pi package | `@earendil-works/pi-coding-agent@1.7.0` |
| Node | `v24.22.3` |
| Container OS | Debian GNU/Linux 12 (bookworm) |
| Container architecture | `arm64` |
| Docker client / server | `29.9.3` / `29.5.2` |
| Base image | `node:24.22.3-bookworm-slim` |
| Base image index digest | `sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530` |
| ARM64 base manifest | `sha256:221646a62126710eec41d5acdb3e220ce1f16fa0a5ae223ebe339853a78b4824` |
| Probe image platform manifest | `sha256:688ab4fd15abc13c06faaf4801f33c3cc34dc5fe8603273f23f1acf14db3dca4` |
| Probe image index digest | `sha256:4fdbffd9221e33f2262246d669e57aa5dfa3d1fa391d20c229a74e8a55eae451` |
| Stuffbucket | `0.5.0`, working tree on `84027ad` with the catalog skill removals |
| Additional Pi packages | None |
| Live model | `gpt-5.6-sol-fast` through `openai-responses` at `http://host.docker.internal:4141/v1` |

## Commands

```sh
mise exec -- pnpm run verify:pi
mise exec -- pnpm run verify:pi:live
```

The probe method is unchanged from the [2026-12-03 evidence](../2026-12-03/README.md). Only the probe skill changed,
from the removed `git-workflow-skill` to `noodle-testing`.

## Results

`probe.json` is the offline probe's output. `live-probe.json` records the failing live call:

```json
{"name": "noodle-testing", "namespace": "general", "resource": "", "execute": false, "scriptArgs": []}
```

Sent alone, `resource: ""` returns `resource must be a non-empty string.`, and `scriptArgs: []` without
`execute: true` returns `scriptArgs requires execute: true.` A call with only `name` and `namespace` succeeds.

## Follow-up

Restoring the live result needs either `get_skill` to treat empty optional fields as omitted, or a model that leaves
them out. That is a server behavior change, tracked separately from this evidence.
