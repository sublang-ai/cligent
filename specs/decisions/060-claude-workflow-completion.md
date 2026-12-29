<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-060: Wait for Claude's Workflow Answer

## Status

Accepted (2026-12-29).

## Context

An Ultracode player in auto mode reported that its research was running and promised a design later.
Cligent ended the run at that successful turn, before Claude could answer with the research.

With Agent SDK 0.3.325 and Claude Code 2.1.325, the foreground controls for Agent and Task in [DR-057](057-foreground-claude-subagents.md) left Workflow asynchronous.
Loopback probes showed two ways Claude receives the report.

- A later turn returns a result whose notification origin identifies the workflow run.
- During an active turn the report can arrive alongside another tool result. The replayed user message identifies the workflow run and the turn's result can have no origin.

The task can finish before the launch turn's success arrives.
With input closed the CLI can also hold results behind other background tasks and stop a workflow at its idle ceiling [[1]].
Neither the finish notice nor stream exhaustion identifies Claude's answer.

## Decision

Keep one query open with one user message and request replay so both delivery paths are observable [[claude-code-46](../packages/adapters/claude-code.md#claude-code-46)].
In every permission mode, wait for a model turn that has received all reports from the main conversation's Workflow calls [[claude-code-102](../packages/adapters/claude-code.md#claude-code-102)].
Match the SDK task run identifiers, independent of Ultracode, the wording of the reply and the state of other tasks.
Use the ending result's cumulative accounting once [[claude-code-24](../packages/adapters/claude-code.md#claude-code-24)].

Allow up to one hour from the first launch for the workflows and Claude's answer together [[claude-code-103](../packages/adapters/claude-code.md#claude-code-103)].
This allows research beyond the native ten-minute idle window while bounding a stalled task or missing report even if other messages keep arriving.
Keep caller cancellation and its 500 ms drain [[engine-35](../packages/engine.md#engine-35)] independent of that deadline.

## Consequences

Interim text still streams, but a stop, timeout or premature end cannot turn a promise into successful completion.
The adapter owns closing the open query [[claude-code-104](../packages/adapters/claude-code.md#claude-code-104)].
The caller's environment, tool permissions and foreground Agent policy stay intact.

## References

[1]: https://code.claude.com/docs/en/headless#background-tasks-at-exit "Claude Code background tasks at exit"
