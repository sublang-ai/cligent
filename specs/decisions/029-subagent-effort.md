<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-029: Subagent Effort

## Status

Accepted (2026-10-01); revised (2027-01-02).
Amends [DR-028](028-subagent-model.md).
Amended by [DR-044](044-codex-subagent-tuning.md), [DR-047](047-provider-aware-model-defaults-and-fork-history.md), [DR-054](054-delegation-to-reduce-cost.md), [DR-057](057-foreground-claude-subagents.md), [DR-059](059-a-subagent-model-is-the-users-choice.md).

## Context

A Claude session's reasoning effort is one setting for the whole session, and `ultracode` is session-scoped too [[1]].
A subagent takes its effort from its definition's own `effort`, unless the Agent call names one for that invocation, which the tool tells the agent to do only on explicit instruction [[2]].
With [DR-028](028-subagent-model.md) alone, an agent on `ultracode` hands its fine-grained tasks to subagents that also run at `ultracode` — a cost the owner called a loophole: the reader should be able to pin a subagent effort, or, by default, leave the choice to the agent per task.

Definitions registered through the SDK's `agents` option appear in the Agent tool's own list as subagent types with their descriptions [[2]], so an agent learns a registered definition the way it learns the built-in `general-purpose`, `Explore` or `Plan`: by name and description in its tool, not by prose in its system prompt.
A definition fixes both a model — a model id, an alias, or `inherit` for the main model [[2]] — and an effort, which is exactly the pair a subagent setting names.
`CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` set alone binds every subagent, built-in or registered, to the main conversation's model [[3]].

Claude's Workflow tool, the usual way an agent delegates under Ultracode ([DR-045](045-independent-claude-ultracode.md)), starts each agent whose script call names no agent type from a built-in `workflow-subagent` definition that it uses directly.
On 2027-01-02, real runs of Claude Agent SDK 0.3.325 with a `claude-fable-5-2` parent, `subagentModel: claude-opus-5-6` and `subagentEffort: high` showed:

- such a Workflow agent ran on the forced model at `medium` with the parent at `medium` and at `low` — where its model differs from the parent's it takes an effort of its own, and the parent's only where the models match;
- a registered definition named `workflow-subagent` changed nothing, because the tool never looks its default agent up by name;
- `CLAUDE_CODE_SUBAGENT_EFFORT=high` ran it at `high`, also with the parent at `low` and with a structured-output schema, its built-in definition intact.

That variable is the runtime's default effort for every subagent whose invocation and definition name none, Workflow agents included [[4]].
It has no forcing counterpart, and the runtime places ahead of it `CLAUDE_CODE_EFFORT_LEVEL`, an effort the invocation or the definition names, and the effort of the spawning subagent or one set only for the current turn [[2]].
Set in the process environment it lost to a value the user's own Claude settings assign to the same variable; set in the query's `settings.env` it won.
A run whose tool list held `Workflow` and not `Agent` still started a Workflow agent.
Claude Code 2.1.325 resolves a Workflow script call that names an agent type from that type's definition, whose own effort precedes the variable.
It then lowers every resolved effort to a level the subagent's model supports and to the lowest `maxEffortLevel` among the user's, project's, managed and organization settings, which the SDK's settings type declares.
It reads a denied `Tool()` or `Tool(*)` as the bare tool name, removing the whole tool.

## Decision

This amends [DR-028](028-subagent-model.md)'s environment and directive; its composition rule stands unchanged.

`subagentModel` admits the literal `inherit`, meaning the agent's own model, beside a model id or alias.
Omission adds no model or effort override, subagent definitions or delegation directive.
`subagentEffort` selects the effort for Claude's registered subagent definitions, and for every other subagent that names none, from the adapter's effort vocabulary excluding its orchestration value (`ultracode` on Claude).
Omitting it when `subagentModel` is set leaves the choice of registered effort to the parent per task.
`subagentEffort` without `subagentModel`, on an adapter that serves no subagent model, or outside that vocabulary is rejected before backend invocation.

When the Claude adapter prepares a query with `subagentModel` and the run's tool controls leave a delegation tool — the Agent tool or the Workflow tool — available, a disallowed-tool entry naming a tool alone or with `()` or `(*)` removing it ([DR-047](047-provider-aware-model-defaults-and-fork-history.md)):

