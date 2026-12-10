<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-060: Deliver Cost Guidance to Delegating Parents

## Status

Task 1 complete (2026-12-09).
Independent review and owner acceptance are pending.
The owner will publish `feat/delegation-states-cost` by hand.

## Intent

Implement [DR-054](../decisions/054-delegation-to-reduce-cost.md) so Codex and Claude parents understand the cost of retaining material in context and can choose which work to delegate without lowering quality.
The decision records how to measure cost per accepted task afterwards using matched Spex runs.

## Deliverables

- [x] Both adapters deliver the exact guidance in [[codex-88](../packages/adapters/codex.md#codex-88)] and [[claude-code-61](../packages/adapters/claude-code.md#claude-code-61)] on eligible calls.
- [x] Adapter tests cover the named-model and `inherit` variants, provider-specific prompt composition, and existing exclusions.
- [x] The subagent section of `docs/guide.md` explains the caller's price statement and shows the current directive. The unreleased changelog records the change under [[release-3](../packages/release.md#release-3)].

## Tasks

1. [x] In one commit, update the shared guidance in `src/subagent-model.ts`, its Claude and Codex call sites, their exact-text tests, the guide, and the unreleased changelog. Use the adapter specs already updated by [DR-054](../decisions/054-delegation-to-reduce-cost.md). Preserve the tuning and tool-free admission rules of [DR-047](../decisions/047-provider-aware-model-defaults-and-fork-history.md) and [DR-010](../decisions/010-isolated-captain-control-calls.md).

## Verification

- Run `spex lint`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm test`, and `git diff --cached --check` on the implementation candidate.
- In the default suite, compare each adapter's complete emitted directive with its spec for named and inherited models crossed with pinned and parent-chosen effort. Check that only named models get the caller's price sentence and that `inherit` leaves single spaces between sentences.
- For Codex, verify fresh and resumed delivery, the history and override instructions, caller text and attachment order under [[codex-89](../packages/adapters/codex.md#codex-89)], and rejection of explicit tool lists under [[codex-11](../packages/adapters/codex.md#codex-11)]. For Claude, verify the unsnapshotted system prompt and its composition under [[claude-code-64](../packages/adapters/claude-code.md#claude-code-64)] and [[claude-code-65](../packages/adapters/claude-code.md#claude-code-65)]. Check that untuned calls and Claude calls excluding `Agent` or `Task`, including tool-free calls, receive no child tuning.
- Run `npm run test:acceptance -- src/adapters/codex-subagents.acceptance.test.ts src/adapters/subagent-model.acceptance.test.ts` for the native Codex loopback and Claude subagent checks. Record executed cases and any harness-reported skips separately.
- Compare the guide's named-model and `inherit` wording with both adapter specs and check that the changelog entry is under `[Unreleased]`.

All eight native Codex loopback cases passed.
The five Claude live cases were skipped because `ANTHROPIC_API_KEY` was missing and remain unverified.
For this run, the owner accepted the passing hermetic tests for all four variants of the Claude instruction text as sufficient to complete the task.
