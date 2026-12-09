<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-012: Runtime-Derived tmux-play Defaults

## Status

Accepted.
Amends [DR-004](004-tmux-play-captain-architecture.md).
Amended by [DR-013](013-cligent-owned-runtime-compatibility.md), [DR-049](049-included-agent-sdks.md), [DR-053](053-maintained-adapter-set.md).

## Context

The documented onboarding path is `npm install -g @sublang/cligent` followed by `tmux-play`.
That path installed cleanly and then failed at the first Boss turn, because the generated default config named the `claude` and `codex` adapters while the agent SDKs those adapters import were then optional peers that a global install did not bring along.

Two properties of the code made the failure late and opaque.
Adapter construction never touches an SDK — each adapter imports its own lazily inside `run()` — so building the roster succeeded and only the first prompt failed.
By then the report was inside a tmux pane, behind an alternate screen the user could not act on.

Acquiring runtimes cannot resolve this alone: including the Claude and Codex SDKs ([DR-049](049-included-agent-sdks.md)) does not supply the optional OpenCode SDK or its CLI.

### Deferred Consented-Provisioning Questions

This decision does not authorize runtime acquisition.
Any future decision that partly supersedes its no-install boundary with explicit terminal consent must first settle these unresolved questions:

1. **Consent interaction.** Fix the prompt text, accepted affirmative tokens, default answer, and output stream.
   The existing remedy goes to stderr and the first-run notice to stdout; [[tmux-play-10](../packages/tmux-play.md#tmux-play-10)] forbids stdout only on the first-run branch, while [[tmux-play-89](../packages/tmux-play.md#tmux-play-89)] imposes no equivalent gate-wide prohibition.
2. **Caller-declared machine-readable output.** The consumers, not this CLI, currently own any `--json` flag.
   The exported entry could accept the caller's decision explicitly while cligent derives its own CLI mode from the terminal, or the CLI could add a real machine-readable mode with its own behavior and verification.
3. **Continuous integration.** Decide whether a CI signal alone refuses acquisition even when a terminal is attached.
   A `--yes` escape hatch would recreate the unattended acquisition this decision forbids.
4. **Offer size.** Choose an offline per-adapter download-size estimate that can become stale or a registry query that performs network access before consent.
5. **First-run scope.** Decide whether a host with no runtime offers one adapter, every acquirable peer, or only the default roster cap; the failure names all supported adapters while only the peer-backed subset is acquirable.
6. **Terminal-attached verification.** A real pseudo-terminal such as `script(1)` can exercise an affirmative path without making piped input an unattended consent mechanism.

## Decision

Cligent checks for agent runtimes and never installs them at run time; SDKs it does not include as dependencies ([DR-049](049-included-agent-sdks.md)) stay optional peers.

- An ordinary launcher first run generates its default roster from the adapters whose runtimes are installed, in the canonical adapter order, capped at two ([[tmux-play-11](../packages/tmux-play.md#tmux-play-11)]).
  With none installed it writes no file and fails with the install command for every supported adapter, because a config naming absent runtimes is the defect being removed ([[tmux-play-10](../packages/tmux-play.md#tmux-play-10)]).
- Ordinary launcher mode verifies every configured role's adapter runtime after resolving the config and before creating anything, and fails naming each unmet adapter, its roles, its install commands, and the config path ([[tmux-play-89](../packages/tmux-play.md#tmux-play-89)]).
  This covers hand-written configs, `--config` files, copied configs, and a host that drifts after generation, which roster generation alone cannot.
- [DR-004](004-tmux-play-captain-architecture.md)'s launcher-only diagnostic flow reaches neither rule above: it creates no first-run config and requires no installed adapter runtime ([[tmux-play-61](../packages/tmux-play.md#tmux-play-61)]).
- Readiness is each adapter's own `isAvailable()`, so the gate and the load it protects can never disagree.
- Repair commands are scoped to the tree the running package resolves from: a peer SDK follows cligent's own install scope [[package-32](../packages/package.md#package-32)], an external CLI is always global, and the reported tree and command follow the launcher repair contract [[tmux-play-89](../packages/tmux-play.md#tmux-play-89)] so a layout no canned command repairs stays diagnosable.
  "Scoped" has to mean the command lands there when run as printed, and where a bare `npm install [-g]` lands is a property of the shell the command is pasted into — its npm environment, which npm rewrites for every lifecycle child, and its working directory, whose nearest enclosing project captures a bare project install — which the launching process can never witness.
  So the tree is classified **structurally** — a project install root carries the manifest that made it one, a global prefix's `lib` does not — rather than by whether the working directory happens to sit inside it, which misreports a project install invoked from anywhere else as global.
  And every peer-SDK command installs [[package-16](../packages/package.md#package-16)]'s exact installation-repair package specifier and names the tree with `--prefix`, because npm's command line outranks both its environment and its project discovery, so the pinned form lands in the named tree in every context where the bare form would only sometimes.
  `--prefix` is only safe against a real project root: npm treats a manifest-less directory as a project to prune, which against a global prefix's `lib` would uninstall cligent itself — so the global case uses `-g --prefix <prefix>`, never a bare `--prefix <lib>`.
  Scope is pinned along with the tree: npm's global mode is the disjunction of its `global` and `location` configurations, either settable by the paste-time environment, so the project case sets both to their non-global values (`--global=false --location=project`) while `-g` alone settles the global case, a true operand winning the disjunction.
  External CLI commands install [[package-16](../packages/package.md#package-16)]'s exact installation-repair package specifier globally but carry no `--prefix`: the executable is found through `PATH`, so it belongs in whatever global prefix the user's shell already reads.

This amends only [DR-004](004-tmux-play-captain-architecture.md)'s fixed two-player first-run roster.

## Consequences

A user with credentials for one provider reaches a working session after installing one runtime, instead of being told to install two.
The same command can now produce different configs on different hosts; the generated file is user-owned afterward, and the first-run notice names the adapters the roster was built from so the roster is never a silent function of host state.
A host that gains a provider later keeps its original roster: re-deriving a user-owned file would be destructive, and [[tmux-play-90](../packages/tmux-play.md#tmux-play-90)]'s migration deliberately adds no roles.

The gate is fatal rather than advisory.
A warning would be written immediately before tmux takes the terminal, so it would be invisible for the whole session — reporting in name only.
The cost is that a config whose players are partly unavailable no longer launches degraded; the error names the config path, and editing it is the deliberate act that starting a knowingly broken roster should require.

Readiness means installed, not authenticated.
Vendor credentials remain the provider's own concern and still surface as a run-time error; cligent stores no credentials and starts no authentication flow, so it gates only on what an install command repairs.
An escape hatch for a false negative was considered and rejected: the probe is the same call the adapter itself would fail on, so disabling it could only restore the original defect.
Generated tmux-play configs apply model and effort pins only to Claude and Codex [[tmux-play-11](../packages/tmux-play.md#tmux-play-11)].
OpenCode retains its native defaults in generated configs because a portable effort override selects a variant for the chosen provider and model [[opencode-12](../packages/adapters/opencode.md#opencode-12)], [[opencode-14](../packages/adapters/opencode.md#opencode-14)].
