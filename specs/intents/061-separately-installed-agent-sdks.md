<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-061: Implement Separately Installed Agent SDKs

## Status

Coder work on all nine tasks is complete (2026-12-10) on `feat/separate-agent-sdks-2`.
The Task 9 commit records its verification results and provider-test skips.
The independent review covered `2a47303..2b54ed4`, including the design commits `13519b9` and `f38e0e2`.
The second review covered `2a47303..2debac4`, including the first review fixes.
Each review-fix commit records its dispositions and verification.
Owner acceptance and manual branch publication follow separately.
This local change has no push, pull request, version bump, tag or release.

## Intent

Implement [DR-055](../decisions/055-separately-installed-agent-sdks.md) so users and hosts can install or update the SDKs they use independently of Cligent.
Prove that a caller can start with the production tarball alone, diagnose an absent or incompatible SDK, follow the applicable repair and use the adapter through the same installation.

## Deliverables

- [x] The published manifest, both lockfiles, packed contents and development/CI conformance checks agree on the three optional peers and their exact development targets.
- [x] The public readiness API, adapters, model discovery and launcher use the same installed runtime, fault precedence and installation-specific guidance.
- [x] Packed consumer and launcher acceptance demonstrate independent installation, repair and use of Claude and Codex, and independent SDK updates against unchanged Cligent.
- [x] Current user and host instructions and the unreleased breaking-change notice explain migration. The plain consumer change list is delivered at `/Users/basicthinker/Projects/SubLang/.spex-rsi/cligent-sdk-separation-consumers.md`.

## Tasks

