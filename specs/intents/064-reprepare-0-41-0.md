<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-064: Re-prepare Cligent 0.41.0

## Status

Task 1 complete (2026-12-12).
Independent review, owner acceptance and delivery are pending.

## Intent

Refresh the unpublished preparation at `e8aa1d5` to include the foreground Claude subagent fix in `169a109` [DR-057](../decisions/057-foreground-claude-subagents.md).
Keep version 0.41.0 and prepare one local commit on `release/0.41.0-reprepared` with `169a109` as its sole parent [[release-4](../packages/release.md#release-4)].
The owner handles delivery, tagging and publication.

## Deliverables

- [x] The dated 0.41.0 section of `CHANGELOG.md` explains the fix and its effects on hosts, with correct comparison links and an empty Unreleased section.
- [x] `docs/releases/0.41.0-preparation.md` reconciles the full range and the containing commit, justifies the minor version and records current pre-tag results [[release-14](../packages/release.md#release-14)].

## Tasks

1. [x] Review the full range, refresh the changelog and preparation evidence together, and update this record in the same task. The existing release and adapter specs apply unchanged. Review the planned message and staged contents before attesting to the containing commit under [DR-020](../decisions/020-audited-release-preparation.md).

## Verification

- Run `git log v0.40.0..169a109` and inspect each change, including the earlier preparation and merge resolutions. Reconcile all 62 commits against the notes or give a non-notable rationale. Check the count, subject classes and SHA-256 of `git log --reverse --format='%H%x09%s' v0.40.0..169a109` against the record [[release-15](../packages/release.md#release-15)].
- Check that the notes explain how foreground Claude subagents let hosts receive reports in the same turn when delegation is available [[claude-code-99](../packages/adapters/claude-code.md#claude-code-99)]. Verify the full auto-mode effect against [DR-057](../decisions/057-foreground-claude-subagents.md) — switching off background tasks also disables background Bash, PowerShell and forked skills, and prevents automatic backgrounding of timed-out commands and long MCP calls. Check that the generated tmux-play roles default to auto [[tmux-play-11](../packages/tmux-play.md#tmux-play-11)].
- Run `spex lint`, `npm test` and `npm run smoke:release` on the intended tree with full Git history and tags, isolated from unrelated local files. Confirm the release audit checks the date, headings, links, empty Unreleased and all three 0.41.0 version fields. Record fresh results for [[release-10](../packages/release.md#release-10)].
- Run `git diff --cached --check` and inspect `git diff --cached` and the planned message [[git-6](../packages/git.md#git-6)]. After committing, check `git show -s --format=%P HEAD` equals `169a1097d745802cfa610b6300499f991db004af` and `git diff --name-only HEAD^ HEAD` includes the preparation record.
- Leave the owner's check of live acceptance on `main`, delivery of the unchanged preparation, successful full CI on that commit [[release-7](../packages/release.md#release-7)] and the tag pending. Do not run live acceptance locally.
