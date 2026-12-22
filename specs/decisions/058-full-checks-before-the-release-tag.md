<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-058: Full Checks Before the Release Tag

## Status

Accepted (2026-12-22).
Amends [DR-020](020-audited-release-preparation.md), [DR-039](039-merge-on-green.md), [DR-043](043-audited-development-matchers.md), [DR-050](050-deferred-development-audit.md).

## Context

The owner directed that merging require only minimal checks, and that a release run the full checks on the exact code it publishes and create its tag only after they pass.
A pull request runs eight jobs on three operating systems and four Node versions, which hold up every merge for what only a release needs to know.
A release started by a pushed tag leaves that tag behind when a check fails, and a tarball rebuilt after the checks is not the one they checked.

## Decision

- A merge into `main` requires the **merge checks**: one job, `checks`, on Linux and one Node version, holding the static gates, the build and the default test suite.
- The **full checks** are one reusable workflow holding every merge check and every other check the repository has: the other Node versions, the package and its installed consumers, the browser and Electron hosts on three operating systems, and the live agent runtimes. They run nightly on `main`, on demand and in every release.
- An audit in the default suite fails where a merge check is missing from the full checks, or where a full check is dropped, made conditional or allowed to fail.
- A release starts only when a maintainer dispatches the release workflow with the tag to create. No workflow starts from a pushed tag.
- The release verifies its tag, version, source, notes and any earlier attempt before the full checks start, so a release that cannot succeed costs no provider call.
- Every job works on the dispatched commit. The full checks pack the tarball once and verify that tarball, and publication sends those bytes, matched by digest.
- After every check passes, one job with the only write and OIDC authority creates the tag, publishes to npm and creates the GitHub release, in that order. The tag comes first, so a refused tag publishes nothing.
- A tag is never moved. Each publication step accepts what an earlier attempt completed for the same commit and bytes and refuses anything else, so re-running the failed jobs finishes a partial release.
- Releases run one at a time, and none is cancelled in progress.

## Consequences

- A platform, Node, package, browser or live-agent regression can reach `main`. The nightly full checks find it within a day, and it cannot reach a release.
- A failed check leaves no tag, npm version or GitHub release.
- A stable release takes the current head of `main`, so a commit landing after the release-preparation commit requires a new preparation.
- Each release spends one live acceptance run's provider tokens.
- A maintainer can run the full checks on any branch without releasing.
- `checks` and `artifact-policy` are the only required checks on `main`, and changing the merge checks no longer changes branch protection.
