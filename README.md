<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# cligent

[![npm version](https://img.shields.io/npm/v/@sublang/cligent)](https://www.npmjs.com/package/@sublang/cligent)
[![Node.js](https://img.shields.io/node/v/@sublang/cligent)](https://nodejs.org/)
[![CI](https://github.com/sublang-ai/cligent/actions/workflows/ci.yml/badge.svg)](https://github.com/sublang-ai/cligent/actions/workflows/ci.yml)

Unified TypeScript SDK for AI coding agent CLIs with built-in adapters for Claude Code, Codex CLI, and OpenCode.

Use a built-in adapter or supply your own, send a prompt, and consume a single async event stream.

<p align="center">
  <img src="assets/social-preview.png" width="75%" alt="cligent — one SDK for every coding agent CLI">
</p>


## Install

```bash
npm install @sublang/cligent
```

All three agent SDKs are optional peer dependencies. Cligent alone installs
none of them. If you relied on Cligent to provide Claude or Codex, install the
SDKs for the adapters you use. Run the corresponding commands in the project
that owns the Cligent installation so it can resolve the SDKs from its dependency
tree. For global or isolated installs, follow the repair guidance for that
installation. [tmux-play setup](#tmux-play)

| Adapter | Supported SDK floor | Install the tested SDK |
| --- | --- | --- |
| Claude Code | `0.3.321` | `npm install --include=optional @anthropic-ai/claude-agent-sdk@0.3.325` |
| Codex | `0.159.1` | `npm install --include=optional @openai/codex-sdk@0.159.1` |
| OpenCode | `1.18.29` | `npm install --include=optional @opencode-ai/sdk@1.18.33` |

OpenCode's default managed mode also needs `opencode` on `PATH`. The tested
CLI is available through `npm install -g opencode-ai@1.18.33`. External mode
connects to a caller-owned server and needs only the SDK locally.

`@sublang/cligent/runtime-targets` publishes each runtime's `supportedFrom`,
`tested`, and `repairSpec`. The floor is the oldest supported version. The
tested version is the exact version verified in CI. Usable newer runtimes can
run and report `untested`. The exact repair specifier selects the tested version
when repair guidance installs an undeclared SDK. For a project that already
declares the SDK, repair preserves its declared range and dependency class.
Claude uses its SDK version for compatibility. The SDK selects its Claude Code
executable, and repository conformance reports its identity and version from the
SDK's metadata where available. Codex uses the version of the `@openai/codex`
package selected by its SDK. SDKs can be updated independently of Cligent.
Restart any process that already loaded an SDK when you replace it or its
selected runtime.

For a host application that promises ready-to-use adapters, declare each
selected SDK alongside Cligent in the host's ordinary `dependencies` with a
`*` range so Cligent owns the compatibility floor. Use
`getAgentRuntimeReadiness(agent)` through that host's installed copy of Cligent to
check compatibility. The consuming project's root lockfile pins a
locked install. Fresh registry installs, including global installs, may select
newer compatible SDKs because a published host's `package-lock.json` does not
govern those installs. [Library and host setup](docs/guide.md#install)

Each adapter needs the SDK's supported Node version and host platform, with any
required native components installed. Claude and Codex obtain their executables
through their respective SDKs. Configure provider access and authentication for
each model you use, such as an existing provider sign-in or an API key
(`ANTHROPIC_API_KEY` or `OPENAI_API_KEY`).
Cligent stores no credentials and never starts an authentication flow itself.

Runtime and declaration requirements:

- Node.js 18.3.0 or newer for Cligent itself. The tested Claude Agent SDK
  requires Node.js 18.14.0 or newer.
- TypeScript 5.4 or newer when consuming the package declarations.

## Quick start

Install the Claude Code SDK from the table above to run this example.

```ts
import { Cligent } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';

// Cligent wraps an adapter with role identity, session continuity,
// option merging, and protocol hardening.
const agent = new Cligent(new ClaudeCodeAdapter(), {
  role: 'coder',
  model: 'claude-opus-5-5',
});

for await (const event of agent.run('Refactor auth module')) {
  if (event.type === 'text_delta') process.stdout.write(event.payload.delta);
  if (event.type === 'done') console.log('\nDone:', event.payload.status);
}

// Session continuity — the next run auto-resumes the previous session.
for await (const event of agent.run('Now add tests for it')) {
  // ...
}
```

## Supported agents

- **Claude Code** — via `@anthropic-ai/claude-agent-sdk`
- **Codex CLI** — via `@openai/codex-sdk`
- **OpenCode** — via `@opencode-ai/sdk` and, in managed mode, `opencode`

OpenCode can use models from its configured providers, including Google and Moonshot.

Claude and Codex also accept the optional `fastMode` request, independently
of reasoning `effort`. Availability still depends on the selected model,
account, provider, and policy, and fast serving may cost more. Use the exported
`FAST_MODE_SUPPORT` metadata before presenting the option; see the
[fast-mode guide](docs/guide.md#fast-mode) for request and observation limits.

Claude accepts optional `ultracode: true` or `false` independently of `effort`,
including on resumed runs. An explicit boolean overrides the legacy
`effort: 'ultracode'` shorthand (which still selects `xhigh` plus Ultracode).
Omitting the flag with ordinary effort preserves native workflow settings.
`isUltracodeSupported(adapter)` identifies Claude native request support;
other adapters reject `true` and treat `false` as a no-op. Native model,
account, and workflow policy still determine availability.

Claude and Codex accept optional `subagentModel` and `subagentEffort` tuning.
Use a named model or `inherit` for the parent model, with an optional effort.
Claude forces the model and registers effort-specific delegates. Codex sends
native defaults and explicit spawn instructions on every tuned call, including
resume; explicit spawn settings and role overrides retain native precedence.
Codex defaults never enforce settings across every subagent. Other adapters
reject either option before provider work. Use `SUBAGENT_MODEL_SUPPORT` before presenting
the options; see the
[subagent guide](docs/guide.md#subagent-model-and-effort).

Local media can be attached per call with `attachments: [{ path: 'screen.png' }]`.
Use `getAttachmentSupport()` to see the media formats each built-in adapter
can send to its runtime.
Set `browser: true` to let ordinary prompts inspect an app and capture
screenshots using a managed browser, or supply other tools with `mcpServers`.
Typed `media` events let a host display returned figures beside the explanation.
Use instance `getCapabilities()` for contextual transport facts and
`prepareBrowser()` for cancellable host launch/screenshot readiness without
sending a prompt.
See the [media and computer-use guide](docs/media-and-computer-use.md) for the
capability matrix, examples, and native tool setup.

## Model discovery

Query the installed runtime on demand, without sending a prompt:

```ts
import { discoverAgentModels } from '@sublang/cligent';

const catalog = await discoverAgentModels('codex', { timeoutMs: 10_000 });
if (catalog.status === 'available') {
  console.log('unconfigured runs select', catalog.defaultModel);
  for (const model of catalog.models) {
    console.log(model.id, model.name, model.description, model.resolvedModel);
  }
} else {
  console.log(catalog.reason);
}
```

Model metadata comes from the provider: an empty `effortValues` list or
`fastModeSupported: false` means unsupported; an absent field means unknown.
`name` is the runtime's human name when it reports one, otherwise the ID;
`description` (the runtime's own text) and `resolvedModel` (the model behind an
alias) appear only when reported. Keep custom model input available: catalogs
may be incomplete and do not guarantee account access. `getEffortSupport()` and
`getFastModeSupport()` describe what the adapter accepts, independently of
model support.
Catalog `unreportedEffortValues` lists adapter choices its discovery interface
cannot describe; these are not claims of support by every model.

`defaultModel` names what a run selects when you configure no model, read from
the runtime's own configuration for the discovery `cwd` (Claude settings and
`ANTHROPIC_MODEL`, or Codex `config/read`). It can name a value outside
`models`, such as `opus[1m]`, and is absent when the runtime cannot report
it. OpenCode omits `defaultModel`. Codex uses the listing's default flag
when the configuration names no model.

At run time, `init` events carry `reportedModel` only when the runtime itself
names the model for that call; `model` keeps its requested-model fallback.

Claude, Codex, and OpenCode expose read-only catalogs. OpenCode catalog
discovery uses the `opencode` CLI. Discovery accepts `cwd`, `env` and
`signal`, cleans up its transport, and defaults to a 10-second deadline.

## tmux-play

`tmux-play` is a reference application built on `Cligent` — a working
showcase of what you can compose with the SDK. You chat with a **Captain**
on the left pane; the Captain dispatches work to **players**, each a
`Cligent` on its own adapter and model, streaming live into its own pane
on the right.

```bash
prefix="$(npm prefix -g)"
npm install -g --prefix "$prefix" --include=optional @sublang/cligent @openai/codex-sdk@0.159.1
tmux-play                                # discover or create config with Codex
tmux-play --config ./tmux-play.config.yaml
```

This example uses Codex in the default global npm prefix. For a different
adapter, use its SDK from the install table in the same prefix as Cligent.
With a pre-existing installation, follow the launcher's repair guidance. It
targets the project, global prefix, or isolated pnpm group that runs Cligent
and identifies cases that need a host update or manual repair.

On first run with no project or home config, `tmux-play` creates
`${XDG_CONFIG_HOME:-~/.config}/tmux-play/config.yaml` if at least one adapter
is ready. It selects up to two ready adapters in `claude`, `codex`, `opencode`
order, with one player per selected adapter and the `fanout` Captain using
the first. With no ready adapter it prints setup guidance and exits without
writing a config. If an existing configuration names an unready adapter, the
launcher reports the affected roles and repair guidance before starting tmux.

Requirements:

- [`tmux`](https://github.com/tmux/tmux/wiki/Installing) 3.3 or newer.
- [`glow`](https://github.com/charmbracelet/glow#installation) — Markdown renderer used by the in-pane output pipeline; the launcher fails fast if it is missing.
- An installed runtime, plus credentials, for each adapter your config uses:
  [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview),
  [Codex CLI](https://github.com/openai/codex),
  [OpenCode](https://opencode.ai).
  The launcher checks that the runtime is installed; credentials stay each
  vendor's own concern and surface when a turn runs.

**The Captain is the extension point.** `tmux-play` owns player
orchestration, panes, and event streaming; you write a Captain to decide
_how_ players collaborate — fanout, planner/router, debate protocol, an
XState graph, anything. The built-in `fanout` Captain runs every player in
parallel and synthesizes their answers; swap it for your own using the
same contract.

See [docs/tmux-play.md](docs/tmux-play.md) for config, layout,
notifications, and writing a Captain.

## Documentation

- [docs/guide.md](docs/guide.md) — `Cligent` class, adapters, permissions, session continuity, [token usage](docs/guide.md#token-usage), parallel execution, event types.
- [docs/tmux-play.md](docs/tmux-play.md) — `tmux-play` config, layout, notifications, snapshot, and writing custom Captains.

## Contributing

Repository tests use Vitest 4; development linting uses ESLint 10 and requires
Node.js `^20.19.0 || ^22.13.0 || >=24`.
A pull request runs one short set of checks on Node.js 22. The
[full checks](https://github.com/sublang-ai/cligent/actions/workflows/full-checks.yml)
run nightly, on demand and before each release is tagged. They test Node.js 20,
22, 24 and 25, macOS, Windows and the live agents, and distributable verification
separately checks the published package's Node.js 18.3.0 runtime floor.

We welcome contributions of all kinds. If you'd like to help:

- 🌟 Star our repo if you find cligent useful.
- [Open an issue](https://github.com/sublang-ai/cligent/issues) for bugs or feature requests.
- [Open a PR](https://github.com/sublang-ai/cligent/pulls) for fixes or improvements.
- Discuss on [Discord](https://discord.gg/XxTPjNqy9g) for support or new ideas.

## License

[Apache-2.0](LICENSE)
