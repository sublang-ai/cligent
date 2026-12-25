<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-037: Per-Run Native Skill Switch

## Status

Accepted (2026-10-19); revised (2026-12-25).
Amended by [DR-038](038-native-skills-in-tmux-play-call-settings.md), [DR-053](053-maintained-adapter-set.md).

## Context

[DR-036](036-cross-agent-skill-installation.md) delivers a run's skills beside each runtime's own discovery, so `skills: []` clears only the run's carrier.
Hosts now install skills persistently into the folders the runtimes scan, `.claude/skills` for Claude Code and `.agents/skills` for Codex and OpenCode, in a project and in the home, and copy those folders from DR-036's prose.
Some calls must not read them: a Captain's routing and adjudication calls on Codex and OpenCode, which cannot restrict tools ([DR-010](010-isolated-captain-control-calls.md)), and calls whose inputs must be recorded, such as a compiler's.
A host that manages a person's agents also lists the skills stored for each, and which folders a runtime reads is not the host's knowledge.

No runtime offers one switch that drops its own sources and keeps a run carrier:

| Runtime | Native sources | Narrowest levers |
| --- | --- | --- |
| Claude Code | project and user skill directories and the plugins placed in them, synced skills, enabled plugins, bundled skills [[12]] | a parent policy `strictPluginOnlyCustomization: ['skills']` drops the non-plugin sources and every plugin placed in a skill directory, with all its components, in every thread, and is dropped where an admin policy tier exists that does not merge parent settings [[1]][[2]][[12]]; `disableBundledSkills` drops the bundled skills and workflows and hides built-in prompt commands from the model [[1]][[2]]; the SDK `skills` list filters the main thread alone, while subagents still list and invoke every discovered skill [[1]] |
| Codex | `.agents/skills` from the project root down to the working directory, project `.codex/skills`, `$CODEX_HOME/skills`, `~/.agents/skills`, `/etc/codex/skills`, bundled system skills, enabled plugins [[4]] | `skills.bundled.enabled=false`, and one `skills.config` override disabling each `SKILL.md` by exact path, since no rule names a directory and every global switch also drops plugin skills [[3]][[5]] |
| OpenCode | `.claude/skills` and `.agents/skills` from the working directory to the worktree and in the home, `skill` and `skills` folders in every configuration directory (the global one, each `.opencode`, and `OPENCODE_CONFIG_DIR`), configured `skills.paths` and `skills.urls`, one built-in skill [[8]][[16]] | `OPENCODE_DISABLE_EXTERNAL_SKILLS` drops the `.claude` and `.agents` sources and nothing else [[9]]; inline configuration replaces the arrays of configuration files, but organization, managed, and macOS managed-preferences configuration merge after it [[17]]; only redirecting configuration reaches the configuration directories' folders |

## Decision

