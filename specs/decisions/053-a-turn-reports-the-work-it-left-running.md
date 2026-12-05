<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-053: A Turn Reports the Work It Left Running

## Status

Accepted (2026-12-05).
Amends [DR-002](002-unified-event-stream-and-adapter-interface.md), [DR-004](004-tmux-play-captain-architecture.md), [DR-028](028-subagent-model.md), [DR-044](044-codex-subagent-tuning.md).

## Context

- Claude's runtime runs a subagent in the background unless the agent asks otherwise, and can run a shell command in the background [[1]].
- An agent may therefore end its turn with that work running and say so: "subagents are on it, I will report back".
- The Claude adapter sends one prompt and returns at the run's result, and the runtime's process then closes.
  A run whose input closes after its prompt kills its held-back tasks when it releases the result it held [[2]]; which tasks hold a result back, and for how long, the declarations do not say.
- OpenCode may deliver delayed background work from an earlier invocation to the same session [[opencode-6](../packages/adapters/opencode.md#opencode-6)].
- A host receives that turn as a success whose text is a promise, and nothing in the result says what became of the work.
- The runtime's stream states which background tasks are live, as a set replaced at every change [[2]]; of the runtime's system messages the adapter keeps the `init` handshake alone.
- The delegation directive of [DR-028](028-subagent-model.md) tells the agent to brief each subagent and to verify its result, and says nothing of waiting for it.
- Codex's SDK reports no subagent activity.
- A host can tell such a turn from a finished one only by reading its text.
- Playbook follows such a reply up on the agent's own session, and can use the fact where it is reported [[3]].
- Considered and declined:
  - holding the run open until its background work ends: it needs an open input stream in place of the one prompt, the wait is the runtime's to bound, and how long a one-shot run already holds its result for that work is not established;
  - inferring unfinished work from the final text: that reading is the host's;
  - a terminal status of its own: the turn ended as the runtime reported, and hosts already decide on the status;
  - reporting that no work was left running: a runtime that predates the signal emits nothing, so silence is not evidence.

## Decision

1. **The directive asks the agent to wait.**
   - The delegation directive of the Claude adapter, and the per-call delegation instruction of the Codex adapter ([DR-044](044-codex-subagent-tuning.md)), end with one more sentence: the agent waits for every subagent it starts and uses its result before it ends its turn.
   - The sentence states an instruction and no fact about either runtime.
   - It is present exactly where the directive is today, and nowhere else.
2. **The terminal event states what the runtime reported as left running.**
   - Where the runtime reported background tasks of the run as live when its terminal result arrived, the `done` event carries them: for each, its kind and its description as the runtime gave them, and its subagent type where it has one.
   - Tasks the runtime marks as no activity of the agent are left out.
   - The member is absent wherever the runtime reported none or reports nothing: absent means not reported, never that nothing was left.
   - It is an observation and changes no status, no result text, and no resume token.
   - It states what the runtime reported live at that instant, and nothing of what finished before or after it.
   - The Claude adapter takes it from the last set of live background tasks the runtime sent before the result [[2]]; every other adapter omits it.
3. **tmux-play passes it on.**
   - The result of a player call and of a Captain call, and the record of that call's finish, carry the observation unchanged.
4. **Cligent does not wait.**
   - A run still ends at its terminal result, and what a host does with a turn that left work running is the host's.

## Consequences

- A host can treat "the turn left work running" as a fact where the runtime reports it, and must still read the text where it does not.
- Prevention is by instruction, which an agent may ignore, and reaches only calls that carry the directive; a host that wants it on every call says so in its own prompt.
- A shell command left in the background is reported and is not covered by the directive.
- The observation exists for Claude alone, and only from runtimes that emit the signal.
  A result the runtime held while background work finished still carries the text produced before the hold [[2]], so neither a late result nor an absent observation shows what finished.
- Both changes are additive and ship in a MINOR release.
- A host that validates a call's result strictly refuses a member it does not know: Playbook's bridge is one, and admits the member before it adopts the release that emits it [[3]].
- The directive's exact text is in [[claude-code-61](../packages/adapters/claude-code.md#claude-code-61)] and [[codex-88](../packages/adapters/codex.md#codex-88)], the `done` member in [[engine-139](../packages/engine.md#engine-139)] and [[claude-code-97](../packages/adapters/claude-code.md#claude-code-97)], and the tmux-play results and records in [[tmux-play-33](../packages/tmux-play.md#tmux-play-33)].

## References

[1]: https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.325/sdk-tools.d.ts "Claude Agent SDK 0.3.325 tool input declarations"
[2]: https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.325/sdk.d.ts "Claude Agent SDK 0.3.325 declarations"
[3]: https://github.com/sublang-ai/playbook/blob/main/specs/decisions/114-a-call-continues-until-its-step-has-an-outcome.md "Playbook DR-114: A call continues until its step has an outcome"
