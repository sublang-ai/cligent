<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-052: Patched cross-spawn Beneath the OpenCode SDK

## Status

Accepted (2026-12-03); revised (2026-12-05).
Amends [DR-043](043-audited-development-matchers.md).

## Context

- The full development audit of the unchanged `main` began to fail on 2026-12-01, on advisories published after its last passing run:
  - `cross-spawn` 7.0.x, a command injection on Windows when a batch file is spawned [[1]];
  - `minimatch` up to 11.0.7, three advisories [[2]], [[3]], [[4]], which cover the 11.0.3 that [DR-043](043-audited-development-matchers.md) supports.
- Every node these advisories affect is development-only; the repository's production audit stays clean.
- `@opencode-ai/sdk` declares `cross-spawn` as exactly `7.0.6`, at the tested 1.18.33 and at its latest release, so no SDK release admits the patched 7.1.0.
- The development MCP SDK and ESLint declare `cross-spawn` ranges that admit the patched release.
- The locked ESLint and typescript-eslint releases declare matcher ranges below `minimatch` 11; later releases inside the manifest's ranges admit a patched one.
- The SDK calls `cross-spawn` only in its own launchers of the `opencode` executable.
  Cligent's adapter loads the SDK's module, which imports `cross-spawn`, and starts the server itself without those launchers.
- The owner directed on 2026-12-03 to substitute a patched 7.1 release.
- Considered and declined:
  - a recorded exception until the SDK moves: it widens the single deferral of [DR-050](050-deferred-development-audit.md) to a critical advisory that has a published repair;
  - another tested SDK version: no release declares a patched `cross-spawn`;
  - retiring the matcher substitutions by moving the lock to those later lint releases: it retires released items, which is the owner's to approve, and is left to a change of its own.

## Decision

- The repository supports one further out-of-range development substitution: exactly `cross-spawn@7.1.2` beneath `@opencode-ai/sdk`, through matching npm and pnpm parent-scoped overrides.
- The development MCP SDK and ESLint take that release within their declared ranges, without an override.
- The matcher substitutions of [DR-043](043-audited-development-matchers.md) move to exactly `minimatch@11.0.10` beneath the same three consumers, and that record now states this version.
- The `cross-spawn` substitution is verified through the SDK's own launch path: an integration check starts the SDK's server launcher against an `opencode` executable found through `PATH`.
  Continuous integration runs that check on Linux and on Windows, where the executable is a batch file.
  An audit result or a version assertion alone does not establish compatibility.
- The substitution governs the repository's development graph only.
  The optional-peer range, the descriptor's tested SDK version, the runtime dependencies and the Agent SDK pins are unchanged.
- The `cross-spawn` substitution is removed once the tested SDK version declares a patched release, and is not widened to other consumers.
- Both audit gates and the bounded deferral of [DR-050](050-deferred-development-audit.md) are unchanged.

## Consequences

- The full development audit reports no finding on these advisories.
- A root override does not reach a consumer's installation: a consumer who installs the optional SDK receives the `cross-spawn` release the SDK declares, and that advisory stays the SDK's to repair.
- The repository's tests run the SDK over a `cross-spawn` release that the SDK does not declare, and no repository check runs it over the release it declares.
- Off Windows both releases take the same path; the batch-file path the patch rewrote runs only on a Windows host, so the Windows job is what exercises the code the patch rewrote.
- `minimatch@11.0.10` requires Node `20 || >=22`, where 11.0.3 also admitted Node 18; every Node version of the development lint floor of [DR-043](043-audited-development-matchers.md) satisfies it.
- The repository maintains four reviewed substitutions until upstream adopts the patched releases.

## References

[1]: https://github.com/advisories/GHSA-ghv9-86vm-4v8m "cross-spawn: Command injection on Windows when spawning batch files"
[2]: https://github.com/advisories/GHSA-cf2h-pxjq-68xw "minimatch: Quadratic compile time for long wildcard patterns"
[3]: https://github.com/advisories/GHSA-c859-jr93-m5j4 "minimatch: minimatch.escape() output matches more or less than the literal input"
[4]: https://github.com/advisories/GHSA-hqmv-qgp3-jx75 "minimatch: Global pattern cache retains large expansions"