- One shared boolean option, `nativeSkills`, as an instance default and a per-call value: `false` turns off, for that run, the skills its runtime discovers by itself as far as the adapter's levers reach, while the run's `skills` still arrive; `true` or omission leaves native discovery as it is; a per-call value replaces the instance value, `true` included.
- A defined value other than a boolean is rejected on a built-in adapter before any provider work; a custom adapter receives the value unchanged.
- A run that honors `false` drops the project and user folders hosts install into, except that Claude subagents keep them under an administrator's policy tier that does not merge parent settings.
- Each lever stays within skills and skill folders, never disabling a whole feature such as plugins, project configuration, or instruction files, except that Claude adopts no plugin placed in a skill folder.
- Claude passes the parent policy `strictPluginOnlyCustomization: ['skills']`, `disableBundledSkills: true` beside its other flag settings, and the SDK main-thread skill list naming exactly the run's `cligent:<name>` skills.
- Codex passes `skills.bundled.enabled=false` and one `skills.config` override disabling, by real path, every `SKILL.md` found before the run under `.agents/skills` and `.codex/skills` of the working directory and each ancestor, `$CODEX_HOME/skills`, `~/.agents/skills`, and `/etc/codex/skills`, a superset of what the runtime scans.
- Managed OpenCode sets `OPENCODE_DISABLE_EXTERNAL_SKILLS=1` and inline `skills.paths` and `skills.urls` that replace the configured arrays.
- Runs that cannot honor `false` are rejected before backend invocation: OpenCode in external server mode, and Codex where a native skill root cannot be read or the disabled paths exceed the process-argument bound.
- Frozen `NATIVE_SKILL_SUPPORT` metadata, beside `SKILL_SUPPORT`, names for each adapter the project and user folders a host installs a persistent skill into, the project and user folders the runtime reads skills from by default, whether `nativeSkills: false` is accepted, and notes on what stays and which runs reject.
- The read folders are static data in the form of the install folders, which come first, and omit ancestor and nested folders, folders outside the working directory and the home, folders an environment variable or configuration names, skills nested deeper in a listed folder, and plugin, synced, and bundled skills.
- Rejected: `settingSources: []` on Claude and `OPENCODE_DISABLE_CLAUDE_CODE`, which drop instruction files; `OPENCODE_DISABLE_PROJECT_CONFIG`, which drops project configuration; enumerating Codex skills through a second app-server process per run; and a type-level capability parameter, because OpenCode's support depends on its server mode.
- Rejected for the read folders: resolving folders an environment variable moves, because the host's environment need not be the run's; and scanning them or asking each runtime, because the host lists what is stored, not what a run offers.
- Package amendments:
  - the engine option forwarding of [[engine-124](../packages/engine.md#engine-124)] and the omitted-or-empty row of [[engine-130](../packages/engine.md#engine-130)]: the native-skill selection travels with the skill list, and a run without skills leaves native discovery as [[engine-132](../packages/engine.md#engine-132)] selects it;
  - the Codex carrier of [[codex-75](../packages/adapters/codex.md#codex-75)]: user-level and project skills stay unchanged only while native discovery stays on, and the run's own `skills.config` rules follow the user's;
  - the OpenCode child environment of [[opencode-67](../packages/adapters/opencode.md#opencode-67)]: a run with native discovery off sets both configured skill arrays inline;
  - field lists of [[engine-1](../packages/engine.md#engine-1)], [[engine-3](../packages/engine.md#engine-3)], and [[engine-103](../packages/engine.md#engine-103)] add `nativeSkills` beside the existing options.
- Out of scope: tmux-play configuration and hiding skill files from a model's file tools; Captain call settings carry the switch under [DR-038](038-native-skills-in-tmux-play-call-settings.md).

## Consequences

What stays with `nativeSkills: false`:

| Adapter | Still offered to the model |
| --- | --- |
| `claude-code` | to subagents, the skills of enabled marketplace plugins and managed policy skills, and, where an admin policy tier drops the parent policy, the project and user skills; the main thread lists only the run's skills either way |
| `codex` | skills of plugins enabled in user configuration, which loads only without a permission policy, and of account-installed plugins; a skill written after enumeration |
| `opencode` | skill folders of every configuration directory (the global one, `OPENCODE_CONFIG_DIR`, and each `.opencode`); skill paths and URLs from organization, managed, or macOS managed-preferences configuration; the built-in skill; and the caller's own inline skill entries |

Claude adopts no plugin placed in `.claude/skills` or `~/.claude/skills` for such a run, so that plugin's agents, hooks, MCP servers, and commands go with its skills, and Claude's bundled workflows go with its bundled skills.
A resumed session keeps the native skill listings and skill bodies already in its history, so a caller isolating a call passes `resume: false` or resumes only a session every turn of which used `nativeSkills: false`.
No runtime reports before the first model turn what the model is offered, so the switch carries no delivery check: Claude's initialization still lists hidden built-in commands and ignores its main-thread filter.
A disabled skill stays readable through file tools, and a Codex skill disabled by path stays in its own listing commands.
Codex runs expose every native `SKILL.md` path in their process arguments.
Hosts read the install folders from `NATIVE_SKILL_SUPPORT` instead of copying them, a host listing a person's stored skills reads the folders each runtime loads from there too and scans them itself, and a host selecting an adapter for isolated calls reads whether it accepts the switch.
Only Codex's read folders are checked against the installed runtime; Claude's and OpenCode's are read again from their sources when their targets move.
The option, metadata, and helper are additive, and omitting the option preserves existing behavior, so the feature ships in a MINOR release.

## References

[1]: https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.284/sdk.d.ts "Claude Agent SDK 0.3.284 skills, managedSettings, and settings options"
[2]: https://code.claude.com/docs/en/settings-reference "Claude Code settings: strictPluginOnlyCustomization and disableBundledSkills"
[3]: https://github.com/openai/codex/blob/rust-v0.159.0/codex-rs/core/config.schema.json "Codex 0.159.0 configuration schema"
[4]: https://github.com/openai/codex/blob/rust-v0.159.0/codex-rs/ext/skills/src/host_roots.rs "Codex 0.159.0 skill roots"
[5]: https://github.com/openai/codex/blob/rust-v0.159.0/codex-rs/config/src/skills_config.rs "Codex 0.159.0 skills.config rules"
[8]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/skill/index.ts "OpenCode 1.18.33 skill sources"
[9]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/effect/runtime-flags.ts "OpenCode 1.18.33 runtime flags"
[12]: https://code.claude.com/docs/en/plugins/loading#find-where-a-plugin-came-from "Claude Code plugins adopted from a project or user skill directory"
[16]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/config/paths.ts#L23-L41 "OpenCode 1.18.33 configuration directories"
[17]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/config/config.ts#L482-L548 "OpenCode 1.18.33 organization, managed, and macOS managed-preferences configuration merged after inline configuration"
