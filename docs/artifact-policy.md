<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# GitHub artifact policy

The `Artifact Policy` workflow reports `artifact-policy` against the exact pull-request head. It checks commit messages and rereads the title and description when they change. A description may carry the attribution footer agent tools add; a title may not. GitHub’s signed-commit rules verify branch pushes. Existing CI jobs continue to run their own suites. The release workflow checks the dispatched commit and the exact prepared notes before it runs the full checks, creates the tag and publishes to npm. The publish and edit audit checks the GitHub release record.

Run `node scripts/artifact-policy.mjs commit-message <message-file>` to check a local commit message. For automatic local validation, call the same command with `"$1"` from your existing `commit-msg` hook.
