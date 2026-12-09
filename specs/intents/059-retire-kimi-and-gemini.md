<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-059: Retire Kimi Code and Gemini CLI

## Status

All three implementation tasks are complete.
The two key-gated write-and-resume probes passed on `0314898` in the owner-authorized PR run.
Independent review raised findings on that revision.
Owner acceptance and merge remain pending.
[DR-053](../decisions/053-maintained-adapter-set.md), its package-spec changes, and the unreleased breaking-change notice are already in place.

## Intent

Implement the approved retirement of two unmaintained runtimes and Gemini's standalone NDJSON parser so changes no longer pay their test, CI, and maintenance costs.
Keep Claude Code, Codex, OpenCode, and the custom-adapter contract intact.

## Deliverables

- [x] No implementation, public or packed surface, runtime target, option value, dependency, test, fixture, CI installation, or credential use solely for either retired adapter or the standalone parser.
- [x] The three maintained adapters work through their existing library and tmux-play paths, including OpenCode's Google provider mappings and its Moonshot model and credential.
- [x] Current README, guides, examples, and executable checks agree with the accepted specs; released changelog entries and release records are unchanged.

## Tasks

1. [x] **Remove Kimi Code and ACP end to end.** Remove its adapter, schemas, CLI/ACP conformance probe, subpath, types, runtime/discovery and tmux-play registration, and Kimi-only effort, media and shared-workspace skill branches. Remove its tests, fixtures, acceptance home/global setup and Kimi-only CI installs and secret use; narrow mixed suites, packed-consumer checks and workflow assertions in the same commit. Remove the ACP SDK from the manifest and both lockfiles; decide direct `zod` placement from the surviving production dependency graph and packed install, not from the deleted import alone. Keep OpenCode's `MOONSHOT_API_KEY` path independent of the removed Kimi credential wiring.
2. [x] **Remove Gemini CLI and the standalone parser end to end.** Remove its adapter and helpers, `parseNDJSON`, their dedicated tests and fixtures, adapter exports, runtime/discovery and tmux-play registration, option types, restriction codes, CI install and `GEMINI_API_KEY` use. Rebase `PortableEffort` on the surviving ladder without changing its values. Narrow the remaining shared support tables, declarations, conformance, browser/media, smoke, and acceptance matrices to the maintained runtimes; preserve shared scenarios such as fanout using surviving players rather than deleting the scenario. Keep unrelated line-delimited transports.
3. [x] **Finish the consumer cutover and verify it.** Update current documentation and examples to match the shipped adapter set. Reconcile any residual implementation or spec discrepancy against [DR-053](../decisions/053-maintained-adapter-set.md); keep its released-ID reservations and existing breaking notice. Run Verification on the final candidate and record results, including which live cases actually executed.

Each removal task includes the corresponding positive exact-set tests and any necessary shared-spec corrections; do not add compatibility aliases or permanent tests dedicated to the retired runtimes.
Independent review, owner acceptance, and PR delivery are later steps, not implementation tasks.
The PR into `main` must list what Playbook, SLC, and the Spex IDE each need to change in adapter choices, stored configuration, and integration coverage where applicable; do not edit those repositories, merge before checks are green, bump the version, tag, or release.

## Verification

Use an isolated checkout of the candidate, without the IDE's untracked project files, retired CLIs, or retired credentials.

- **Repository:** With Node 22 and the pinned OpenCode CLI on PATH, run `npm ci`, `npm run prepush` (includes spec lint and typecheck), `node scripts/verify-license-headers.mjs`, `npm run lint`, `npm run build`, `node scripts/verify-default-model-catalogs.mjs`, `npm test`, and `npm run test:smoke`.
- **Distribution:** Run `npm run test:package` and `npm run test:distributable` with registry access. Check the clean tarball and installed TypeScript/JS consumer: only the three adapter subpaths in [[package-7](../packages/package.md#package-7)] load; their runtime targets and support-table keys match; neither retired subpath resolves and neither parser nor retired adapter artifacts (including declarations and maps) ship. Verify production install and conformance without ACP, retaining the included Claude/Codex SDKs and optional OpenCode SDK.
- **Config:** In a disposable copy of a valid tmux-play config, try `kimi` and `gemini` in turn as Captain and player using the config loader. Each must give the ordinary unknown-adapter error listing only `claude`, `codex`, and `opencode`; the unchanged valid config must load.
- **Retained runtimes:** With the browser prerequisites used by CI, run `npm run test:approvals` and `npm run test:browser`, including OpenCode's native question loop. On a host with the two provider API keys and a working Codex sandbox, run `npm run test:acceptance -- src/adapters/auto-mode.acceptance.test.ts -t '(claude|codex) auto mode auto-approves'`; require two passing fresh/resumed write probes. The owner authorized a one-time PR run for this change. Preserve three-player fanout and the full credentialed suite in the existing main/nightly acceptance job; do not count a later CI run as local evidence.
- **Residue and history:** Inspect tracked filenames with `git ls-files` and matches from `git grep -inE 'kimi|gemini|agentclientprotocol|parseNDJSON|ndjson'`, including both lockfiles, workflow secret mappings, current docs and fixtures. Classify matches by use: retirement and historical records, real provider/model references independent of the retired runtimes, and unrelated formats are not adapters. Require no remaining retired runtime path or dependency; retain OpenCode's `moonshotai-cn/kimi-k3` model. Compare the version, released changelog sections, and `docs/releases/` to the evaluated DECIDE tree (`de6f93e`); they must not change.

### Task 3 verification record

In an isolated checkout with Node 22.23.5 and OpenCode 1.18.33, every other live and hermetic check specified above ran and passed locally.

- Repository and distribution commands passed, including the license audit (364 files), unit suite (1,817 tests), smoke tests (13), registry audits, and the installed TypeScript and JavaScript consumers.
- Approval tests (90), browser tests (53, including the native OpenCode question loop), and the three-adapter fanout roster assertion passed. The full provider-backed fanout remains in main/nightly acceptance.
- The production install exposed exactly three built-in adapter subpaths, three runtime targets and the corresponding keys in all six support tables. Neither retired subpath resolved. The tarball contained no retired adapter or parser artifacts, and the installation contained no ACP SDK.
- The valid tmux-play config loaded. All four retired Captain/player configurations produced the ordinary unknown-adapter diagnostic. All six complete tmux-play YAML examples loaded, 33 TypeScript snippets parsed, and 20 local document links resolved.
- The tracked-file and content audit found only historical records, independent formats, provider model IDs and an incidental lockfile integrity match. The package version, changelog and release records matched `de6f93e`.
- **Skipped locally:** The Claude and Codex auto-mode probes that create a file and update it on resume require `ANTHROPIC_API_KEY` and `CODEX_API_KEY`, respectively. This machine uses signed-in accounts and has neither key. Neither probe executed locally. Both executed and passed in the macOS job of PR #108 on `0314898` (run `48298441565`, job `148284828880`). The review fix removes the one-time PR step under [DR-039](../decisions/039-merge-on-green.md). Its results carry forward for the unchanged probe and adapter behavior.
