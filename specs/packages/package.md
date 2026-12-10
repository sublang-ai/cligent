<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# package: Package Configuration

## Intent

This package fixes how the distributable is configured, packaged, and depended upon, per [DR-001](../decisions/001-unified-cli-agent-interface-architecture.md) and [DR-002](../decisions/002-unified-event-stream-and-adapter-interface.md): its module system, dependency placement, TypeScript settings, exports, and the runtime descriptor a consumer reads.
It owns the manifest's shape and constraints, not the behavior of any adapter it ships.
It is project-local: the distributable it configures is `@sublang/cligent`.

## External Behavior

### Module System

### package-1

The package shall set `"type": "module"` for native ESM.

### package-2

The package shall require Node >= 18.3.0 via
`"engines": { "node": ">=18.3.0" }`, the first Node 18 release providing the
`node:util.parseArgs` runtime surface used by the bundled CLI [[1]].

### Dependencies

### package-3

The package manifest shall place dependencies according to their role:

- runtime `dependencies` contain single-purpose, zero-transitive-dependency packages required by the bundled CLI or a built-in transport implementation, with only the following explicit exception;
- the exact Playwright MCP runtime may be a runtime dependency for the opt-in managed browser per [DR-032](../decisions/032-browser-tools-and-media-output.md); and
- build-time and test-time packages are `devDependencies`.

### package-4

The package shall declare `@anthropic-ai/claude-agent-sdk`, `@openai/codex-sdk`, and `@opencode-ai/sdk` in `peerDependencies` with `peerDependenciesMeta` marking each peer optional per [DR-055](../decisions/055-separately-installed-agent-sdks.md).

### package-9

