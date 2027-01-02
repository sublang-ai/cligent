<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-054: Delegation to Reduce Cost

## Status

Accepted (2026-12-09); revised (2027-01-02).
Amends [DR-028](028-subagent-model.md), [DR-029](029-subagent-effort.md), [DR-044](044-codex-subagent-tuning.md), [DR-046](046-primary-and-subagent-defaults.md).

## Context

Over two days of Spex runs, the owner observed 1,434M input tokens in 10 GPT-6.2 Astra parent sessions at ultra effort and 996M in 320 GPT-6.2 Sol child sessions.
One parent made roughly 1,600 model calls with a median of 159k input tokens per call.
The instruction to delegate work a subagent could “implement well” left the parent doing much of the reading, searching, and command execution, then paying for that material on later calls.

## Decision

Give Codex and Claude the same guidance on choosing work to offload because both parents can keep intermediate output in a child session and bring back a concise result with evidence.
For delegation guidance, naming a subagent model declares that the caller selected it as cheaper per token than the parent model.
The directive conveys the caller's price comparison directly, using the model selection accepted without a catalog lookup under [[engine-91](../packages/engine.md#engine-91)].
With `inherit`, the directive gives only the reason about repeated context costs.

The parent judges which tasks it can bound and verify without lowering quality, including bulk reading and searching, long commands and their output, mechanical edits, and bounded implementation.
It keeps deep reasoning and design, briefs each child fully, and verifies its result before relying on it.
The exact instructions belong in the Codex per-turn prompt [[codex-88](../packages/adapters/codex.md#codex-88)] and the Claude unsnapshotted system prompt [[claude-code-61](../packages/adapters/claude-code.md#claude-code-61)], [[claude-code-62](../packages/adapters/claude-code.md#claude-code-62)].

Both adapters send the guidance only when the call has an effective `subagentModel` and admits child tuning under [DR-047](047-provider-aware-model-defaults-and-fork-history.md) and [DR-010](010-isolated-captain-control-calls.md).
Codex includes the directive on each admitted tuned turn, fresh or resumed, along with its model, effort, history, and native override instructions.
Claude omits child tuning when its tool controls exclude delegation.
Codex callers enforcing a tool-free prompt omit child tuning at admission, and Codex rejects explicit tool lists before invoking the backend.

## Consequences

Compare matched Spex tasks before and after the change using the same models, efforts, and acceptance criteria.
Use the agents' native session records for each task.

- Link spawned child sessions to their parent and count distinct children, excluding approval reviewers and unrelated sessions.
- Count each model response once in its own session. Use per-response usage keyed by thread and response ID in Codex rollouts where available, or by message ID in Claude parent and child transcripts.
- For Claude, report calls and observed effort by subagent type. Separate the built-in `Explore` and `Plan` and the agents a Workflow script starts without an agent type, which have no registered definition, from the registered `delegate`, `delegate-<effort>`, and `general-purpose` types under [DR-029](029-subagent-effort.md). Mark missing type or effort as unknown.
- Sum inclusive input tokens separately for the parent and its descendants, including cached input once. Report the parent's call count and median and 90th-percentile input tokens per call.
- Count the parent's command-tool calls and its read/search share. Report individual shell commands separately where observable, since one tool call can run several commands.
- Estimate combined cost per accepted task using each model's rates for input, cache reads and writes, and output under [DR-024](024-optional-cost-estimation.md). Include retries and compare failed checks, review findings, and rework against the same acceptance criteria.
