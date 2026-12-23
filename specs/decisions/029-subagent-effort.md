<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-029: Subagent Effort

## Status

Accepted (2026-10-01); revised (2026-12-12).
Amends [DR-028](028-subagent-model.md).
Amended by [DR-044](044-codex-subagent-tuning.md), [DR-047](047-provider-aware-model-defaults-and-fork-history.md), [DR-054](054-delegation-to-reduce-cost.md), [DR-057](057-foreground-claude-subagents.md), [DR-059](059-a-subagent-model-is-the-users-choice.md).

## Context

A Claude session's reasoning effort is one setting for the whole session, and `ultracode` is session-scoped too [[1]].
A subagent started through the Agent tool therefore inherits the main agent's effort: the tool's per-invocation input carries a `model` but no effort [[2]], no environment variable names a subagent effort, and the only place Claude Code lets a subagent's effort differ is a subagent definition's own `effort` [[2]].
With [DR-028](028-subagent-model.md) alone, an agent on `ultracode` hands its fine-grained tasks to subagents that also run at `ultracode` — a cost the owner called a loophole: the reader should be able to pin a subagent effort, or, by default, leave the choice to the agent per task.

Definitions registered through the SDK's `agents` option appear in the Agent tool's own list as subagent types with their descriptions [[2]], so an agent learns a registered definition the way it learns the built-in `general-purpose`, `Explore` or `Plan`: by name and description in its tool, not by prose in its system prompt.
A definition fixes both a model — a model id, an alias, or `inherit` for the main model [[2]] — and an effort, which is exactly the pair a subagent setting names.
`CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` set alone binds every subagent, built-in or registered, to the main conversation's model [[3]].

## Decision

This amends [DR-028](028-subagent-model.md)'s environment and directive; its composition rule stands unchanged.

`subagentModel` admits the literal `inherit`, meaning the agent's own model, beside a model id or alias.
Omission adds no model or effort override, subagent definitions or delegation directive.
`subagentEffort` selects the effort for Claude's registered subagent definitions from the adapter's effort vocabulary excluding its orchestration value (`ultracode` on Claude).
Omitting it when `subagentModel` is set leaves the choice of registered effort to the parent per task.
`subagentEffort` without `subagentModel`, on an adapter that serves no subagent model, or outside that vocabulary is rejected before backend invocation.

When the Claude adapter prepares a query with `subagentModel` and the run's tool controls leave the Agent tool available ([DR-047](047-provider-aware-model-defaults-and-fork-history.md)):

- the environment carries `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`, and `CLAUDE_CODE_SUBAGENT_MODEL=<model>` where a model is named;
- the query registers subagent definitions on that model (`inherit` for the agent's own): with `subagentEffort` pinned, one definition named `delegate` at that effort; otherwise one definition per distinct effort the vocabulary maps to, named `delegate-<effort>` — `minimal` and `low` share `delegate-low`, the effort the runtime runs — so the agent's choice of effort is a choice of definition the Agent tool enforces;
- each definition's description names its model — "your model" for `inherit` — and its effort, and its prompt is one short delegate prompt: complete exactly the task given within its bounds, with the tools available, and report precisely what was done and verified and what could not be;
- the directive's first sentence follows the two settings with one grammar — "Your subagents run on your own model" or "Your subagents run on <model>", then "; give each one the effort its task warrants." or " at <effort> effort." — followed by the delegation guidance for the selected model under [DR-054](054-delegation-to-reduce-cost.md);
- the directive names no definition and explains no effort level — the pinned sentence names the pinned effort and nothing more — because the definitions explain themselves in the tool, and effort vocabularies differ between model lines.

The runtime lets a registered definition replace a built-in one by name, whole — prompt, description and tool restrictions included — and runs a call that names no type as `general-purpose`.
With child tuning enabled, the adapter replaces this generic built-in with a definition carrying the delegate prompt and the same kind of description as the other delegates.
Setting its effort explicitly prevents a call that omits the subagent type from silently inheriting the parent's effort.
The replacement uses the pinned effort or, when effort is omitted, `medium`, the default effort for a session.
When unpinned, its description points to the `delegate-<effort>` types so the parent can choose another effort for each task.
`Explore` and `Plan` are never replaced, because an override would cost them their read-only tool restrictions and their own prompts; they keep their definitions and run at the agent's effort, which the documentation states.

tmux-play admits `subagentEffort` beside `subagentModel` on Captain and player configurations and in complete call settings, with the same omission semantics.

The rejected alternatives are an effort named in the directive's prose for the agent to request (the Agent tool cannot carry one, so it would be unenforceable), a single definition at the agent's own effort (the loophole restated), and level semantics in the directive (they differ by model line and the tool already describes each definition).

Canonical behavior is specified by [[engine-90](../packages/engine.md#engine-90)], [[engine-91](../packages/engine.md#engine-91)], [[engine-97](../packages/engine.md#engine-97)], [[claude-code-60](../packages/adapters/claude-code.md#claude-code-60)], [[claude-code-61](../packages/adapters/claude-code.md#claude-code-61)], [[claude-code-63](../packages/adapters/claude-code.md#claude-code-63)], [[claude-code-67](../packages/adapters/claude-code.md#claude-code-67)], [[tmux-play-211](../packages/tmux-play.md#tmux-play-211)], [[tmux-play-212](../packages/tmux-play.md#tmux-play-212)], and [[tmux-play-216](../packages/tmux-play.md#tmux-play-216)]; [[claude-code-69](../packages/adapters/claude-code.md#claude-code-69)] records that the installed runtime lets a definition override a built-in one by name.

## Consequences

The option, the literal, the definitions and the directive's first sentence are additive and require no new caller setting, so this ships in a MINOR release.
The adapter composes nothing when the option is omitted, and a host passes `inherit` only where its user chose the agent's own model or chose a subagent effort alone ([DR-059](059-a-subagent-model-is-the-users-choice.md)).
A registered definition carries the delegate prompt as the subagent's system prompt.
`general-purpose` runs that prompt at its registered effort, while `Explore` and `Plan` keep their own definitions and the parent's effort under the same forced subagent model.

## References

[1]: https://code.claude.com/docs/en/agent-sdk/typescript "Claude Agent SDK TypeScript reference"
[2]: https://code.claude.com/docs/en/sub-agents "Claude Code subagents"
[3]: https://code.claude.com/docs/en/model-config "Claude Code model configuration"
