<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-057: Foreground Claude Subagents

## Status

Accepted (2026-12-12); revised (2027-01-02).
Amends [DR-028](028-subagent-model.md), [DR-029](029-subagent-effort.md).

## Context

Claude Code normally launches an Agent call in the background and delivers the report in a later turn [[1]].
With Agent SDK 0.3.325 and Claude Code 2.1.325, omitting `run_in_background` reproduced a successful result saying the subagent was still running, followed by a second successful result with its answer.
In a run without Workflow calls, the first ordinary result ends the run [[claude-code-24](../packages/adapters/claude-code.md#claude-code-24)], so a host can miss the answer even when the prompt asks for it.

## Decision

Request foreground execution for every new Agent call, including the Task alias, with or without `subagentModel` [[claude-code-99](../packages/adapters/claude-code.md#claude-code-99)].
Include requests for remote isolation because Claude Code can fall back to a local launch.
This narrows the omission guarantees of [DR-028](028-subagent-model.md) and [DR-029](029-subagent-effort.md) to model and effort tuning, registered definitions and delegation guidance.

In auto mode, disable background tasks for the query before Claude chooses tools [[2]].
Auto mode can deny a hook rewrite because the server reviewed different input [[3]].
Relying on the model to retry costs a turn and can fail, and granting permission in the hook would bypass that review.
In other modes, change only the Agent input so background commands remain available under the caller's settings [[4]].
Apply neither control when the run excludes the Agent tool.

Changing the prompt alone leaves the choice to the model.
Waiting for stream exhaustion would tie completion to unrelated background work, and a successful result alone cannot identify a pending report.

## Consequences

The parent can use the child's report in the same turn.
Foreground subagents can use a larger built-in tool set, with permission requests subject to the run's policy [[5]].
The existing terminal, usage and cancellation rules stand.

- In auto mode with the Agent tool available, the session switch also disables background Bash, PowerShell and forked skills, and prevents automatic backgrounding of timed-out commands and long MCP calls [[2]].
- With background tasks enabled, a `background: true` definition can override the foreground request [[5]], and a `SendMessage` resume runs in the background outside the Agent hook [[6]].
- An actual remote launch can still run in the background. Neither control waits for unrelated work such as Monitor or MCP tasks [[2]].

## References

[1]: https://code.claude.com/docs/en/agent-sdk/subagents#choose-whether-claude-waits-for-subagents "Claude Agent SDK subagent completion"
[2]: https://code.claude.com/docs/en/env-vars "Claude Code environment variables, including CLAUDE_CODE_DISABLE_BACKGROUND_TASKS"
[3]: https://code.claude.com/docs/en/hooks#pretooluse-updatedinput-in-auto-mode "PreToolUse input changes in auto mode"
[4]: https://code.claude.com/docs/en/agent-sdk/hooks#modify-tool-input "Claude Agent SDK tool input updates and permission evaluation"
[5]: https://code.claude.com/docs/en/sub-agents "Claude Code subagent definitions, tools and permissions"
[6]: https://code.claude.com/docs/en/agent-sdk/typescript#sdktaskstartedmessage "Claude Agent SDK task starts and resumed subagents"
