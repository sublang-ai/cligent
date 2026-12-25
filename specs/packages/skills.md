<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# skills: Skill Installation

## Intent

This package defines caller-supplied skill directories, their validation, their run-scoped snapshot and removal, and transport discovery, per [DR-036](../decisions/036-cross-agent-skill-installation.md), and the per-run switch that turns a runtime's own skill discovery off, with discovery of each runtime's persistent skill folders, per [DR-037](../decisions/037-per-run-native-skill-switch.md).
Its project-specific vocabulary is the public `skills` and `nativeSkills` options and the `SkillSupport`, `SKILL_SUPPORT`, `getSkillSupport`, `NativeSkillFolders`, `NativeSkillSupport`, `NATIVE_SKILL_SUPPORT`, and `getNativeSkillSupport` API.
It owns input validation and snapshot layout, leaving each adapter the native carrier that makes a snapshot discoverable and invocable and the native levers that turn its runtime's own discovery off.

## External Behavior

### skills-1

The `skills` option shall describe a readonly array of strings, each naming by path one skill directory or the `SKILL.md` file it holds, without remote sources, inline content, or a name override.

### skills-2

When a built-in adapter prepares a skill list, preparation shall select this result before any provider work, including managed-browser preparation [[mcp-4](mcp.md#mcp-4)], admitting an ASCII subset of the names [[1]] allows:

| Input | Result |
| --- | --- |
| absent or empty array | no skills |
| non-array | reject with the adapter and `skills` validation path |
| entry not a non-blank string, or containing NUL | reject with its adapter and indexed validation path |
| relative path | resolve against the effective run `cwd`, otherwise the process cwd |
| path naming a regular file named `SKILL.md` | use its parent directory as the skill directory |
| path naming neither an existing directory nor such a file, following ordinary filesystem symlinks | reject with its adapter and indexed path |
| directory without a regular `SKILL.md` | reject with its adapter and indexed path |
| `SKILL.md` not opening with a `---` YAML frontmatter block that maps `name` and `description` to strings | reject with its adapter and indexed path |
| `name` outside `^[a-z0-9]+(-[a-z0-9]+)*$` or longer than 64 characters | reject with its adapter and indexed path, naming the grammar |
| `name` differing from the basename of the skill directory's absolute path after relative resolution and lexical normalization, before any link resolution | reject with its adapter and indexed path, naming both |
| `description` empty once trimmed of whitespace, or longer than 1024 characters | reject with its adapter and indexed path |
| another `SKILL.md` anywhere below the skill directory, following symbolic links to directories | reject with its adapter and indexed path, naming the nested file |
| a symbolic link inside the skill directory whose target does not resolve, or resolves outside it | reject with its adapter and indexed path, naming the link |
| an entry below the skill directory that is neither a regular file, a directory, nor a symbolic link | reject with its adapter and indexed path, naming the entry |
| two entries resolving to the same `name` | reject with the adapter and the later entry's indexed path |
| accepted list | preserve order and caller strings without mutation, each skill identified by its `name` |

### skills-3

When a built-in adapter materializes an accepted list [[skills-2](#skills-2)] into a carrier root it created, it shall create exactly one entry per skill, named by the skill's `name`, as a copy of the skill directory tree, each directory's entries copied in the code-unit order of their names, that preserves file modes, gives each directory its mode with owner read, write, and search added once its entries are copied so the snapshot stays removable, re-expresses each symbolic link relative to its copied location through the link's resolved target so a link written through an alias of the skill still resolves inside the copy, or copies that resolved target where the host cannot create a link, rejecting the materialization where a copy of that target would contain the link, directly or through other links, because no such copy would end, writing each entry under a temporary name outside every directory the runtime scans for skills on the same filesystem and renaming it into place, and leave no other entry in that root once materialization completes.

### skills-4

Where an adapter's removal item binds this requirement, when a run that created a carrier root or entry ends, after its native process has exited or its adapter's containment has given up on that process, or before its terminal or rejection leaves the adapter where no native process started, the adapter's cleanup shall remove every carrier entry and root the run created, and each parent directory it created while that parent is empty, attempting every removal, and select this outcome:

| Removal result | Outcome |
| --- | --- |
| every removal succeeds, or a parent is no longer empty | the run's ordinary outcome |
| a removal fails before terminal `done` or rejection, the caller signal has not fired, and the ordinary outcome already carries an `error` event or is a rejection | keep that outcome, appending each unremoved path to its message |
| a removal fails after terminal `done`, or after the caller signal fired | suppress it as [[engine-8](engine.md#engine-8)] suppresses a post-terminal exception, leaving the path behind |

### skills-5

The exported `SKILL_SUPPORT` shall expose deeply frozen `SkillSupport` descriptors with readonly `carrier`, optional `namespace`, and explanatory `notes` members through this matrix, describing transport delivery without promising that a model selects a skill or that a runtime policy admits it:

| Adapter | `carrier` | `namespace` | Notes |
| --- | --- | --- | --- |
| `claude-code` | `'run-private'` | `'cligent'` | per-run local plugin [[claude-code-85](adapters/claude-code.md#claude-code-85)] checked at initialization [[claude-code-86](adapters/claude-code.md#claude-code-86)]; the `Skill` tool must stay in any explicit allowlist and out of `disallowedTools`, as must a `Skill(cligent:<name>)` or `Skill(cligent:*)` deny rule; the model lists `cligent:<name>` and resolves the bare name while it is unique; a run skill's `allowed-tools` widens the run's permissions while it is active; under a managed `allowManagedPermissionRulesOnly` the run's grants are ignored, so a skill setting `allowed-tools`, `disallowed-tools`, or `hooks` asks and is denied unless the permission mode or an approver admits the ask; a managed `disableSideloadFlags` makes the run fail at start; another enabled plugin named `cligent` collides |
| `codex` | `'run-private'` | `'cligent'` | per-run plugin under the Codex home plugin cache [[codex-75](adapters/codex.md#codex-75)]; no delivery evidence before the first model turn, so a runtime, or another Codex process sharing the home, that drops the cache entry or disables plugins leaves the skills silently absent; another enabled plugin named `cligent` collides |
| `opencode` | `'run-private'` | absent | managed server only, through inline configuration skill paths that replace configured `skills.paths` for the run [[opencode-67](adapters/opencode.md#opencode-67)], checked through the server's skill list [[opencode-69](adapters/opencode.md#opencode-69)], which a same-named skill discovered elsewhere can fail; external mode rejects a non-empty list |

### skills-6

When `getSkillSupport(agent)` is called, it shall return the matching frozen descriptor [[skills-5](#skills-5)], map `claude` to `claude-code`, and return `undefined` for any unknown adapter, leaving custom adapters responsible for their own skill contract.

### Native Skills

### skills-9

The `nativeSkills` option shall describe an optional boolean selecting, for one run, whether the runtime's own skill discovery stays on: `false` turns it off as far as the adapter's levers reach [[skills-11](#skills-11)], leaving the run's `skills` [[skills-1](#skills-1)] delivered, and `true` or omission leaves it as the runtime configures it.

### skills-10

When a built-in adapter prepares a `nativeSkills` value, preparation shall select this result before any provider work, including managed-browser preparation [[mcp-4](mcp.md#mcp-4)]:

| Input | Result |
| --- | --- |
| absent or `true` | native discovery unchanged |
| `false` | select native discovery off for the run [[skills-9](#skills-9)] |
| any other value | reject with its adapter and `nativeSkills` validation path |

### skills-11

The exported `NATIVE_SKILL_SUPPORT` shall expose deeply frozen `NativeSkillSupport` descriptors with readonly `folders` holding `project` and `user` strings, readonly `reads` holding `project` and `user` string arrays, a boolean `disableSupported` indicating whether the adapter offers a per-run switch to disable native skill discovery, and explanatory `notes` members through this matrix, `folders.project` naming the folder relative to a run's working directory where the runtime, under its default trust and settings, discovers a persistent skill for a run whose working directory is the root of its repository, `folders.user` naming the folder relative to the user's home under the runtime's default environment, written with a leading `~/`, `reads` listing, written as `folders` writes them and with the `folders` entry first, the folders in the working directory and in the home whose direct skill folders the runtime loads by default, omitting folders in ancestors or subdirectories of the working directory, folders outside the home and the working directory, folders moved by an environment variable or named by configuration, skills nested deeper in a listed folder, and plugin, synced, and bundled skills, and the notes disclosing what `nativeSkills: false` leaves, what else it removes, and which runs reject it, without promising that a runtime offers no other skill:

| Adapter | `folders.project` | `folders.user` | `reads.project` | `reads.user` | `disableSupported` | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-code` | `.claude/skills` | `~/.claude/skills` | `.claude/skills` | `~/.claude/skills` | `true` | project, user, and synced skills dropped through a parent policy, which also adopts no plugin placed in a project or user skill folder, so that plugin's agents, hooks, MCP servers, and commands go too, bundled skills and workflows turned off, and the main thread filtered to the run's skills [[claude-code-90](adapters/claude-code.md#claude-code-90)]; subagents still list enabled marketplace plugins' skills and managed policy skills, and, where an administrator's policy tier does not merge parent settings, the project and user skills too; a resumed session keeps the native skill listings and bodies already in its history; no evidence before the first model turn |
| `codex` | `.agents/skills` | `~/.agents/skills` | `.agents/skills`, `.codex/skills` | `~/.agents/skills`, `~/.codex/skills` | `true` | bundled skills off and every native `SKILL.md` found before the run disabled by its path [[codex-82](adapters/codex.md#codex-82)]; skills of plugins enabled in the user configuration, which loads only without a permission policy, and of account-installed plugins stay, as does a skill written after the run starts; a resumed session keeps the native skill listings and bodies already in its history; every disabled path appears in the process arguments; rejects a run where a native skill root cannot be read or the disabled paths exceed the process-argument bound; no evidence before the first model turn |
| `opencode` | `.agents/skills` | `~/.agents/skills` | `.agents/skills`, `.claude/skills`, `.opencode/skills`, `.opencode/skill` | `~/.agents/skills`, `~/.claude/skills`, `~/.config/opencode/skills`, `~/.config/opencode/skill`, `~/.opencode/skills`, `~/.opencode/skill` | `true` | managed server only, dropping the `.claude/skills` and `.agents/skills` sources and the skill paths and URLs of configuration files [[opencode-72](adapters/opencode.md#opencode-72)]; skill folders of every configuration directory (the global one, `OPENCODE_CONFIG_DIR`, and `.opencode`), skill paths and URLs from organization or managed configuration, the built-in skill, and the caller's own inline skill entries stay; a resumed session keeps the native skill listings and bodies already in its history; external mode rejects `false` |

### skills-12

When `getNativeSkillSupport(agent)` is called, it shall return the matching frozen descriptor [[skills-11](#skills-11)], map `claude` to `claude-code`, and return `undefined` for any unknown adapter, leaving custom adapters responsible for their own native-skill contract.

## Verification

### skills-7

When filesystem integration tests prepare skill fixtures through accepted and rejected adapter paths, they shall verify the option shape [[skills-1](#skills-1)] and every preparation outcome [[skills-2](#skills-2)], including relative and absolute paths, a `SKILL.md` path, each frontmatter and name rejection, a nested `SKILL.md` behind a directory link, an escaping link, a dangling link, a whitespace-only description, a named pipe, duplicate names, and preserved ordering; verify a materialized root's entries, copied modes, relative and rewritten links, a link stepping out of a linked directory, a link to an ancestor and a pair of links through each other's directories rejected where the host creates no links, temporary-name writes outside the scanned directories and their renames, cancellation between copied entries, and absence of other files [[skills-3](#skills-3)]; and verify removal after the native process exits and after a run that never spawned, an empty and a non-empty created parent, and forced removal failures that append paths to an existing error event or rejection before it is reported or are suppressed after terminal `done` or caller abort [[skills-4](#skills-4)].

### skills-8

When a consumer imports skill discovery through the package entry point, the integration check shall verify the descriptor matrix and nested immutability [[skills-5](#skills-5)] and canonical, alias, and unknown lookup results [[skills-6](#skills-6)].

### skills-13

Where the fixture has empty, readable native skill roots and uses managed mode for OpenCode, when the integration check runs every real built-in adapter against a recording loader or spawner, it shall verify that the backend is reached with `nativeSkills` omitted, `true`, and `false` [[skills-9](#skills-9)], and that a string, a number, and an object each produce a rejection naming the adapter and `nativeSkills` before backend invocation [[skills-10](#skills-10)].

### skills-14

When a consumer imports native-skill discovery through the package entry point, the integration check shall verify the descriptor matrix and nested immutability [[skills-11](#skills-11)] and canonical, alias, and unknown lookup results [[skills-12](#skills-12)].

### skills-15

When a run selecting `nativeSkills: false` starts through the installed Codex SDK, recorded into a fixture subprocess under a throwaway home, with one skill in each folder the `codex` descriptor's `reads` lists, the integration check shall verify that the installed runtime's own catalog lists every one of those skills without the run's native-skill overrides [[skills-11](#skills-11)] and that the run disables every one [[skills-9](#skills-9)].

## References

[1]: https://agentskills.io/specification "Agent Skills specification"