1. [x] **Bind compatibility to the loaded runtime.** Update runtime resolution and the three lazy SDK loaders to observe the physical peer and its compatibility authority, gate on the floor and SDK Node range, retry a miss and retain an imported module's observation across on-disk changes. Exercise both initially supported and below-floor imports, Codex's selected runtime, and recovery in a fresh process under [[engine-139](../packages/engine.md#engine-139)] and [[engine-142](../packages/engine.md#engine-142)].
2. [x] **Report one readiness verdict across entry points.** Use the loader and mode-specific native or CLI probe in public readiness, availability, direct calls and model discovery. Cover fault precedence, verdict fields, command-free reasons, external CLI follow-up steps and missing-SDK versus native failures under [[engine-118](../packages/engine.md#engine-118)] and [[engine-86](../packages/engine.md#engine-86)]. Preserve adapter-specific validation order and the OpenCode external-server path.
3. [x] **Implement installation-scoped npm repairs.** Select shared guidance from the physical installation and owning manifest. Implement and execute the project, global, declaration/lock, native damage and shadowed-host cases of [[engine-140](../packages/engine.md#engine-140)] and [[engine-141](../packages/engine.md#engine-141)] through the public verdict and direct refusal. Preserve dependency classes, project ranges and the installed host.
4. [x] **Repair isolated pnpm global groups.** Identify the entry's active group and bin directory, preserve its companions, support the two specified pnpm argument forms and give manual instructions when ownership or repair is uncertain. Verify grouped installs and the collision and managed-store cases in [[engine-141](../packages/engine.md#engine-141)].
5. [x] **Use shared readiness in tmux-play.** Replace launcher-owned diagnosis and repair selection in configured and first-run paths. Exercise grouped roles, early refusal, the empty-home case and ready-only roster selection in the launcher and config tests under [[tmux-play-89](../packages/tmux-play.md#tmux-play-89)] and [[tmux-play-231](../packages/tmux-play.md#tmux-play-231)].
6. [x] **Ship the SDKs as optional peers.** Update `package.json`, both lockfiles, descriptor conformance and distribution checks. Remove the included-runtime installer and its pack entry. Convert fixtures that require a working SDK to supply it explicitly, and verify the packed manifest, SDK-free imports, declarations and CLI help under [[package-103](../packages/package.md#package-103)] and [[package-104](../packages/package.md#package-104)].
7. [x] **Prove direct repair through packed consumers.** Extend `npm run test:distributable` with the production layouts, real protocol exchanges, Node floors and independent version changes in [[package-105](../packages/package.md#package-105)] and [[package-201](../packages/package.md#package-201)]. For a repairable below-floor installation, assert the diagnostic names the installed version and floor, execute its exact command and confirm readiness in a fresh process. Document how a later registry check installs an exact published candidate in a clean prefix and verifies only SDKs supplied by its published dependency graph under [[release-24](../packages/release.md#release-24)].
8. [x] **Exercise the installed launcher.** Cover the global first-run, selected-SDK and damaged-native repair flows of [[tmux-play-201](../packages/tmux-play.md#tmux-play-201)] through the installed bin in `src/app/tmux-play/packed-sdk-repair.acceptance.test.ts`, using the real-glow acceptance harness. Wire the credential-free cases and their prerequisites into the existing CI jobs.
9. [x] **Deliver the consumer migration and verify the candidate.** Update `README.md`, the affected guides and `CHANGELOG.md` under `[Unreleased]`. Write the separately requested file with one plain list for each of Playbook, SLC and Spex IDE, using the consumer-specific changes in [DR-055](../decisions/055-separately-installed-agent-sdks.md). Run Verification and record actual results and skips for review.

Each task is one commit and includes any corrections needed to keep its affected spec items and tests in agreement with the accepted design.
The checklist is the only consumer deliverable outside Cligent.

## Verification

Run on the final local candidate, isolating its tracked inputs from the IDE's files.
Use one disposable scratch directory for temporary installs, caches and prefixes, record results, and remove each check's installation before starting the next.
For `npm test`, set `CLIGENT_TEST_PNPM_11_0`, `CLIGENT_TEST_PNPM_11_1`, `CLIGENT_TEST_PNPM_11_29` and `CLIGENT_TEST_PNPM_12` to the pnpm executables pinned by the Node 22 CI job.

- **Repository and distribution.** With Node 22 and the descriptor-pinned OpenCode CLI on PATH, run `npm ci`, `spex lint`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run smoke:release` (build, package, distributable and smoke), `node scripts/verify-codex-sdk.mjs` and `git diff --cached --check`. Retain the dependency-audit and conformance results. Run the direct Codex probe locally and retain the POSIX and native Windows CI coverage in [[codex-81](../packages/adapters/codex.md#codex-81)].
- **Runtime and repair.** In the integration suites run by the default and distributable checks, exercise every row of [[engine-118](../packages/engine.md#engine-118)], [[engine-141](../packages/engine.md#engine-141)] and [[engine-142](../packages/engine.md#engine-142)]. Compare public readiness, availability and direct execution. Run actionable commands verbatim under conflicting cwd, prefix, scope and omit settings, including a path with shell metacharacters. Inspect the resulting versions, manifests, lockfiles, native files and pnpm group members. Check the specific reason and absence of commands for host-controlled, manual and command-free cases.
- **Production install.** Run the packed checks with normal npm lifecycle and optional-dependency processing. Confirm all three peers are absent from Cligent alone, all documented imports and launcher help work on Node 18.3.0, and strict declarations compile on TypeScript 5.4. For Claude and Codex separately, start fresh in both an npm global prefix and a nested-strategy host project. From an unrelated cwd execute the command printed by a direct call, check the selected tested SDK and the absence of the others, then complete a credential-free exchange through that installed adapter and its real native executable. Exercise host-declared peers, unrelated decoys, the Claude SDK's Node minimum, floor/Node fault precedence, and each compatibility state after independently changing the SDK against the same tarball.
- **Installed launcher.** With real glow and tmux available, run `npm run test:acceptance -- src/app/tmux-play/packed-sdk-repair.acceptance.test.ts`. Check the empty first run leaves no config, each selected SDK's explicit config fails before session creation, and its printed command restores readiness and session construction. Repeat after removing the native executable while retaining its manifest. A fresh home seeds only the repaired adapter as Captain and player. Use isolated provider settings and submit no model request.
- **Provider checks.** Run `npm run test:acceptance -- src/adapters/auto-mode.acceptance.test.ts` with the repository's normal local gates. Record the outcomes of executed cases. Key-gated live cases without credentials are skipped and unverified. The credential-free packed exchanges remain required.
- **Migration.** Read the current install examples and unreleased changelog against [[package-33](../packages/package.md#package-33)]. Check that they identify the consumer break, reachable install location, host declarations, lockfile scope, tested targets and remaining prerequisites. Open the requested external file and compare each consumer's package, spec, diagnostics or assets, and install checks with the corresponding DR-055 list. Compare the package version and released history with `f38e0e2`.

Registry installation of an actual prerelease under [[release-23](../packages/release.md#release-23)] requires a later authorized publication.
Keep its source, dependency and integrity receipts and actual consumer results separate from local tarball evidence.
