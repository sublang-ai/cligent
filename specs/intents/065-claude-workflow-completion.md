<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-065: Return Claude's Answer After Workflow Completion

## Status

Tasks 1 and 2 implemented (2026-12-29).
The owner selected the stored Claude sign-in for pre-merge verification.

## Intent

Implement [DR-060](../decisions/060-claude-workflow-completion.md) so a caller receives Claude's answer after its Workflow finishes, even when the launch turn ends with a promise to report later.
Before the decision, probes with Agent SDK 0.3.325 and Claude Code 2.1.325 confirmed both a later notification turn and delivery within an active turn.
The decision at `678904a` and its review fixes at `e5aa26c` cover that evidence, deliberate stops, independent waits and the replay flag.

## Deliverables

- [x] Task 1. A single Claude query returns the answer, preserves bounded cancellation and teardown, and ignores unrelated background work. The default suite covers the result and timing rules.
- [x] Task 2. Installed-runtime checks exercise both report paths and the live auto-mode Ultracode case. Record the results for the complete candidate.

## Tasks

1. [x] Implement streaming input and replay [[claude-code-46](../packages/adapters/claude-code.md#claude-code-46)], query teardown [[claude-code-104](../packages/adapters/claude-code.md#claude-code-104)], Workflow report tracking [[claude-code-102](../packages/adapters/claude-code.md#claude-code-102)], independent deadlines [[claude-code-103](../packages/adapters/claude-code.md#claude-code-103)] and terminal selection [[claude-code-24](../packages/adapters/claude-code.md#claude-code-24)] in the Claude adapter. Adapt affected prompt and query fixtures, cover the controlled-clock matrix [[claude-code-105](../packages/adapters/claude-code.md#claude-code-105)] and add the fix to `CHANGELOG.md` under Unreleased [[release-3](../packages/release.md#release-3)].
2. [x] Add the isolated Workflow suite [[claude-code-106](../packages/adapters/claude-code.md#claude-code-106)]. In the existing auto-mode harness, include the ID in the live Workflow test's name [[claude-code-107](../packages/adapters/claude-code.md#claude-code-107)] so the command below selects it. Verify all deliverables on the final candidate.

In each task, reconcile any necessary clarification of the cited specs with the change in the same commit and update this record.

## Verification

- Run `spex lint`, `node scripts/verify-license-headers.mjs`, `npm run prepush` (includes type checking), `npm run lint`, `npm test` (includes the build) and `git diff --cached --check`.
- In the default suite, verify single-message input and replay [[claude-code-47](../packages/adapters/claude-code.md#claude-code-47)], including attachments and resumes [[claude-code-72](../packages/adapters/claude-code.md#claude-code-72)]. Exercise every row of [[claude-code-105](../packages/adapters/claude-code.md#claude-code-105)] through `Cligent`, including stop and relaunch, idle expiry, healthy work beyond an hour, pending approvals, single terminal accounting and cancellation within the 500 ms drain [[engine-35](../packages/engine.md#engine-35)].
- Run `npm run test:acceptance -- src/__tests__/claude-workflow.acceptance.test.ts` with the installed SDK and CLI and an isolated loopback model. Check both matching origins, silent replay, survival past the short native idle ceiling and exactly one successful answer containing the workflow's word before the unrelated shell finishes [[claude-code-106](../packages/adapters/claude-code.md#claude-code-106)].
- For this delivery, run `vitest run --config <temporary-driver> src/adapters/auto-mode.acceptance.test.ts -t claude-code-107` on the final candidate with the stored Claude sign-in. Use a temporary driver outside the repository to replace only the credential check in memory. Keep the fresh-probe retry rules [[claude-code-219](../packages/adapters/claude-code.md#claude-code-219)] and all assertions [[claude-code-107](../packages/adapters/claude-code.md#claude-code-107)]. Confirm native auto mode, Ultracode, a registered Workflow, delivery of its report and the sole successful answer with the temporary file's word.

The Task 2 commit records the verification results.
Both isolated paths passed with Agent SDK 0.3.325 and Claude Code 2.1.325.
The live test skipped locally because `ANTHROPIC_API_KEY` was absent.
A supplemental run through the built adapter using the stored Claude login confirmed native auto mode, Ultracode, one Workflow, a matching notification result and one successful answer containing the file's word.
The owner ruled out API credit use for this change.
Leave the key-based test in place for the repository's pre-release checks and state in the pull request that the live assertions ran with the stored sign-in instead.

Delivery follows the implementation tasks.
Require passing evidence on the final evaluated revision and clean independent review of the entire diff from the merge base with `origin/main` through that revision.
Preserve the authorized branch-entry history at `77b4b4e` and include both `678904a` and `e5aa26c` in the pull request.
Run the pre-push check [[release-20](../packages/release.md#release-20)] and deliver `await-claude-workflow-results` by pull request to `sublang-ai/cligent` targeting `main`, merging on green [[release-16](../packages/release.md#release-16)].
