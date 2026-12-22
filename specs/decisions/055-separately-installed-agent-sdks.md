<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-055: Separately Installed Agent SDKs

## Status

Accepted (2026-12-09); revised (2026-12-10).
Amends [DR-012](012-runtime-derived-tmux-play-defaults.md), [DR-013](013-cligent-owned-runtime-compatibility.md).

## Context

Shipping Claude and Codex inside Cligent made every installation acquire both and put the choice of SDK version in the adapter library's dependency tree.
An SDK installed for one global application did not reliably serve another application's nested copy of Cligent.
Users need to update one provider independently, while applications promising ready-to-use defaults need to supply them in the installation that runs their copy of Cligent.

## Decision

Users and host applications own SDK installation and updates.
Cligent owns adapter semantics, compatibility floors, conformance targets and readiness.
Users can take a compatible vendor SDK update independently of a Cligent release.
Cligent changes when an adapter or its compatibility contract needs to follow an upstream change.

| SDK | Published optional peer at adoption | Exact development, CI and repair target at adoption |
| --- | --- | --- |
| `@anthropic-ai/claude-agent-sdk` | `>=0.3.321` | `0.3.325` |
| `@openai/codex-sdk` | `>=0.159.1` | `0.159.1` |
| `@opencode-ai/sdk` | `>=1.18.29` | `1.18.33` |

