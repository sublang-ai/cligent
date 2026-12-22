<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# release: Release Workflow

## Intent

This package lets a developer or agent cut a published release of this project whose tag names fully checked code, with a changelog a reader can trust and provenance a consumer can verify.
It owns versioning, changelog form, the dispatched release, the full checks, and the gate every merge into `main` passes, not what any release contains.
It is project-local: the scoped distributable it publishes is `@sublang/cligent`, and the CI jobs it names are this repository's.

## External Behavior

### release-1

The project shall follow Semantic Versioning 2.0.0 [[1]] — stable `MAJOR.MINOR.PATCH` and candidate `MAJOR.MINOR.PATCH-rc.N`, where MAJOR indicates breaking changes, MINOR indicates new features, and PATCH indicates bug fixes.

### release-2

The version in `package.json` shall match the git tag without its `v` prefix.

### release-3

All notable changes shall be documented in `CHANGELOG.md` in the Keep a Changelog format [[2]].

### release-4

When preparing a stable release, the developer or agent shall:

1. review every commit since the last release that precedes the final release-preparation commit (`git log <last-tag>..<audited-head>`), initially recording the current `HEAD` as `<audited-head>`;
2. ensure all notable changes are documented in `[Unreleased]`;
3. add a new version section to `CHANGELOG.md` with the release date;
4. move the `[Unreleased]` items into that section;
5. update the comparison links at the bottom of the file;
6. review the staged final release-preparation changes and create that commit with `<audited-head>` as its sole parent; and
7. dispatch the release only while that final release-preparation commit is the head of `main` [[release-6](#release-6)], repeating these steps where another commit enters `main` or must enter the release first.

### release-5

Changelog entries shall be grouped under these headings, in this order: `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`.

### release-6

Stable releases shall start only when a maintainer dispatches the release workflow from `main` with the tag to create, matching the pattern `vMAJOR.MINOR.PATCH` (e.g., `v1.0.0`), a pushed tag starting no workflow ([DR-058](../decisions/058-full-checks-before-the-release-tag.md)).

### release-7

When the stable release lane runs on GitHub, it shall:

1. verify the requested tag matches the `package.json` version [[release-2](#release-2)] and is unreleased or resumable [[release-29](#release-29)];
2. require that the dispatched commit changes its matching preparation record, has exactly one parent, the audited head recorded there [[release-4](#release-4)], and records the unit and release-smoke checks as passed [[release-14](#release-14)];
3. extract release notes from `CHANGELOG.md`, pass the artifact policy on the dispatched commit [[git-8](git.md#git-8)] and reject prohibited AI attribution [[git-7](git.md#git-7)] in those exact notes;
4. run the full checks on the dispatched commit [[release-28](#release-28)];
5. create the tag [[release-29](#release-29)];
6. publish the scoped package to npm with `--access public` [[release-9](#release-9)], `--provenance` [[release-8](#release-8)], and OIDC trusted publishing without a static npm token [[release-13](#release-13)];
7. create a GitHub release carrying the extracted notes.

### release-8

When an npm package is published, the publish command shall carry the `--provenance` flag, generating a signed attestation that links the package to its source repository and build.

### release-13

When authenticating an npm publication, the release workflow shall use npm OIDC trusted publishing without a static npm token.

### release-9

Scoped packages such as `@sublang/cligent` shall be published with `--access public`, to ensure public availability.

### release-10

Before dispatching a stable release, the developer or agent shall verify:

- [ ] all tests pass;
- [ ] `npm run smoke:release` passes locally — the single local release-smoke entry point, chaining the existing gates in order: `build` [[package-10](package.md#package-10)], `test:package`, `test:distributable`, `test:smoke`;
- [ ] `CHANGELOG.md` is updated with the new version and date;
- [ ] the chosen version is carried by `package.json` `version`, `package-lock.json` top-level `version`, and `package-lock.json` `packages[""].version`;
- [ ] all changes are committed and pushed to `main`.

### release-14

Before creating the final stable release-preparation commit, the developer or agent shall add `docs/releases/<version>-preparation.md` as a durable evidence record with the following contents [DR-020](../decisions/020-audited-release-preparation.md):

| Evidence                                                | Required contents                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| commit-range review                                     | previous tag; audited head as the containing final release-preparation commit's intended sole parent; commit count; subject-class counts derived from the text before each subject's first `(` or `:` and ordered lexicographically by class; ordered-log digest; review command; and attestation that every commit was considered |
| containing preparation review                           | attestation that the staged contents and planned message of the symbolic `containing release-preparation commit` were considered and that this commit is the intended release-tag target [[release-4](#release-4)]                                                                                                                 |
| release identity and Semantic Versioning classification | previous version, chosen version, release date, change level, and rationale tied to the reviewed changes [[release-1](#release-1)]                                                                                                                                                                                                 |
| notable-change reconciliation                           | each notable change group, its changelog heading, and the commits that establish it, with every audited commit and the containing preparation changes either tied to a group or explicitly classified as non-notable with rationale [[release-3](#release-3)], [[release-5](#release-5)]                                           |
| pre-tag checklist                                       | the result of every [[release-10](#release-10)] line, with work intentionally deferred until after the preparation commit still marked pending                                                                                                                                                                                     |

### release-26

When a pull request opens, reopens, receives a new head, is edited or closes, the artifact policy shall check current PR titles, descriptions and introduced commits from the trusted default branch without rerunning CI:

- Reject AI credit and agent-session material in PR text [[git-7](git.md#git-7)], except that a description may carry AI attribution footers ([DR-039](../decisions/039-merge-on-green.md)), and check each introduced commit's permitted attribution [[git-4](git.md#git-4)] [[git-7](git.md#git-7)].
- Refresh the shared status for affected heads of `main` pull requests, including heads left by moves, closures or retargets, and use a PR-specific status for other bases.
- Retain the repository’s native signed-commit rule for branch pushes.

### release-25

When a GitHub release is published or edited, or a maintainer requests an audit on the default branch, the artifact policy shall check the current published title and notes for prohibited AI attribution [[release-7](#release-7)] and report any failure on its workflow run.

### release-16

When a pull request into `main` is ready, the maintainer shall ask GitHub to merge it on green, and the repository shall merge it with a merge commit once the merge checks [[release-19](#release-19)] and the trusted `artifact-policy` [[release-26](#release-26)] status have passed on the pull request's head, requiring no job to re-run for a later move of `main` ([DR-039](../decisions/039-merge-on-green.md)):

- `main` is a protected branch whose required status checks are `checks` [[release-19](#release-19)] and `artifact-policy`, with the branch not required to be up to date;
- a conflicting pull request merges only once its branch merges `main` and its checks pass again on that head.

### release-17

While a pull request targets a branch, the maintainer shall keep that branch ([DR-039](../decisions/039-merge-on-green.md)).

### release-18

When a push reaches a pull request's branch, the CI workflow shall cancel the run of the head that push supersedes and run the new head once, cancelling no run of a push to `main` ([DR-039](../decisions/039-merge-on-green.md)).

### release-19

The repository shall run the checks each event selects ([DR-058](../decisions/058-full-checks-before-the-release-tag.md)):

| Event | Checks |
| --- | --- |
| pull request into `main`, push to `main` | the merge checks: one job, `checks`, on Linux and one Node version, running the license-header audit, the pre-push check [[release-20](#release-20)], the build, the lint and the default test suite |
| nightly schedule on `main`, maintainer's dispatch on any branch, release | the full checks [[release-28](#release-28)] |

### release-20

When the developer or agent is about to push, they shall run `npm run prepush`, which refuses a tree holding a conflict marker and then runs the spec lint and the type check, pushing only once it passes ([DR-039](../decisions/039-merge-on-green.md)).

### release-21

A test suite shall be deterministic by construction ([DR-039](../decisions/039-merge-on-green.md)):

- an order it reads from Git or from a directory listing is sorted on both sides of the comparison, or read from the source whose order its subject promises;
- a step is bounded by the event the behavior names, never by wall-clock time;
- a tool's calls are asserted by where they went, never by their exact count;
- a scripted fault outlasts every call that may consume it before the call under test.

### release-23

When a same-repository branch candidate is published for pre-merge delivery acceptance, the publisher shall use a distinct candidate lane under [DR-055](../decisions/055-separately-installed-agent-sdks.md):

- a unique SemVer `MAJOR.MINOR.PATCH-rc.N` package version, a matching immutable candidate source/tag identity, the full checks passed on that exact head of its open pull request into `main` [[release-28](#release-28)] before its tag is created [[release-29](#release-29)], and no requirement that the candidate already be merged into `main`;
- an explicit non-`latest` npm dist-tag, provenance, public scoped-package access and the existing trusted OIDC publication authority, with no stable-tag publication or stable GitHub release as a side effect;
- the stable lane's version, notes, artifact-policy and publication steps retained [[release-7](#release-7)], with the stable-only `main` and final stable preparation-record requirements confined to stable publication;
- coordinated dependencies name the exact intended Cligent/Playbook candidates where needed, separately from stable caret-range policy, and registry acceptance installs the consumer as published with only the SDKs its dependency graph supplies, without checkout paths, workspace links or extra harness-installed SDKs;
- a durable record of source head, PR, version, dependency candidate set, tarball integrity and actual registry installation results; source or packaged-code changes require a new candidate and affected verification;
- formal stable publication remains a later, separately gated operation, and acceptance does not require moving `latest` before merge.

### release-28

The full checks shall be one workflow holding every merge check and every other check of the repository, none of which a run may skip or excuse ([DR-058](../decisions/058-full-checks-before-the-release-tag.md)):

| Job | Checks |
| --- | --- |
| `ci`, on Linux for Node 20, 22, 24 and 25 | every merge check, the spec lint on Node 22 alone, which it requires; the default model catalogs, package output [[package-20](package.md#package-20)] and CLI smoke; the default suite's pnpm repair cases on Node 22 |
| `distributable`, on Linux | the packed launcher without provider credentials, and the packed tarball in its installed consumers with the dependency audits [[package-38](package.md#package-38)] |
| `browser`, on Linux, macOS and Windows | live approvals, native browser, media and question loops, the direct Codex transport and the Electron host; on Windows also the npm repair and OpenCode launcher cases |
| `acceptance`, on Linux after every other job | the agent conformance targets [[package-22](package.md#package-22)] and the suites against the live agent runtimes |

### release-29

When the full checks have passed on the dispatched commit, the release workflow shall publish exactly what they checked ([DR-058](../decisions/058-full-checks-before-the-release-tag.md)):

- a failed, cancelled or skipped check leaves no tag, npm version or GitHub release;
- the tag is created at the dispatched commit before npm publication and never moved, one already naming another commit refusing the release;
- npm receives the tarball the `distributable` job verified, matched by SHA-256, never a rebuild;
- a tag at the dispatched commit, and an npm version holding the same tarball, are accepted as an earlier attempt's work, while a version with other contents, a version without its tag, or a release already on GitHub is refused.

### release-30

The release workflow shall grant write and OIDC authority to its publishing job alone ([DR-058](../decisions/058-full-checks-before-the-release-tag.md)).

### release-31

The release workflow shall run one release at a time and cancel none in progress ([DR-058](../decisions/058-full-checks-before-the-release-tag.md)).

## Verification

### release-11

When the release workflow is audited and its own steps run against scratch repositories and stubbed registries, the audit shall assert what starts the workflow and the gates it runs before publishing:

- only a dispatch naming the tag starts the workflow, and no workflow of the repository starts from a pushed tag [[release-6](#release-6)];
- a stable tag is admitted only from `main` [[release-6](#release-6)], and an rc tag only at the head of an open same-repository pull request into `main` [[release-23](#release-23)];
- the run compares the tag against the `package.json` version and stops before its full checks where the two disagree [[release-7](#release-7)], leaving only a matching pair publishable [[release-2](#release-2)];
- the full checks start only after those gates and the extraction of the matching `CHANGELOG.md` section, which passes the artifact policy with the dispatched commit [[release-7](#release-7)];
- the publishing job needs every earlier job, no release step is conditional, and no job or step runs or passes after a failed, cancelled or skipped check [[release-29](#release-29)];
- npm receives the dist-tag of the lane the source gate chose [[release-23](#release-23)];
- every job checks out the dispatched commit, and the publishing job builds nothing and refuses a tarball whose digest is not the one the full checks reported [[release-29](#release-29)];
- the tag, npm and GitHub steps run in that order, each repeats without effect for the same commit and bytes, and a tag at another commit or a version with other contents stops them unchanged [[release-29](#release-29)];
- a version without its tag and a release already on GitHub are refused before the full checks [[release-29](#release-29)];
- releases are serialized without cancellation [[release-31](#release-31)], and only the publishing job holds write and OIDC authority [[release-30](#release-30)];
- the publish step carries `--provenance` [[release-8](#release-8)];
- the job grants `id-token: write`, and no static npm token appears in the workflow [[release-13](#release-13)];
- the publish step carries `--access public` [[release-9](#release-9)];
- the GitHub release is created from the extracted notes after publication [[release-7](#release-7)].

### release-12

When `npm run smoke:release` runs, the verification shall assert that this one entry point runs `build`, `test:package`, `test:distributable`, and `test:smoke`, in that order [[release-10](#release-10)].

### release-15

When a release-preparation record is audited, the system check shall assert the following evidence against the real repository [[release-14](#release-14)]:

- the recorded previous tag, audited head, commit count, subject-class counts, ordered-log digest, and review command agree with the real Git range, and the record carries the complete-review attestation [[release-14](#release-14)], [[release-4](#release-4)];
- the record carries the complete containing-preparation review attestation; reconciliation commit citations belong to the audited range, while each aggregate `all <count> <class> commits in the audited digest` citation names a recorded subject class and agrees with its count; the reconciliation represents the containing preparation changes; and the repository state satisfies one case [[release-14](#release-14)], [[release-4](#release-4)]:
  - with a matching tag reachable from current `HEAD`, that tag changes the evidence record and has exactly one parent, the audited head [[release-7](#release-7)], while later descendants are permitted;
  - with no matching tag, the audited head is an ancestor of current `HEAD`, and any pending working-tree change to the evidence record additionally requires the audited head to equal current `HEAD`; or
  - every other state fails the audit;
- the release workflow, which runs this audit before the tag exists, admits a stable commit only where it changes the evidence record, has exactly one parent, the audited head, and records the unit and release-smoke checks as passed [[release-7](#release-7)];
- the `checks` job in `.github/workflows/ci.yml` [[release-19](#release-19)] and the `ci` job in `.github/workflows/full-checks.yml` [[release-28](#release-28)], each of which executes the default unit suite containing this audit, are the complete set of jobs invoking `npm test` and check out full Git history and tags before that suite runs, so the previous tag and audited head are available, while an otherwise valid checkout lacking the recorded history fails the audit [[release-4](#release-4)];
- the recorded previous tag and previous version agree, the recorded change level produces the chosen version, and the recorded release date identifies its changelog section [[release-1](#release-1)], [[release-4](#release-4)];
- `CHANGELOG.md` has the chosen version and date, ordered headings, reconciled notable entries, and correct comparison links; `[Unreleased]` is empty in the pending final-preparation changes, committed final-preparation tree, and matching release-tag tree, while ordered later-release entries in a working tree based on the committed preparation or tag, or in a later descendant, do not invalidate the prepared record [[release-3](#release-3)], [[release-4](#release-4)], [[release-5](#release-5)];
- `package.json` `version`, `package-lock.json` top-level `version`, and `package-lock.json` `packages[""].version` carry the chosen version, and the untagged record distinguishes completed checks from those deferred until its commit exists, and the tagged record marks both unit and local release-smoke checks passed [[release-10](#release-10)].

### release-22

When the repository audit reads the CI and full-checks workflows and the pre-push script, it shall assert:

- the workflow's concurrency groups a pull request's runs by its number and cancels the run in progress for a pull request, and not for a push to `main` [[release-18](#release-18)];
- a pull request into `main` and a push to `main` run the merge checks in one job, `checks`, the one CI job the merge rule requires, and a nightly schedule, a dispatch and a release start the full checks [[release-16](#release-16)], [[release-19](#release-19)];
- the full checks hold every merge check and every listed check on its runners and Node versions, the audit failing where a check is added to the merge set alone, or is dropped, made conditional or allowed to fail in the full set [[release-28](#release-28)];
- `npm run prepush` refuses a tree holding a conflict marker, naming the file that holds it [[release-20](#release-20)].

### release-24

When candidate publication and exact-version clean-prefix installation are exercised through the actual configured publisher, the system suite shall verify the candidate lane:

- publication has the expected source/PR identity, candidate version and tag, and trusted publication authority [[release-23](#release-23)];
- the consumer acquires the intended transitive candidates from the registry and resolves only Agent SDKs supplied by its published dependency graph, without checkout paths, workspace links, or SDKs installed by the harness [[release-23](#release-23)];
- stable-lane restrictions remain in force and `latest` remains unchanged [[release-23](#release-23)]; and
- failed and skipped publication evidence remains recorded without implying that an unperformed install succeeded [[release-23](#release-23)].

### release-27

When the repository-system audit reads the artifact workflow, it shall verify that PR metadata events run on the trusted default branch independently of ordinary CI [[release-26](#release-26)], a description may carry an AI attribution footer that its title may not [[release-26](#release-26)], and release publication, edits and maintainer dispatch use the release audit [[release-25](#release-25)].

## References

[1]: https://semver.org/spec/v2.0.0.html "Semantic Versioning 2.0.0"
[2]: https://keepachangelog.com/en/1.1.0/ "Keep a Changelog 1.1.0"