Each agent SDK peer range under [[package-4](#package-4)] shall be `>=` followed by the lowest supported SDK version from [[package-16](#package-16)], independent of the exact development pin [[package-25](#package-25)].

### package-17

When an agent-runtime supported floor in the descriptor under [[package-16](#package-16)] is selected or reviewed, maintainers shall apply this compatibility-floor policy per [DR-027](../decisions/027-latest-models-oldest-serving-runtime.md):

- select the oldest published version that serves the latest models the runtime's provider offers and supplies every runtime surface the adapter drives;
- treat a model as served where the runtime's own bundled model catalog carries it, and where the runtime takes its models and their capabilities from the provider or its configuration without a version gate, let the surface requirement alone set the floor;
- record beside the descriptor target the concrete capability and adjacent published-version evidence establishing that floor;
- a newly offered provider model, or dependence on a newer runtime surface, raises the floor to the first version serving that model or carrying that surface;
- a version that can no longer serve the adapter's users, including a vendor runtime the SDK bundles and selects, permits the floor to rise past that version; and
- every rise ships only in a release that is MINOR or greater per [[release-1](release.md#release-1)], because the new floor refuses a version that previously loaded.

### package-10

When the repository `build` script runs, it shall remove `dist/` before TypeScript emits.

### package-18

When package creation runs, it shall invoke the clean repository build in [[package-10](#package-10)].

### package-19

When the repository-local `tmux-play-dev` launcher's outer invocation runs, it shall invoke the clean repository build in [[package-10](#package-10)] before starting the CLI.

### package-20

A package tarball shall contain only artifacts produced from the current source tree, never orphaned output from deleted or renamed source files.

### package-11

The emitted declaration files shall support TypeScript >= 5.4 because the public generic effort API uses the `NoInfer` utility type introduced in that release [[2]].

### package-21

User-facing package documentation shall state the TypeScript 5.4 declaration-consumer floor in [[package-11](#package-11)].

### package-12

The repository shall pin every conformance target at an exact version in the dependency location matching its role:

- each agent SDK in [[package-4](#package-4)] is an exact `devDependencies` entry without a range operator for local and CI conformance;
- the OpenCode CLI installed by CI uses an exact install version.

### package-22

When repository conformance prepares an acceptance run, it shall check that the installed OpenCode CLI reports its exact target version.

### package-34

Repository verification shall compile every SDK surface consumed by an adapter against the installed declarations.

### package-23

The OpenCode SDK and CLI shall have matching exact conformance target versions.

### package-25

For every runtime record in [[package-16](#package-16)], the exact conformance target and supported floor shall remain independently declared compatibility values, with the target naming the tested version and the floor naming the lowest supported version, neither derived from the other automatically.

### package-26

Repository verification shall obtain each agent runtime's expected exact tested version and supported floor from the runtime descriptor in [[package-16](#package-16)] rather than declaring either expected value independently.

### package-27

Where the runtime descriptor and repository manifest declare the same agent runtime, when repository verification compares them, it shall enforce descriptor-to-manifest alignment:

- the descriptor's SDK supported floor equals the corresponding optional peer's lower bound [[package-9](#package-9)], without substituting a selected vendor executable's version for its SDK's version;
- the descriptor's tested version equals the exact `devDependencies` pin; and
- any divergence fails verification.

### package-13

Where release or merge readiness is evaluated, its dependency audit shall admit no known vulnerability in the production graph or complete development graph except the explicitly deferred development finding under [[package-38](#package-38)].

### package-28

When a known vulnerability is remediated, the remediation shall retain the Node runtime floor in [[package-2](#package-2)] and use neither an unrecorded audit exemption nor an unsupported dependency override, with repository-supported development substitutions bounded by [[package-35](#package-35)].

### package-35

Where the locked release of a development dependency does not admit a patched release of its own dependency, the repository shall support only the following out-of-range development dependency substitutions ([DR-043](../decisions/043-audited-development-matchers.md), [DR-052](../decisions/052-patched-cross-spawn-beneath-the-opencode-sdk.md)):

- `eslint`, `@eslint/config-array` and `@typescript-eslint/typescript-estree` may select exactly `minimatch@11.0.10` through matching npm and pnpm parent-scoped overrides;
- `@opencode-ai/sdk` may select exactly `cross-spawn@7.1.2` through matching npm and pnpm parent-scoped overrides;
- every affected consumer uses retained public APIs of the substituted package, verified through [[package-36](#package-36)] and [[package-40](#package-40)];
- runtime dependencies and Agent SDK pins remain unchanged, and both dependency audits retain the bounded readiness policy under [[package-13](#package-13)];
- removal follows an upstream compatible dependency range, rather than widening this exception to other consumers.

### package-37

When repository development linting runs, its Node version shall satisfy the development ESLint package's declared engines independently of the unchanged distributable runtime floor in [[package-2](#package-2)].

### package-16

The distributable shall publish a runtime descriptor containing one complete target record for every runtime each built-in adapter requires:

- the record identifies one compatibility and readiness authority: an npm package reached by normal resolution from `@sublang/cligent`'s physical installed location, including a reachable host ancestor [[package-32](#package-32)], an executable found through the native `PATH` lookup [[engine-139](engine.md#engine-139)], or a vendor package selected through a resolved SDK's own resolution path;
- the record declares that authority's exact tested version and supported version range;
- the record's installation repair consists of a package specifier pinned to that exact tested version and zero or more exact follow-up steps;
- where the descriptor names an SDK-selected vendor package as the authority, its readiness version lookup requires the SDK manifest to declare that dependency and the exact version reached through the SDK's physical resolution path to match the declaration [[engine-25](engine.md#engine-25)]; and
- where a version-tied SDK remains the authority and its own metadata describes the executable it selects, repository conformance reports only what that metadata exposes, requires two exposed versions to agree before reporting consistency as `'verified'`, and reports an absent identity, version, or cross-source consistency check as `'unreported'` rather than inferring one from another package, `PATH`, or an independent literal.

### package-29

The runtime descriptor in [[package-16](#package-16)] shall be reachable through the package exports map at the documented `@sublang/cligent/runtime-targets` module.

### package-30

User-facing package documentation shall identify the runtime-descriptor module in [[package-29](#package-29)] and explain its supported and tested version fields.

### TypeScript

### package-5

The TypeScript configuration shall enable `strict: true`, `declaration: true`, `declarationMap: true`, target `ES2022`, module `Node16`, module resolution `Node16`, and output to `dist/`.

### Exports

### package-6

The package shall expose a root entry point via the `"exports"` map with `import` and `types` conditions.

### package-7

The package's `"exports"` map shall expose exactly three built-in adapter subpaths: `./adapters/claude-code`, `./adapters/codex`, and `./adapters/opencode`.

### package-14

The package manifest shall expose the documented `./tmux-play` and `./captains/fanout` subpaths and the `tmux-play` executable.

### package-31

Where the packed tarball is installed in an isolated consumer, including one without any Agent SDK, its public surfaces shall remain usable:

- the root and every documented subpath load;
- public declarations compile at the TypeScript consumer floor [[package-11](#package-11)]; and
- the `tmux-play` executable's `--help` command exits successfully.

### package-15

The distributable shall leave acquisition of all Agent SDKs in [[package-4](#package-4)] to users or hosts, with no SDK in `dependencies`, `optionalDependencies`, or package bundles and no lifecycle script or packaged SDK installer that acquires one.

### package-32

When an adapter needs its SDK, the distributable shall resolve the separately supplied SDK [[package-15](#package-15)] lazily by normal package resolution from Cligent's physical installed location:

- an SDK installed in a reachable dependency tree is visible to its adapter, including from an ancestor install root belonging to a host or the same global prefix and after a missing SDK's shared scoped repair command [[engine-26](engine.md#engine-26)] installs it in the consuming project or global prefix;
- the user's working directory, a sibling application's private dependencies, and unrelated global installations supply no alternate search roots;
- resolution works at Cligent's Node floor [[package-2](#package-2)] without an ESM loader resolver, exposing the installed runtime version and the shared compatibility diagnostic even if the installed SDK's `engines.node` range excludes that Node version [[engine-25](engine.md#engine-25)], [[engine-26](engine.md#engine-26)]; and
- where a compatible Claude or Codex SDK is resolved with its required native components on a supported Node version and host, the adapter can load the SDK [[claude-code-13](adapters/claude-code.md#claude-code-13)], [[codex-8](adapters/codex.md#codex-8)] and use its selected executable [[engine-88](engine.md#engine-88)] for local operations that require no provider credentials or separate global executable.

### package-33

User-facing package documentation shall explain how users and hosts supply their selected optional Agent SDKs [[package-4](#package-4)], [[package-15](#package-15)]:

- show users how to install only the SDKs they need in a tree reachable from Cligent [[package-32](#package-32)] and hosts how to publish selected SDKs alongside Cligent as ordinary dependencies with `*` SDK ranges that leave the compatibility floor to Cligent [[package-9](#package-9)], with the consuming root lockfile pinning a locked install and fresh registry installs free to resolve a newer satisfying version;
- explain the distinction between the supported SDK floor and exact tested version [[package-25](#package-25)] and the descriptor's exact repair specifier [[package-16](#package-16)]; and
- distinguish installing an SDK from SDK-specific Node and native host support [[package-32](#package-32)] and native component presence [[engine-88](engine.md#engine-88)], required provider authentication and access, and external CLI prerequisites such as the CLI needed in managed OpenCode mode [[opencode-3](adapters/opencode.md#opencode-3)].

### package-41

Where an installed consumer independently replaces its supplied SDK, when a fresh process checks adapter readiness, the unchanged distributable shall resolve the replacement [[package-32](#package-32)] and report its compatibility [[engine-26](engine.md#engine-26)] against the unchanged shipped descriptor [[package-16](#package-16)].

### package-38

When distributable dependency validation runs, the verifier shall retain raw audit status and findings and apply the version-bounded deferral in [DR-050](../decisions/050-deferred-development-audit.md):

- production and installed-production audits admit no known vulnerability;
- only Cligent 0.40.0 and its rc prereleases may defer GHSA-fc5q-39xc-vjpf through locked picomatch 4.0.4 in the full development graph, with every affected lock node development-only and every advisory path resolved solely to that finding;
- testing, candidate publication, stable publication and merge readiness use this same bounded decision, without separate candidate validation or alteration of the whole-CI source gate;
- other versions, including the next patch or minor prerelease, reject this finding automatically until remediated;
- missing or malformed reports, audit errors, other advisories, runtime-exposed nodes and different matcher versions fail validation;
- evidence records package identity, lockfile digest, raw finding and deferred-risk decision without claiming remediation or a clean full audit.

## Internal Behavior

### TypeScript Contract Tests

### package-8

The project shall include type-level tests verifying discriminated-union narrowing and interface assignability for [DR-002](../decisions/002-unified-event-stream-and-adapter-interface.md) types.

## Verification

### package-39

When distributable validation is exercised with actual audit reports and installed consumers, the integration suite shall assert only the known development finding is deferred for the current stable and rc release family, production audits and other advisories remain strict, the next version automatically rejects the finding, and unusable reports or nondevelopment nodes fail closed [[package-38](#package-38)].

### package-36

When the development-tool compatibility integration checks run, verification shall exercise actual ESLint and TypeScript parser entry points to assert configured TypeScript, nested, hidden and CLI file selection, ignored build output, include/exclude/negation behavior, active unused-variable and Node compatibility rules, and project-service admission of matching out-of-project files with rejection of nonmatching files [[package-35](#package-35)].

### package-40

When the OpenCode SDK launcher compatibility integration check runs, on Linux and on Windows in continuous integration, verification shall start the OpenCode SDK's own server launcher against an `opencode` executable found through `PATH`, a batch file on Windows, and assert that the executable receives the launcher's arguments and configuration environment, that the launcher returns the URL the executable announces, and that closing the server ends the process [[package-35](#package-35)].

### package-101

Where stale and current files exist under `dist/` and the package documentation is available, when the repository package-output verification runs the direct build, repository-local development launcher, and package-creation paths, the verification shall assert the package-output contract:

- the direct build removes stale output before emitting current output [[package-10](#package-10)];
- package creation invokes that clean build [[package-18](#package-18)] and its tarball contains only current output [[package-20](#package-20)];
- the development launcher invokes that clean build before starting the CLI [[package-19](#package-19)];
- the manifest declares the Node floor [[package-2](#package-2)]; and
- the documentation states the declaration-consumer floor [[package-21](#package-21)], identifies the runtime descriptor and its version fields [[package-30](#package-30)], and explains user and host SDK installation, version selection, and the remaining runtime prerequisites [[package-33](#package-33)].

### package-102

Where the Cligent-only packed production consumers in [[package-105](#package-105)] use Node 18.3.0 and TypeScript 5.4, when runtime consumers import every documented surface and run the installed launcher's help and a type consumer exercises adapter-scoped effort, fast-mode, per-call attachment, browser/MCP, and media-event declarations, the verification shall assert the installed-package contract:

- the root entry point loads [[package-6](#package-6)];
- the packed manifest exposes exactly the built-in adapter subpaths and each loads [[package-7](#package-7)];
- the tmux-play and captain subpaths and executable declared in [[package-14](#package-14)] load or report help successfully [[package-31](#package-31)];
- the runtime descriptor loads through its documented export [[package-29](#package-29)], completing the documented-subpath assertion in [[package-31](#package-31)];
- the Node 18.3.0 runtime is admitted [[package-2](#package-2)]; and
- strict compilation passes against the emitted declarations without Agent SDKs [[package-31](#package-31)] on TypeScript 5.4 [[package-11](#package-11)].

### package-103

Where the production and development dependency graphs are resolved, when both dependency audits run and the tarball is inspected, the verification shall assert the dependency contract:

- both audits satisfy the version-bounded readiness policy [[package-13](#package-13)], retaining any explicitly deferred full-development finding [[package-38](#package-38)];
- runtime and development dependency placement follows the manifest role requirements [[package-3](#package-3)];
- all three Agent SDKs are optional peers [[package-4](#package-4)], each with an open `>=` range starting at its descriptor's SDK floor [[package-9](#package-9)];
- the tarball neither installs nor bundles any Agent SDK and contains no SDK acquisition lifecycle or packaged installer [[package-15](#package-15)]; and
- the Node floor and audit configuration satisfy the remediation safeguards [[package-28](#package-28)].

### package-104

Where repository conformance runs with the installed Agent SDKs and OpenCode CLI, when package metadata, the CLI's reported version, SDK declarations, runtime descriptors, the manifest, and floor-change history are checked, the verification shall assert the conformance-target contract:

- resolved SDK versions and the reported OpenCode CLI version equal their exact targets in the required dependency locations [[package-12](#package-12)];
- the OpenCode CLI version is checked before acceptance [[package-22](#package-22)];
- consumed SDK surfaces compile against the installed declarations [[package-34](#package-34)];
- Claude compatibility and readiness use the Claude Agent SDK's identity and version; selected-binary identity comes only from one unambiguous value in the current platform and architecture's SDK manifest entries, selected-binary version derives from SDK package and manifest metadata, disagreement fails, consistency reports `'verified'` only where both versions exist and otherwise `'unreported'`, and each absent identity or version reports `'unreported'` [[package-16](#package-16)];
- a descriptor-named Codex vendor package's readiness version is declared by the installed Codex SDK, resolved through its physical dependency path rather than from an unrelated package in cligent's dependency roots, and equals the exact version the SDK declares [[package-16](#package-16)];
- the OpenCode targets match [[package-23](#package-23)];
- every declared floor carries the concrete adjacent-version evidence in [[package-17](#package-17)], every floor selection or change follows its selection, rise, and release policy, and tested versions remain independent of supported floors [[package-25](#package-25)];
- the descriptor carries every required runtime identity, version, range, and repair, with every installation-repair package specifier naming its runtime package at its exact tested version [[package-16](#package-16)], and supplies repository verification's expected tested versions and floors [[package-26](#package-26)]; and
- every descriptor version agrees with the corresponding SDK dependency range and exact development pin, with a forced divergence failing verification [[package-27](#package-27)].

### package-105

Where isolated consumers install the packed tarball in production mode with normal lifecycle and optional dependency processing, when verification exercises installed Agent SDK resolution, it shall assert this matrix:

| Installation | Assertions |
| --- | --- |
| Cligent alone | All three Agent SDKs are absent [[package-15](#package-15)]. |
| Cligent alone with SDK decoys in an unrelated working directory, a sibling host's private tree, or an unrelated global prefix | No adapter resolves an SDK [[package-32](#package-32)]. |
| Each of Claude and Codex, in fresh installs at an isolated global prefix and under an installed host in an isolated nested-strategy npm project, with neither SDK declared by the host, no Agent SDK present initially, and supported Node and native host | Obtain the missing-SDK diagnostic from a direct call to the selected adapter through the installed Cligent and execute its printed command verbatim from an unrelated directory, without harness-added arguments or scope. Confirm the exact tested SDK is reachable from that same Cligent through the global prefix or consuming project, with the nested host's installed manifest unchanged [[package-32](#package-32)], and no other Agent SDK resolves [[package-15](#package-15)]. In a fresh process through the same Cligent, complete a credential-free local protocol exchange through the real SDK and its selected native executable [[package-32](#package-32)]. |
| Cligent under a host that explicitly declares selected SDKs as ordinary `*` dependencies | The SDKs resolve from the host's reachable installation [[package-32](#package-32)]. |
| A global-style prefix with independent package trees, and a nested-strategy consumer, both explicitly supplied with Claude, Codex, and OpenCode SDKs, with unrelated executable package decoys outside the Claude and Codex SDK trees and the real `@openai/codex` nested only under its SDK | All three adapters resolve their SDKs from Cligent's reachable roots [[package-32](#package-32)]. Claude and OpenCode name and read their own SDKs as version authorities, and Codex names and reads `@openai/codex` from the physical Codex SDK tree [[package-16](#package-16)]. |
| The nested layout on Node 18.3.0 without an ESM loader resolver, and the same install at the tested Claude SDK's declared Node minimum | Adapter subpaths load [[package-7](#package-7)] and SDK resolution works at Cligent's Node floor [[package-2](#package-2)] without an ESM loader resolver. Claude reads the installed SDK version at both Node versions. On the older Node, readiness and a direct adapter call identify the running Node version and installed SDK's declared `engines.node` range, offer no SDK install command, and make no model request [[package-32](#package-32)]. No installer runs [[package-15](#package-15)]. On the SDK's Node floor the adapter loads successfully [[package-32](#package-32)]. |
| Below-floor runtime with the installed SDK's Node range also excluding the running Node version, on a supported native host | The installed runtime version and required supported floor take precedence as the reported fault, before a model request [[package-32](#package-32)]. |

### package-201

Where isolated packed production consumers [[package-105](#package-105)] supply an importable SDK with its required native components on a supported host and Node version, when a fresh process checks the installed adapter's readiness, verification shall assert this matrix:

| Runtime version from the installed SDK's compatibility authority | Assertion |
| --- | --- |
| below the descriptor's supported floor | Refuse the runtime and report `unsupported` with the installed version [[package-16](#package-16)], [[package-32](#package-32)]. |
| at the descriptor's supported floor, at its tested version, and between them where a release exists | Admit the runtime and report `satisfied` [[package-16](#package-16)], [[package-25](#package-25)], [[package-32](#package-32)]. |
| above the descriptor's tested version after a separate SDK update, with the originally installed Cligent still in place | Resolve and admit the updated runtime and report its version and `untested` [[package-16](#package-16)], [[package-25](#package-25)], [[package-41](#package-41)]. |
| unreadable | Admit the runtime and report `unknown` [[package-16](#package-16)], [[package-32](#package-32)]. |

### package-228

Where the exact OpenCode CLI conformance target is installed, when its reported version is inspected before acceptance, the verification shall assert that the version equals the exact CI target [[package-12](#package-12)], [[package-22](#package-22)].

## References

[1]: https://nodejs.org/api/util.html#utilparseargsconfig "Node.js util.parseArgs"
[2]: https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-4.html#the-noinfer-utility-type "TypeScript 5.4 NoInfer"