Declare all three as optional peers [[1]] so a production install of Cligent alone acquires none [[package-4](../packages/package.md#package-4)].
The shipped descriptors publish the current floors, tested versions and exact repair specifiers [[package-16](../packages/package.md#package-16)].
Review floors under [DR-027](027-latest-models-oldest-serving-runtime.md) when the models or SDK surfaces the adapter requires change.
Development and CI install the exact SDK pins, and jobs exercising managed OpenCode install the matching `opencode-ai` CLI (initially `1.18.33`) [[package-12](../packages/package.md#package-12)], [[package-23](../packages/package.md#package-23)].
In external-server mode, the OpenCode client needs only the SDK.

An adapter loads its peer lazily from the physical installation of Cligent that executes the call [[package-32](../packages/package.md#package-32)].
The Claude SDK is its own version authority and Codex reads the `@openai/codex` version selected by its SDK.
Readiness and direct calls agree on whether the adapter can run [[engine-25](../packages/engine.md#engine-25)], [[engine-26](../packages/engine.md#engine-26)].
An earlier miss permits retry, while readiness and direct calls keep an imported SDK's observed authority until restart [[engine-139](../packages/engine.md#engine-139)].
If the loaded SDK or its selected runtime has been replaced, the caller must restart before using the replacement.
An absent SDK is `missing` and a readable version below the floor is `unsupported`.
A usable runtime is `satisfied` from the floor through the tested version, `untested` above it, or `unknown` if its version is unreadable.
[DR-025](025-native-executable-availability.md) distinguishes an absent SDK, a missing native component and an unsupported host.

This amends [DR-012](012-runtime-derived-tmux-play-defaults.md) by moving the launcher's repair choice into the shared readiness contract, so adapters, launchers and downstream hosts report the same action [[engine-140](../packages/engine.md#engine-140)].
Derive the destination from the running adapter's physical installation and defining manifest, independently of the working directory.
An npm project command sets both `--global=false` and `--location=project`, while a global command names `-g` and the actual prefix.
A bare project install at a global prefix's `lib` directory can prune Cligent itself.
For example, missing Codex in a global npm installation at `/opt/agents` calls for `npm install -g --prefix /opt/agents --include=optional @openai/codex-sdk@0.159.1`.
An isolated pnpm global install needs the SDK in the same installation group as its entry package, preserving the other members with the grouping syntax of the installed pnpm version [[5]], [[12]].

This amends [DR-013](013-cligent-owned-runtime-compatibility.md) by making the tested version the ceiling for the `satisfied` verdict.
A higher usable version is `untested` and can run.
The tested specifier governs acquiring an undeclared SDK.
Repairing an SDK the project already declares preserves its range and dependency class, including exact development pins.
A missing file inside an installed native package may survive a same-version npm install, so a project restores native files from a compatible lock with a clean install.
A Node mismatch requires changing Node.
A nearer host-owned SDK copy requires repairing the host.
Cligent never installs an SDK on the caller's behalf.
Provider access and native platform support are separate prerequisites.

Packed production acceptance starts without SDKs and proves each default adapter works after its own printed repair, including in isolated global and nested installations [[package-105](../packages/package.md#package-105)], [[tmux-play-201](../packages/tmux-play.md#tmux-play-201)].
Keep local functional candidates separate from branch prereleases installed from the registry, which may be published before merge or stable release while preserving all stable publication gates [[release-23](../packages/release.md#release-23)].
SLC owns compiler and library acceptance on macOS, Linux and native Windows under its DR-068 [[3]].
Cligent exercises its direct SDK transport on POSIX and native Windows [[codex-81](../packages/adapters/codex.md#codex-81)] and keeps its platform matrix in the full checks [[release-28](../packages/release.md#release-28)].

## Consequences

This is a breaking change for consumers that obtained their default SDKs transitively.
The retired decision number 049 remains reserved.
The changelog must identify the change and tell users to install the SDKs they use.
A host promising a default adapter should declare its SDK directly in production at `*` and use Cligent's verdict to check compatibility.
The consuming project's root lockfile fixes versions for a locked install.
A published host's own `package-lock.json` does not constrain a fresh registry install, including `npm install -g`.
Such an install can select a compatible SDK above the tested version, which reads `untested` [[6]].
A host that requires a specific SDK release across fresh registry installs can publish an exact direct SDK dependency.
Each independently installable host must verify resolution through its own Cligent.

- **Playbook** — Adopt this Cligent contract and declare both default SDKs in `@sublang/playbook`. Migrate its launchers, shipped playbook and preflight fixtures from `classifyRuntime`, hand-built global installs and the included-runtime repair script to `getAgentRuntimeReadiness` and the returned `repair.guidance`. Revise DR-110 [[2]], DR-027 §§1 and 3 [[7]], the launcher preflight and its tests (playbook-cli-40 and 41) [[13]], and the SDK delivery and smoke requirements (release-12, 13, 27, 28 and 29) [[8]]. Update docs and packed global, nested and ephemeral install checks.
- **SLC** — Adopt this Cligent contract and declare both default SDKs in `@sublang/slc` while retaining its required Playbook peer. Use structured readiness for environment failures and remove diagnostics that depend on the phrase “included SDK.” Revise DR-068 [[3]], DR-020's agent runtimes [[9]], DR-063's default SDK delivery [[10]], release-27 and 28 [[11]], and delivery-acceptance-7 [[14]]. Prove a standalone compiler install reaches both SDKs without the acceptance harness adding them.
- **Spex IDE** [[4]] — The desktop and server shells already declare all three SDKs at `*`. Adopt compatible Cligent, Playbook and SLC versions, refresh the lockfile and shipped Playbook assets, and verify server readiness and the packaged desktop's unpacked native executables through core's Cligent. Use the probed verdict and its guidance in core’s readiness diagnostics and tests. Existing version-only `RuntimeReadiness` values remain valid. Keep SDK delivery in the shells.

## References

[1]: https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#peerdependenciesmeta "npm optional peer dependencies"
[2]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/specs/decisions/110-managed-artifact-environments.md "Playbook DR-110, Managed Artifact Environments and Included Agent SDKs"
[3]: https://github.com/sublang-ai/slc/blob/5252cc9ef15d1a33e7aeb536ed4bc1b375fa0ea1/specs/decisions/068-standalone-compilation-environment.md "SLC DR-068, Standalone Compilation Environment"
[4]: https://github.com/sublang-ai/spex-ide/blob/a6994d7b83289af0bf2908c37810b7d4da57c41c/specs/decisions/024-app-supplied-agent-runtimes.md "Spex IDE DR-024, App-Supplied Agent Runtimes"
[5]: https://pnpm.io/global-packages#isolated-installations "pnpm isolated global installations and groups"
[6]: https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/#description "npm root project lockfile"
[7]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/specs/decisions/027-runtime-compatibility-from-cligent.md "Playbook DR-027, Runtime Compatibility from Cligent"
[8]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/specs/packages/release.md#release-12 "Playbook SDK delivery requirement"
[9]: https://github.com/sublang-ai/slc/blob/5252cc9ef15d1a33e7aeb536ed4bc1b375fa0ea1/specs/decisions/020-playbook-4-0-adoption.md "SLC DR-020, Playbook 4.0 Adoption"
[10]: https://github.com/sublang-ai/slc/blob/5252cc9ef15d1a33e7aeb536ed4bc1b375fa0ea1/specs/decisions/063-adapter-model-defaults-and-subagent-selection.md "SLC DR-063, Adapter Model Defaults and Subagent Selection"
[11]: https://github.com/sublang-ai/slc/blob/5252cc9ef15d1a33e7aeb536ed4bc1b375fa0ea1/specs/packages/release.md#release-27 "SLC SDK delivery and standalone install acceptance"
[12]: https://pnpm.io/blog/releases/11.1 "pnpm 11.1 global package grouping change"
[13]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/specs/packages/playbook-cli.md#playbook-cli-40 "Playbook launcher readiness and verification"
[14]: https://github.com/sublang-ai/slc/blob/5252cc9ef15d1a33e7aeb536ed4bc1b375fa0ea1/specs/packages/delivery-acceptance.md#delivery-acceptance-7 "SLC standalone registry acceptance"
