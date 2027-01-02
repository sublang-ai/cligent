<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Spec Map

Quick-reference index for locating decisions and spec packages.
Spec items are the source of truth.
Code can be inconsistent with specs during development.

## Authoring and reviewing specs

Know the rules in [`meta.md`](meta.md) before authoring, modifying, or reviewing a DR, IR, or item.

## Layout

```text
decisions/    Decision records (DRs)
intents/      Intent records (IRs)
packages/     Spec packages (one file per package)
map.md        This index
meta.md       The spec of specs
```

## Decisions

| ID | File | Summary |
| --- | --- | --- |
| [DR-000](decisions/000-spec-structure-format.md) | 000-spec-structure-format.md | Spec structure and format |
| [DR-001](decisions/001-unified-cli-agent-interface-architecture.md) | 001-unified-cli-agent-interface-architecture.md | Unified CLI-agent library architecture |
| [DR-002](decisions/002-unified-event-stream-and-adapter-interface.md) | 002-unified-event-stream-and-adapter-interface.md | Unified events and adapter contract |
| [DR-003](decisions/003-role-scoped-session-management.md) | 003-role-scoped-session-management.md | Role-scoped sessions and continuity |
| [DR-004](decisions/004-tmux-play-captain-architecture.md) | 004-tmux-play-captain-architecture.md | tmux-play Captain and player architecture |
| [DR-005](decisions/005-per-adapter-permission-configuration.md) | 005-per-adapter-permission-configuration.md | Portable permission policy and adapter mappings |
| [DR-006](decisions/006-workspace-writable-paths.md) | 006-workspace-writable-paths.md | Workspace-relative writable paths |
| [DR-007](decisions/007-tmux-play-dynamic-player-visibility.md) | 007-tmux-play-dynamic-player-visibility.md | tmux-play dynamic player visibility |
| [DR-008](decisions/008-captain-pre-close-lifecycle.md) | 008-captain-pre-close-lifecycle.md | Captain pre-close lifecycle |
| [DR-009](decisions/009-adapter-scoped-effort-vocabularies.md) | 009-adapter-scoped-effort-vocabularies.md | Adapter-scoped effort vocabularies under one `effort` option, provider-native values owned by their adapter |
| [DR-010](decisions/010-isolated-captain-control-calls.md) | 010-isolated-captain-control-calls.md | Isolated Captain control calls: per-call resume and tool restriction, enforced or rejected before backend invocation |
| [DR-012](decisions/012-runtime-derived-tmux-play-defaults.md) | 012-runtime-derived-tmux-play-defaults.md | Runtime-derived tmux-play defaults |
| [DR-013](decisions/013-cligent-owned-runtime-compatibility.md) | 013-cligent-owned-runtime-compatibility.md | Cligent-owned agent-runtime compatibility: shipped descriptors, open published ranges, loader-produced structured readiness verdicts and exact repairs |
| [DR-014](decisions/014-unified-token-usage-breakdown.md) | 014-unified-token-usage-breakdown.md | Unified usage accounting |
| [DR-015](decisions/015-managed-tmux-play-lifecycle.md) | 015-managed-tmux-play-lifecycle.md | Managed tmux-play launch lifecycle |
| [DR-016](decisions/016-tmux-pane-logical-identity.md) | 016-tmux-pane-logical-identity.md | Logical tmux pane identity |
| [DR-017](decisions/017-spec-generation-migration.md) | 017-spec-generation-migration.md | Spec-generation migration and released-ID mappings |
| [DR-019](decisions/019-superseded-item-retirements.md) | 019-superseded-item-retirements.md | Superseded-item retirement and permanent ID reservations |
| [DR-020](decisions/020-audited-release-preparation.md) | 020-audited-release-preparation.md | Audited release-preparation evidence |
| [DR-021](decisions/021-agent-runtime-fast-mode.md) | 021-agent-runtime-fast-mode.md | Adapter-scoped fast-mode requests and authentic observations |
| [DR-022](decisions/022-definite-session-rejection.md) | 022-definite-session-rejection.md | Typed pre-execution resume rejection, preserved to hosts without automatic retry |
| [DR-023](decisions/023-provider-model-discovery.md) | 023-provider-model-discovery.md | On-demand runtime model catalogs, model effort/fast facts and honest unavailable results |
| [DR-024](decisions/024-optional-cost-estimation.md) | 024-optional-cost-estimation.md | Optional estimates using caller rates or cached external pricing |
| [DR-025](decisions/025-native-executable-availability.md) | 025-native-executable-availability.md | Native-executable presence in availability and readiness, unsupported hosts, host-facing lookup |
| [DR-026](decisions/026-runtime-reported-model-identity.md) | 026-runtime-reported-model-identity.md | Runtime-reported model descriptions, names, unconfigured default and init-time model |
| [DR-027](decisions/027-latest-models-oldest-serving-runtime.md) | 027-latest-models-oldest-serving-runtime.md | Latest models in every default and example; floors at the oldest release serving the latest models |
| [DR-028](decisions/028-subagent-model.md) | 028-subagent-model.md | Adapter-scoped subagent model: Claude forces every subagent onto it and composes a delegation directive into its system prompt |
| [DR-029](decisions/029-subagent-effort.md) | 029-subagent-effort.md | Subagent effort beside the subagent model: `inherit`, a pinned or agent-chosen effort requested through registered subagent definitions, a pinned effort also set as the runtime's default for Workflow agents and other subagents naming none, one directive grammar |
| [DR-030](decisions/030-players-see-only-their-own-mcp-servers.md) | 030-players-see-only-their-own-mcp-servers.md | Every Claude run confines its MCP servers to those the query passes: `strictMcpConfig: true` and the claude.ai connector gate on every run, `settingSources` unchanged |
| [DR-031](decisions/031-media-input-and-computer-use.md) | 031-media-input-and-computer-use.md | Per-call local media attachments and native prompt-driven computer use |
| [DR-032](decisions/032-browser-tools-and-media-output.md) | 032-browser-tools-and-media-output.md | Caller-selected MCP tools, managed browser setup, and normalized media output |
| [DR-033](decisions/033-host-capabilities-and-browser-readiness.md) | 033-host-capabilities-and-browser-readiness.md | Contextual host capability facts, browser launch proof, and Electron child invocation |
| [DR-034](decisions/034-live-host-tool-approvals.md) | 034-live-host-tool-approvals.md | Per-invocation native tool approval handlers, bounded lifecycle and honest transport capabilities |
| [DR-035](decisions/035-deterministic-claude-session-title.md) | 035-deterministic-claude-session-title.md | Deterministic fresh Claude native titles using the existing session UUID, preserving resumed titles |
| [DR-036](decisions/036-cross-agent-skill-installation.md) | 036-cross-agent-skill-installation.md | Shared `skills` option, portable validation, run-scoped snapshot carriers per runtime, opened invocation |
| [DR-037](decisions/037-per-run-native-skill-switch.md) | 037-per-run-native-skill-switch.md | Shared `nativeSkills` switch turning a runtime's own skill discovery off per run, per-adapter levers and disclosed residue, frozen install and read folders |
| [DR-038](decisions/038-native-skills-in-tmux-play-call-settings.md) | 038-native-skills-in-tmux-play-call-settings.md | `nativeSkills` in tmux-play call settings: admitted, snapshotted and forwarded unchanged, no configured default |
| [DR-039](decisions/039-merge-on-green.md) | 039-merge-on-green.md | Merge on green: protected `main`, auto-merge once the merge checks and `artifact-policy` pass on the pull request's head, one run per head, no provider secret on a pull request, attribution footers allowed in descriptions alone, kept base branches, a pre-push check, deterministic suites |
| [DR-040](decisions/040-native-windows-codex-isolation.md) | 040-native-windows-codex-isolation.md | Direct native Codex through the official SDK on every platform, inheriting user configuration, with no wrapper, supervisor or injected shell-cache policy |
| [DR-041](decisions/041-codex-final-response.md) | 041-codex-final-response.md | Codex terminal result follows the public SDK final-response contract |
| [DR-043](decisions/043-audited-development-matchers.md) | 043-audited-development-matchers.md | Exact development matcher substitutions with consumer compatibility checks and unchanged runtime/audit safeguards |
| [DR-044](decisions/044-codex-subagent-tuning.md) | 044-codex-subagent-tuning.md | Codex subagent defaults and per-call delegation instructions, preserving native precedence |
| [DR-045](decisions/045-independent-claude-ultracode.md) | 045-independent-claude-ultracode.md | Independent Claude Ultracode boolean, legacy effort shorthand, native defaults, and transport support |
| [DR-046](decisions/046-primary-and-subagent-defaults.md) | 046-primary-and-subagent-defaults.md | Shipped primary model pins for direct providers with no subagent tuning, and schema-neutral Codex spawn instructions |
| [DR-047](decisions/047-provider-aware-model-defaults-and-fork-history.md) | 047-provider-aware-model-defaults-and-fork-history.md | Shared provider-aware primary model defaults, task-selected Codex fork history, and no child tuning where delegation is excluded |
| [DR-048](decisions/048-claude-durable-primary-model-continuity.md) | 048-claude-durable-primary-model-continuity.md | Claude Code selects an omitted resumed model; environment overrides remain effective |
| [DR-050](decisions/050-deferred-development-audit.md) | 050-deferred-development-audit.md | Development audit deferral of one advisory for Cligent 0.40.0 only; later versions strict |
| [DR-051](decisions/051-call-scoped-captain-cancellation.md) | 051-call-scoped-captain-cancellation.md | Proposed: a per-call abort signal on `callCaptain` that cancels and drains that call alone while its turn stays usable, with turn-wide cancellation unchanged |
| [DR-052](decisions/052-patched-cross-spawn-beneath-the-opencode-sdk.md) | 052-patched-cross-spawn-beneath-the-opencode-sdk.md | Exact `cross-spawn@7.1.2` beneath the OpenCode SDK in the development graph, matcher substitutions at `minimatch@11.0.10`, verified through the SDK's own launch path on Linux and Windows |
| [DR-053](decisions/053-maintained-adapter-set.md) | 053-maintained-adapter-set.md | Only Claude Code, Codex, and OpenCode remain built in; the other two adapters and the standalone NDJSON parser retire without successors, and their released IDs stay reserved |
| [DR-054](decisions/054-delegation-to-reduce-cost.md) | 054-delegation-to-reduce-cost.md | Codex and Claude explain delegation's cost savings and leave task selection and verification to the parent |
| [DR-055](decisions/055-separately-installed-agent-sdks.md) | 055-separately-installed-agent-sdks.md | Host-installed optional SDK peers, Cligent-owned readiness and repairs, and packed and registry consumer acceptance |
| [DR-056](decisions/056-outside-run-failures.md) | 056-outside-run-failures.md | Structured outside failures on errors and terminal results, reported limit timing, and host-owned recovery |
| [DR-057](decisions/057-foreground-claude-subagents.md) | 057-foreground-claude-subagents.md | Request foreground Claude subagents when the Agent tool is available by disabling background tasks in auto mode and updating only Agent inputs in other modes |
| [DR-058](decisions/058-full-checks-before-the-release-tag.md) | 058-full-checks-before-the-release-tag.md | One minimal merge job, full checks holding every merge check nightly, on demand and in each release, releases started only by dispatch, and the tag created on the checked commit after they pass, before its checked tarball is published |
| [DR-059](decisions/059-a-subagent-model-is-the-users-choice.md) | 059-a-subagent-model-is-the-users-choice.md | No subagent model the user did not choose: the resolver and first-run tmux-play configurations name a primary model alone, an untuned call gets no directive, forced model or definitions on any adapter, and existing configuration files keep what they hold |
| [DR-060](decisions/060-claude-workflow-completion.md) | 060-claude-workflow-completion.md | Wait for Claude's Workflow answer with independent report deadlines, releasing stopped workflows and ignoring unrelated tasks |

