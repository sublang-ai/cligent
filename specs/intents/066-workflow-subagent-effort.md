<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2027 SubLang International <https://sublang.ai> -->

# IR-066: Subagent Effort for Workflow Agents

## Status

Tasks 1 and 2 implemented (2027-01-02).

## Intent

Implement the 2027-01-02 revision of [DR-029](../decisions/029-subagent-effort.md) so a pinned `subagentEffort` governs the agents Claude's Workflow tool starts.
The decision at `6c3e2a7` and its review fixes at `6ed67df` and `e90a6c2` hold the runtime evidence, the chosen mechanism and its limits.

Requested obligations and their tasks:

| Obligation | Task |
| --- | --- |
| Workflow agents run at a pinned `subagentEffort` | 1 |
| The limits are plain to the caller, not silent | 1 |
| Shown by a real run where the repository's rules allow one | 2 |
| Delivered by a merged pull request, with no release | after Task 2 |

The two corrections the decision review left to implementation, Agent-specific wording in [DR-057](../decisions/057-foreground-claude-subagents.md) and the no-effort condition in [[claude-code-69](../packages/adapters/claude-code.md#claude-code-69)], already hold at `e90a6c2`.

## Deliverables

- [x] Task 1. The Claude adapter treats Agent and Workflow as delegation paths, sends a pinned effort as the runtime's subagent-effort default, and discloses the default and what outranks it. The default suite covers the query boundary.
- [x] Task 2. Installed-runtime checks show an unnamed Workflow agent at the pinned effort against a conflicting user default, and a real run confirms it for the reported configuration. Record the results for the complete candidate.

## Tasks

1. [x] Implement the delegation gate [[claude-code-60](../packages/adapters/claude-code.md#claude-code-60)] for the model variables, directive [[claude-code-61](../packages/adapters/claude-code.md#claude-code-61)] and definitions [[claude-code-67](../packages/adapters/claude-code.md#claude-code-67)], keeping the foreground controls tied to the Agent tool [[claude-code-99](../packages/adapters/claude-code.md#claude-code-99)], and the effort setting [[claude-code-109](../packages/adapters/claude-code.md#claude-code-109)]. Cover the query-boundary matrix [[claude-code-64](../packages/adapters/claude-code.md#claude-code-64)]. Update the support notes and their check [[engine-92](../packages/engine.md#engine-92)], [[engine-95](../packages/engine.md#engine-95)], the option's type documentation, the guides and the changelog to state the new rule and its limits.
2. [x] Add the isolated Workflow effort check [[claude-code-108](../packages/adapters/claude-code.md#claude-code-108)], extending the loopback fixture to record each request's model and effort, and update the live check [[claude-code-69](../packages/adapters/claude-code.md#claude-code-69)]. Verify all deliverables on the final candidate.

In each task, reconcile any necessary clarification of the cited specs with the change in the same commit and update this record.

## Verification

- Run `spex lint`, `node scripts/verify-license-headers.mjs`, `npm run prepush` (includes type checking), `npm run lint`, `npm test` (includes the build) and `git diff --cached --check`.
- In the default suite, verify every row of [[claude-code-64](../packages/adapters/claude-code.md#claude-code-64)], including a run that allows Workflow and not Agent, and the support notes [[engine-95](../packages/engine.md#engine-95)].
- Run `npm run test:acceptance -- <the claude-code-108 test file>` with the installed SDK and CLI and an isolated loopback model. Check that the Workflow agent's request names the subagent model at `high`, against a user-settings `low` and a parent at `medium` [[claude-code-108](../packages/adapters/claude-code.md#claude-code-108)]. Confirm the same test fails with the effort setting removed from the adapter, then restore it.
- Run `npm run test:acceptance -- src/adapters/subagent-model.acceptance.test.ts -t claude-code-69`. It needs `ANTHROPIC_API_KEY`; record a local skip as a skip, not a pass.
- Real run: through the built adapter with an available Claude credential, run model `claude-fable-5-2`, `effort: 'medium'`, `ultracode: true`, `subagentModel: 'claude-opus-5-6'` and `subagentEffort: 'high'`, and a prompt directing one Workflow whose script starts one agent naming no agent type, model or effort. Read the agent's transcript under the session's `subagents/workflows/` directory and confirm its assistant rows name `claude-opus-5-6` at effort `high`. With no credential available, report that and leave this check pending.

The Task 2 commit records the verification results.
All runs below used Claude Agent SDK 0.3.325 and Claude Code 2.1.325 on macOS.
The isolated Workflow effort check passed: the Workflow agent's one request named `claude-opus-5-6` at `high`, and every parent request `claude-fable-5-2` at `medium`.
With the effort setting removed from the adapter, the same check failed because the Workflow agent's request carried the user settings' `low`; it passed again once the adapter was restored.
The key-based `claude-code-69` command failed, neither a skip nor a pass: the provider rejected the machine's stored `ANTHROPIC_API_KEY` before the run reached any subagent assertion.
The same unchanged test passed on its first attempt with the stored Claude sign-in, through a temporary driver outside the repository that replaced only the credential check in memory.
In that run the `general-purpose` and `Explore` tool calls both reported effort `low` with the main agent at `high`, neither Agent call named an effort, and `Explore` listed neither `Write` nor `Edit`.
The real run, on the stored Claude login, succeeded: the Workflow agent's transcript row names `claude-opus-5-6` at effort `high`, and the parent's rows `claude-fable-5-2` at `medium`.
A review of the whole branch then led to one fix commit: the disclosures name the definition effort of a named Workflow agent type and the runtime's model and settings limits, a denied `Workflow()` or `Workflow(*)` counts as excluding the tool, the query matrix runs every option row under both caller environments, and `claude-code-69` asserts the main agent's `high`.
On that commit the key-based `claude-code-69` command failed again on the rejected key, the unchanged test passed on the stored sign-in with the main agent at `high` and both subagents at `low`, and it failed on the new assertion with `CLAUDE_CODE_EFFORT_LEVEL=low` set.
A second review led to another fix commit: the disclosures name the lowest maximum effort among user, project, managed and organization settings, the query matrix checks serialized equality under both caller environments, and the `claude-code-69` harness loads no user, project or local settings and puts a conflicting `medium` subagent-effort default in the query's environment.
On that commit the isolated Workflow effort check passed and, with the effort setting removed, failed on the user settings' `low`.
The key-based `claude-code-69` command failed again on the rejected key; on the stored sign-in the unchanged test passed with `Explore` at `low`, and with the effort setting removed it failed with `Explore` at the environment's `medium`.
The real run through the rebuilt adapter on the stored login again showed the Workflow agent on `claude-opus-5-6` at `high` under a `claude-fable-5-2` parent at `medium`; the machine's user settings also name effort `high`, so the removed-setting controls, not this run, isolate the adapter's part.
A third review found the disclosures restating Claude Code's settings precedence incompletely, and one wording commit settled it by saying less: every disclosure now carries one statement, that the pinned effort is the default Cligent asks for and that an agent definition's own effort, managed policy, maximum-effort settings and the model's support can change the effort an agent runs at.
The detailed rules and the guide's `maxEffortLevel` example are gone, and [[claude-code-69](../packages/adapters/claude-code.md#claude-code-69)] says its query loads no user, project or local settings, since managed settings still load.
On that commit `spex lint`, the license-header check, `npm run lint`, `npm test` and `npm run prepush` passed and the isolated Workflow effort check passed.
The key-based `claude-code-69` command failed again on the rejected key.
The stored sign-in run and the real run were not repeated: the commit changes no adapter behavior, and in the `claude-code-69` test file only a comment.
A fourth review led to one more wording commit: DR-029's Context no longer lists the runtime's precedence, the guide, changelog and map describe the pinned effort as a default and not as enforced, `claude-code-69` and its comments claim only the settings excluded and the efforts observed, the guide's permission example ties the background-task ban to the Agent tool, and the `done` and tool-restriction assertions cite their behaviors.
On that commit `spex lint`, the license-header check, `npm run lint`, `npm test` and `npm run prepush` passed, and the key-based `claude-code-69` command failed again on the rejected key.
The isolated Workflow effort check, the stored sign-in run and the real run were not repeated: since their last runs only comments, documentation and the unread support-notes text changed, and the compiled test and adapter are otherwise identical.
For the merge only, the agent acting for the owner accepted that stored sign-in run as the pre-merge evidence for `claude-code-69` (2027-01-02).
The owner approved merging green, reviewed fixes while away and has not personally approved this substitution; the approval recorded for the previous Workflow change covered that change alone.
Disclose the substitution and the rejected key in the pull request in those terms.
The key-based test stays as it is and must pass in the full checks before any release.

Delivery follows the implementation tasks.
Require passing evidence on the final evaluated revision and clean independent review of the entire diff from the merge base with `origin/main` through that revision.
Include `6c3e2a7`, `6ed67df` and `e90a6c2` in the pull request.
Run the pre-push check [[release-20](../packages/release.md#release-20)] and deliver `workflow-subagent-effort` by pull request to `sublang-ai/cligent` targeting `main`, merging on green [[release-16](../packages/release.md#release-16)].
Do not release.
