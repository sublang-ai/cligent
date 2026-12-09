<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-053: Maintained Adapter Set

## Status

Accepted (2026-12-08).
Amends [DR-001](001-unified-cli-agent-interface-architecture.md), [DR-002](002-unified-event-stream-and-adapter-interface.md), [DR-004](004-tmux-play-captain-architecture.md), [DR-005](005-per-adapter-permission-configuration.md), [DR-006](006-workspace-writable-paths.md), [DR-010](010-isolated-captain-control-calls.md), [DR-012](012-runtime-derived-tmux-play-defaults.md), [DR-014](014-unified-token-usage-breakdown.md), [DR-017](017-spec-generation-migration.md), [DR-019](019-superseded-item-retirements.md), [DR-021](021-agent-runtime-fast-mode.md), [DR-026](026-runtime-reported-model-identity.md), [DR-028](028-subagent-model.md), [DR-031](031-media-input-and-computer-use.md), [DR-033](033-host-capabilities-and-browser-readiness.md), [DR-034](034-live-host-tool-approvals.md), [DR-036](036-cross-agent-skill-installation.md), [DR-037](037-per-run-native-skill-switch.md), [DR-038](038-native-skills-in-tmux-play-call-settings.md).

## Context

Two unmaintained adapters impose test, CI, and specification work on every change.
The standalone NDJSON parser has no production caller other than the Gemini adapter.
The owner approves retiring both adapters and the parser under [[meta-12](../meta.md#meta-12)].

## Decision

- Cligent maintains exactly three built-in adapters: Claude Code, Codex, and OpenCode. The custom-adapter contract is unchanged.
- Retire Kimi Code and Gemini CLI as agent runtimes: no adapter or stub export, runtime target, option value, dependency, test, fixture, CI installation, credential use, or current user documentation solely for either remains. Old names follow ordinary unknown-adapter validation; no alias, automatic migration, or fallback is provided.
- Retire the standalone `parseNDJSON` module, including its code, exports, tests and documentation. This does not prohibit newline-delimited JSON on unrelated transports.
- Preserve shared capabilities whenever a surviving adapter uses them, including model identity, tool-approval restrictions, media, and conditional native-skill refusal. OpenCode provider and model selection is independent of Cligent's adapter set: its Google provider mappings, Moonshot model and acceptance credential remain valid.

The following released concerns end **without a successor**; their IDs, including earlier reservations, must never be reassigned.

| Scope | Disposition |
| --- | --- |
| `kimi` | Reserve the package name and all its items: 1–19, 21–55, 201–204, 218–220, 222, 229–230, 240; previously retired 20, 233, 238 stay reserved. |
| `gemini` | Reserve the package name and all its items: 1–27, 29–60, 201–204, 207, 213, 216, 218–220, 222, 225, 229, 240–241; previously retired 28, 233 stay reserved. |
| `ndjson` | Retire and reserve `ndjson-1` through `ndjson-7` and `ndjson-207`, and the package name. |
| `package-24` | Retire the Kimi ACP initialization check. |
| Shared packages | Retire only the adapter-specific branches and evidence; surviving requirements keep their IDs. |

DR-011 and DR-018 have no surviving decisions; their numbers remain reserved.
[DR-017](017-spec-generation-migration.md) retains the legacy mappings to surviving carriers or to this retirement, and [DR-019](019-superseded-item-retirements.md) retains the previous reservations.

## Consequences

The unreleased changelog names the public adapter API breaks and the retirement of the internal parser; released entries remain unchanged.
Hosts using either adapter must select a maintained adapter or supply their own implementation; a saved session is not converted to another runtime.
Playbook, SLC, and the Spex IDE must update their adapter menus, configuration and integration coverage where applicable; these are downstream follow-ups, not changes to those repositories here.
