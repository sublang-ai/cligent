<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-059: A Subagent Model Is the User's Choice

## Status

Accepted (2026-12-23).
Amends [DR-029](029-subagent-effort.md), [DR-046](046-primary-and-subagent-defaults.md), [DR-047](047-provider-aware-model-defaults-and-fork-history.md).

## Context

Cligent shipped a parent and child model pair.
`defaultAgentModels` returned a subagent model beside the primary model, tmux-play wrote both into its first-run configuration, and hosts that seed configurations from the resolver copied the pair.

Four faults followed.

- A pinned child is a choice the user never made, yet the directive of [DR-054](054-delegation-to-reduce-cost.md) tells the agent "Your caller identifies this subagent model as cheaper per token than yours."
- A version pin goes stale at every model release.
- Claude and Codex differed for no recorded reason. Playbook supplied `inherit` to every Claude agent whose user had chosen nothing, which forced every subagent onto the main model and removed a subagent model the user had set natively, while an unset Codex agent received nothing [[1]].
- Agents with a seeded pin, and Claude agents given Playbook's `inherit`, received the directive on their working calls although their users had chosen nothing.

On 2026-12-23 the owner decided that the delegation directive goes to an agent with the subagent model its user chose, never a pinned one, and that nothing is sent when the user chose nothing, on every adapter.

## Decision

This amends [DR-029](029-subagent-effort.md)'s consequence for a host's default, [DR-046](046-primary-and-subagent-defaults.md)'s generated tmux-play defaults and [DR-047](047-provider-aware-model-defaults-and-fork-history.md)'s resolver contract.

- No Cligent surface supplies a subagent model the user did not choose.
- `defaultAgentModels` returns the primary model alone, and its declared return type has no `subagentModel` member [[engine-137](../packages/engine.md#engine-137)].
- A first-run tmux-play configuration names a primary model and no `subagentModel` or `subagentEffort` on any role [[tmux-play-11](../packages/tmux-play.md#tmux-play-11)].
- With no subagent model chosen, a caller passes no `subagentModel` on any adapter. Cligent then adds no delegation directive, forces no model and registers no subagent definitions, and the runtime delegates by its own defaults [[engine-91](../packages/engine.md#engine-91)].
- A chosen model, or a chosen `inherit` for the agent's own model, is delivered verbatim with the directive under [DR-028](028-subagent-model.md), [DR-029](029-subagent-effort.md), [DR-044](044-codex-subagent-tuning.md) and [DR-054](054-delegation-to-reduce-cost.md).
- Cligent, tmux-play included, keeps refusing a `subagentEffort` without a `subagentModel` [[engine-97](../packages/engine.md#engine-97)], [[tmux-play-216](../packages/tmux-play.md#tmux-play-216)]. A host that accepts an effort alone treats it as a delegation choice and passes `inherit` beside it on an adapter that serves a subagent model.
- No existing configuration file gains, loses or changes a `subagentModel` or `subagentEffort`. A value already written stays, including a pin an earlier release seeded, because the file does not tell a seeded pin from a choice [[tmux-play-90](../packages/tmux-play.md#tmux-play-90)].
- The primary-model defaults and their provider scope, the adapters, the directive text and the runtime floors are unchanged. Floors follow the latest models each provider offers under [DR-027](027-latest-models-oldest-serving-runtime.md), whatever the defaults name.

## Consequences

- An agent whose user chose no subagent model receives no delegation guidance on any adapter.
- A fresh configuration no longer delegates to a cheaper model until the user names one.
- On Claude the registered subagent definitions go with the setting. A first-run Claude role's subagents follow the runtime's own model order. Unless their own definition sets an effort, they run at the role's effort, `xhigh` in a generated tmux-play configuration, until the user sets a subagent model.
- A tmux-play home file written by an earlier release keeps its seeded pins and their directive until the user removes the `subagentModel` lines.
- Removing `subagentModel` from the resolver's return type breaks a TypeScript reader of that field, and the changelog says so.
- A consumer that copies the whole result into a role configuration needs no change and stops writing a subagent model. A host on a Cligent release that still returns the pair holds this rule by reading `model` alone.
- The installed-catalog check covers each direct service's default primary model [[engine-138](../packages/engine.md#engine-138)].

## References

[1]: https://github.com/sublang-ai/playbook/blob/16e19245385b0bbdad5eac1dad3dcbd3f9c7b2a1/specs/decisions/076-subagents-delegate-by-default.md "Playbook DR-076 before this decision"