- the environment carries `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`, and `CLAUDE_CODE_SUBAGENT_MODEL=<model>` where a model is named;
- with `subagentEffort` pinned, the query's `settings.env` carries `CLAUDE_CODE_SUBAGENT_EFFORT=<effort>`, the same effort the pinned definitions run, so the agents the Workflow tool starts and the built-in `Explore` and `Plan` run at it whatever the user's own settings assign to that variable; unpinned, the adapter sets nothing;
- the query registers subagent definitions on that model (`inherit` for the agent's own): with `subagentEffort` pinned, one definition named `delegate` at that effort; otherwise one definition per distinct effort the vocabulary maps to, named `delegate-<effort>` — `minimal` and `low` share `delegate-low`, the effort the runtime runs — so the agent's choice of effort is a choice of definition the Agent tool enforces;
- each definition's description names its model — "your model" for `inherit` — and its effort, and its prompt is one short delegate prompt: complete exactly the task given within its bounds, with the tools available, and report precisely what was done and verified and what could not be;
- the directive's first sentence follows the two settings with one grammar — "Your subagents run on your own model" or "Your subagents run on <model>", then "; give each one the effort its task warrants." or " at <effort> effort." — followed by the delegation guidance for the selected model under [DR-054](054-delegation-to-reduce-cost.md);
- the directive names no definition and explains no effort level — the pinned sentence names the pinned effort and nothing more — because the definitions explain themselves in the tool, and effort vocabularies differ between model lines.

The runtime lets a registered definition replace a built-in one by name, whole — prompt, description and tool restrictions included — and runs an Agent call that names no type as `general-purpose`.
With child tuning enabled, the adapter replaces this generic built-in with a definition carrying the delegate prompt and the same kind of description as the other delegates.
Setting its effort explicitly prevents a call that omits the subagent type from silently inheriting the parent's effort.
The replacement uses the pinned effort or, when effort is omitted, `medium`, the default effort for a session.
When unpinned, its description points to the `delegate-<effort>` types so the parent can choose another effort for each task.
`Explore` and `Plan` are never replaced, because an override would cost them their read-only tool restrictions and their own prompts; they keep their definitions and take the pinned effort from the runtime default.

The pinned effort is a default, not a force, and the documentation states its limits:

- an Agent call or Workflow script call that names its own effort runs at that effort, the agent's explicit choice for one task;
- a Workflow script call that names an agent type whose definition carries an effort runs at that effort;
- a subagent started by another subagent, or in a turn that carries its own effort such as a skill's, takes that effort first [[2]];
- a `CLAUDE_CODE_EFFORT_LEVEL` the user sets outranks every subagent effort, registered definitions included [[2]];
- the runtime lowers any subagent effort, a registered definition's included, to what the subagent's model supports and to the lowest maximum effort that user, project, managed or organization settings set;
- with `subagentEffort` unpinned, a Workflow agent that names no effort keeps the runtime's own choice.

tmux-play admits `subagentEffort` beside `subagentModel` on Captain and player configurations and in complete call settings, with the same omission semantics.

The rejected alternatives are an effort named in the directive's prose for the agent to request (it would hold only where the agent passed it on every call), a single definition at the agent's own effort (the loophole restated), level semantics in the directive (they differ by model line and the tool already describes each definition), and a hook rewriting Workflow scripts to add an effort (it would have to parse JavaScript and reach saved and file-based workflows).

Canonical behavior is specified by [[engine-90](../packages/engine.md#engine-90)], [[engine-91](../packages/engine.md#engine-91)], [[engine-97](../packages/engine.md#engine-97)], [[claude-code-60](../packages/adapters/claude-code.md#claude-code-60)], [[claude-code-61](../packages/adapters/claude-code.md#claude-code-61)], [[claude-code-63](../packages/adapters/claude-code.md#claude-code-63)], [[claude-code-67](../packages/adapters/claude-code.md#claude-code-67)], [[claude-code-109](../packages/adapters/claude-code.md#claude-code-109)], [[tmux-play-211](../packages/tmux-play.md#tmux-play-211)], [[tmux-play-212](../packages/tmux-play.md#tmux-play-212)], and [[tmux-play-216](../packages/tmux-play.md#tmux-play-216)]; [[claude-code-69](../packages/adapters/claude-code.md#claude-code-69)] records that the installed runtime lets a definition override a built-in one by name.

## Consequences

The option, the literal, the definitions and the directive's first sentence are additive and require no new caller setting, so this ships in a MINOR release.
The adapter composes nothing when the option is omitted, and a host passes `inherit` only where its user chose the agent's own model or chose a subagent effort alone ([DR-059](059-a-subagent-model-is-the-users-choice.md)).
A registered definition carries the delegate prompt as the subagent's system prompt.
`general-purpose` runs that prompt at its registered effort, while `Explore`, `Plan` and the agents a Workflow script starts without an agent type keep their own definitions under the same forced subagent model and, with an effort pinned, run at it within the limits above.
A Workflow script call that names an agent type runs that type's definition, registered or not.

## References

[1]: https://code.claude.com/docs/en/agent-sdk/typescript "Claude Agent SDK TypeScript reference"
[2]: https://code.claude.com/docs/en/sub-agents "Claude Code subagents"
[3]: https://code.claude.com/docs/en/model-config "Claude Code model configuration"
[4]: https://code.claude.com/docs/en/env-vars "Claude Code environment variables"