## Packages

| File | Summary |
| --- | --- |
| [approvals.md](packages/approvals.md) | Live tool approval requests, host decisions and bounded lifecycle |
| [capabilities.md](packages/capabilities.md) | Contextual capability discovery and browser preparation |
| [claude-code.md](packages/adapters/claude-code.md) | Claude Code SDK adapter |
| [attachments.md](packages/attachments.md) | Local-file attachment inputs, validation, and transport discovery |
| [codex.md](packages/adapters/codex.md) | Codex SDK adapter |
| [cost-estimation.md](packages/cost-estimation.md) | Optional text-token cost estimation and external pricing cache |
| [mcp.md](packages/mcp.md) | Caller MCP servers and managed browser |
| [media.md](packages/media.md) | Normalized media output and host rendering |
| [engine.md](packages/engine.md) | Cligent engine and shared adapter contract |
| [git.md](packages/git.md) | Commit workflow and message conventions |
| [licensing.md](packages/licensing.md) | SPDX header policy |
| [opencode.md](packages/adapters/opencode.md) | OpenCode SDK and server adapter |
| [package.md](packages/package.md) | Distributable package configuration |
| [release.md](packages/release.md) | Versioning, release workflow, full checks, and the merge gate into `main` |
| [skills.md](packages/skills.md) | Caller-supplied skills, validation, snapshot, removal, transport discovery, and the native-skill switch |
| [tmux-play.md](packages/tmux-play.md) | tmux-play multi-agent application |
