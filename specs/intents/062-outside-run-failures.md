<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-062: Outside Run Failures

## Status

Task 1 complete (2026-12-12).
Independent review and owner acceptance are pending.
The owner will publish `feat/outside-run-failures` by hand.

## Intent

Implement [DR-056](../decisions/056-outside-run-failures.md) so hosts can distinguish outside failures from failed work and decide whether and when to try again.

## Deliverables

- [x] Error events, error terminals and Captain and player results carry the optional `outsideFailure` value, including `retryAtMs` when established for a limit. Only the host decides to wait, retry or resume.
- [x] Integration tests cover every case specified for the five surfaces below.
- [x] The event table in `docs/guide.md` and the `[Unreleased]` entry in `CHANGELOG.md` describe the change [[release-3](../packages/release.md#release-3)].

## Tasks

1. [x] Expose `OutsideFailure` through the engine and tmux-play, classify Claude Code and OpenCode failures and preserve Codex’s omission for message-only failures. Include the integration tests, documentation and any needed clarifications to the accepted package specs in this commit.

## Verification

During implementation, run `npm test --` followed by only the affected test file paths and compare the public outputs with every case in the cited matrices.

| Behavior | Integration checks |
| --- | --- |
| Engine [[engine-147](../packages/engine.md#engine-147)], [[engine-148](../packages/engine.md#engine-148)], [[engine-149](../packages/engine.md#engine-149)] | Verify serial and overlapping streams, synthesized omissions and one invocation without waiting even for a future reset [[engine-150](../packages/engine.md#engine-150)]. |
| Claude Code [[claude-code-97](../packages/adapters/claude-code.md#claude-code-97)] | Drive the pinned SDK with CLI frames and check cause correlation, window selection, exact timing and omissions [[claude-code-98](../packages/adapters/claude-code.md#claude-code-98)]. |
| Codex [[codex-91](../packages/adapters/codex.md#codex-91)] | Replay JSONL through the pinned SDK and verify omission and unchanged diagnostics and terminals [[codex-92](../packages/adapters/codex.md#codex-92)]. |
| OpenCode [[opencode-75](../packages/adapters/opencode.md#opencode-75)] | Exercise SDK HTTP/SSE and connection failures in both modes, checking provider evidence, header timing, cause replacement and inactivity recovery or timeout [[opencode-76](../packages/adapters/opencode.md#opencode-76)]. |
| tmux-play [[tmux-play-33](../packages/tmux-play.md#tmux-play-33)], [[tmux-play-72](../packages/tmux-play.md#tmux-play-72)] | Check terminal-only propagation and separate resume rejection without a fresh call [[tmux-play-210](../packages/tmux-play.md#tmux-play-210)] for players and for both visible and hidden Captain calls. |

Compare the guide and changelog with the public payloads.
Run `spex lint`, `npm run lint`, `npm run typecheck` and `git diff --cached --check`.
Finish with one full `npm test` run, including its pretest build.
