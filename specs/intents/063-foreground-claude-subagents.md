<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-063: Keep Claude Subagent Reports in the Calling Turn

## Status

Planned (2026-12-12).
Task 1 is pending on `fix/subagent-acceptance-waits`.

## Intent

Implement [DR-057](../decisions/057-foreground-claude-subagents.md) so a host can receive a delegated answer before the first ordinary SDK result ends the run.
Acceptance run `48995250406` on `e8aa1d5` returned a progress reply instead of the word from the file.

## Deliverables

- [ ] The Claude adapter requests foreground execution under [[claude-code-99](../packages/adapters/claude-code.md#claude-code-99)] while preserving terminal handling [[claude-code-24](../packages/adapters/claude-code.md#claude-code-24)].
- [ ] Query mapping, isolated SDK and live checks cover the decision while retaining the full model evidence in [[claude-code-66](../packages/adapters/claude-code.md#claude-code-66)].

## Tasks

1. [ ] In one commit, update `src/adapters/claude-code.ts`, its query-boundary tests and the Claude subagent acceptance tests. Append the effort recorder to existing hooks for [[claude-code-68](../packages/adapters/claude-code.md#claude-code-68)] and [[claude-code-69](../packages/adapters/claude-code.md#claude-code-69)]. Use the specs at `bf62f07` and reconcile any necessary clarifications in the same commit. Leave the version, changelog and preparation record to the owner for manual release preparation and publication.

## Verification

- Run `spex lint`, `npm run lint`, `npm run typecheck`, `npm test` (includes the build) and `git diff --cached --check` on the implementation candidate.
- In the default suite, verify [[claude-code-64](../packages/adapters/claude-code.md#claude-code-64)] across permission modes, tuned and untuned runs, and Agent or Task exclusions. Check the auto setting, the other modes' input-only hook including remote requests, and omission of both controls where delegation is excluded.
- Run `npm run test:acceptance -- src/__tests__/claude-foreground.acceptance.test.ts` against the installed SDK and an isolated loopback model without live credentials. Verify all four cases in [[claude-code-100](../packages/adapters/claude-code.md#claude-code-100)], including local fallback from remote isolation.
- Run `npm run test:acceptance -- src/adapters/subagent-model.acceptance.test.ts` under [[claude-code-219](../packages/adapters/claude-code.md#claude-code-219)]'s credential, skip and retry rules. Record skips separately from passes and never print credentials. Confirm the original case still checks the returned word, competing or omitted per-call model, nonempty subagent frames all served by Haiku, and Haiku usage. Check the effort cases and [[claude-code-101](../packages/adapters/claude-code.md#claude-code-101)]'s background request, input evidence, absence of denials, completion of every Agent task before the first result and sole successful terminal carrying the word.
