<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-046: Primary and Subagent Defaults

## Status

Accepted (2026-11-14).
Amends [DR-044](044-codex-subagent-tuning.md).
Amended by [DR-047](047-provider-aware-model-defaults-and-fork-history.md), [DR-054](054-delegation-to-reduce-cost.md), [DR-059](059-a-subagent-model-is-the-users-choice.md).

## Context

The owner selects Claude Fable 5.2 and GPT-6 Astra as the primary models of shipped configurations.
Astra and legacy Codex parents advertise different spawn schemas: `collaboration.spawn_agent` uses `fork_turns`, while `multi_agent_v1.spawn_agent` uses `fork_context`.
Hardcoding either field in shared delegation instructions misguides the other runtime surface.

## Decision

Generated tmux-play Claude roles pin `claude-fable-5-2`; Codex roles pin `gpt-6-astra`.
Both retain their existing `xhigh` parent effort and name no subagent model or subagent effort ([DR-059](059-a-subagent-model-is-the-users-choice.md)).
Existing configuration values and omitted library options remain unchanged.
The Claude runtime floor follows the oldest published SDK carrying Fable 5.2 under [DR-027](027-latest-models-oldest-serving-runtime.md), independently of the tested SDK pin.
The shipped primary models apply to direct providers, and history selection stays independent of tuning ([DR-047](047-provider-aware-model-defaults-and-fork-history.md)).
The Codex directive names no schema-specific field and retains the native precedence of [DR-044](044-codex-subagent-tuning.md).
Canonical behavior lives in [[tmux-play-11](../packages/tmux-play.md#tmux-play-11)] and [[codex-88](../packages/adapters/codex.md#codex-88)].

## Consequences

First-run configurations carry the requested primary models without changing explicit user choices.
Both native Codex spawn schemas receive actionable instructions on a tuned call, and acceptance checks observe real children under both parent profiles.
The Claude compatibility floor rise ships in a minor release under [[package-17](../packages/package.md#package-17)].
