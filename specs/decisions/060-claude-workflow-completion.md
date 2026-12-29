<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-060: Wait for Claude's Workflow Answer

## Status

Accepted (2026-12-29); revised (2026-12-29).

## Context

An Ultracode player in auto mode reported that its research was running and promised a design later.
Cligent ended the run at that successful turn, before Claude could answer with the research.

With Agent SDK 0.3.325 and Claude Code 2.1.325, the foreground controls for Agent and Task in [DR-057](057-foreground-claude-subagents.md) left Workflow asynchronous.
Loopback probes showed two ways Claude receives the report.

- A later turn returns a result whose notification origin identifies the workflow run.
- During an active turn the report can arrive alongside another tool result. The replayed user message identifies the workflow run and the turn's result can have no origin.

The task can finish before the launch turn's success arrives.
Claude can also stop a workflow with `TaskStop` before resuming an edited script [[2]].
The stopped task can emit its notice before the tool returns and never send a report.
With input closed the CLI can also hold results behind other background tasks and stop a workflow at its idle ceiling [[1]].
Neither the finish notice nor stream exhaustion identifies Claude's answer.

## Decision

Keep one query open with one user message and request replay so both delivery paths are observable [[claude-code-46](../packages/adapters/claude-code.md#claude-code-46)].
In every permission mode, accept a successful model result once each Workflow launched by the main conversation has delivered its report to Claude or stopped [[claude-code-102](../packages/adapters/claude-code.md#claude-code-102)].
Stopping one workflow releases just its report wait, leaving Claude free to answer or launch a replacement.
Match the SDK task run identifiers, independent of Ultracode, the wording of the reply and the state of other tasks.
Use the ending result's cumulative accounting once [[claude-code-24](../packages/adapters/claude-code.md#claude-code-24)].

Give each workflow an hour from its own launch to deliver its report [[claude-code-103](../packages/adapters/claude-code.md#claude-code-103)].
The last workflow can stop between turns without waking Claude, so also limit an idle gap after a provisional success with no reports left to one hour.
Keep caller cancellation and its 500 ms drain [[engine-35](../packages/engine.md#engine-35)] independent of these waits.

## Consequences

Claude can spend more than an hour on a sequence of workflows or on work after report delivery.
Interim text still streams, but a provisional success never becomes the answer retroactively.
The adapter owns closing the open query [[claude-code-104](../packages/adapters/claude-code.md#claude-code-104)].
The caller's environment, tool permissions and foreground Agent policy stay intact.

## References

[1]: https://code.claude.com/docs/en/headless#background-tasks-at-exit "Claude Code background tasks at exit"
[2]: https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.325/sdk-tools.d.ts "Claude Agent SDK WorkflowInput.resumeFromRunId"
