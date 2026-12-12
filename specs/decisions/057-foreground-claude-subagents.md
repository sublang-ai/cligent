<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-057: Foreground Claude Subagents

## Status

Accepted (2026-12-12).
Amends [DR-028](028-subagent-model.md), [DR-029](029-subagent-effort.md).

## Context

Claude Code normally launches an Agent call in the background and delivers the report in a later turn [[1]].
With Agent SDK 0.3.325 and Claude Code 2.1.325, omitting `run_in_background` reproduced a successful result saying the subagent was still running, followed by a second successful result with its answer.
The first ordinary result ends a Cligent run [[claude-code-24](../packages/adapters/claude-code.md#claude-code-24)], so a host can miss the answer even when the prompt asks for it.

## Decision

Request foreground execution for local Agent calls, including the Task alias, even when the model asks to run in the background [[claude-code-99](../packages/adapters/claude-code.md#claude-code-99)].
The turn boundary applies equally with and without `subagentModel`.
This narrows the omission guarantees of [DR-028](028-subagent-model.md) and [DR-029](029-subagent-effort.md) to model and effort tuning, registered definitions and delegation guidance.

Changing the prompt alone leaves the choice to the model.
Updating only the tool input through the SDK hook preserves normal permission evaluation [[2]].
The session-wide `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` switch would also disable background commands [[3]].
Waiting for stream exhaustion would tie completion to unrelated background work, and a successful result alone cannot identify a pending report.

## Consequences

The parent can use the child's report in the same turn at the cost of waiting for the call.
The existing terminal, usage and cancellation rules stand.
This request cannot force a remote or otherwise background-only task into the foreground and provides no general wait for work outside the Agent tool.

## References

[1]: https://code.claude.com/docs/en/agent-sdk/subagents#choose-whether-claude-waits-for-subagents "Claude Agent SDK subagent completion"
[2]: https://code.claude.com/docs/en/agent-sdk/hooks#modify-tool-input "Claude Agent SDK tool input updates and permission evaluation"
[3]: https://code.claude.com/docs/en/sub-agents#let-claude-wait-for-a-subagent "Claude Code background task controls"
