<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# cligent guide

For per-call file attachments, configured browser and desktop tools, and
normalized media output, see [Media and computer use](media-and-computer-use.md).

## Install

Cligent declares all three agent SDKs as optional peers. Install each SDK you
use in the same project, including Claude or Codex if you previously received
them through Cligent. Cligent resolves peers from its installed location. For
a global launcher, see the [tmux-play guide](tmux-play.md).

Install Cligent in your project and run the SDK install lines you need. The
Claude line also sets up the quick start below.

```bash
npm install @sublang/cligent
npm install --include=optional @anthropic-ai/claude-agent-sdk@0.3.325
npm install --include=optional @openai/codex-sdk@0.159.1
npm install @opencode-ai/sdk@1.18.33
```

| Runtime | Supported from | Tested and used for exact repair specifiers |
| --- | --- | --- |
| Claude Agent SDK | `0.3.321` | `0.3.325` |
| Codex SDK and its selected native runtime | `0.159.1` | `0.159.1` |
| OpenCode SDK | `1.18.29` | `1.18.33` |
| OpenCode CLI in managed mode | `1.18.29` | `1.18.33` |

Cligent requires Node.js 18.3.0 or newer. The installed SDK can require a later
version. The tested Claude SDK requires Node.js 18.14.0 or newer. Claude and
Codex use their SDKs' native executables, so keep optional platform packages
enabled and use an OS and architecture the SDK supports. Managed OpenCode also
needs `opencode` on `PATH`. Install the tested CLI with
`npm install -g opencode-ai@1.18.33`. External OpenCode needs the SDK and a
reachable server. Configure credentials and access to the chosen model with your
provider before running it.

### Runtime readiness and repairs

Use `getAgentRuntimeReadiness()` from `@sublang/cligent` to check an installation
before offering or invoking an adapter. Pass `claude`, `codex`, or `opencode`.
For an external OpenCode server, pass `{ mode: 'external' }` as the second
argument to check only the SDK. The check reports installation readiness.
Provider authentication and model access are checked when you use the runtime.

The returned `AgentRuntimeReadiness` verdicts extend the version-only
`RuntimeReadiness` shape that `classifyRuntime` returns for a host-supplied
availability result. Each probed verdict reports the supported floor, the tested
version, the installed version when readable, and `repair.guidance`. A version below the floor is
`unsupported`. A usable runtime reports `satisfied` from the floor through the
tested version, `untested` above it, or `unknown` when its version is unreadable.
An absent runtime or a refused Node, native component, or CLI probe reports
`missing`. Use `diagnostic` for the observed fault and its remedy.

Follow the reported commands as written. They target the consuming project,
global npm prefix, or pnpm global group that owns the running installation.
Use a POSIX shell on macOS or Linux. On Windows, run the printed repair
commands in PowerShell. Cligent uses the package manager's installed CLI
directly and gives manual instructions if it cannot identify a usable CLI.
For Cligent installed at an npm workspace root or in a workspace member,
follow the manual guidance at the workspace root. Independent projects
beneath a workspace directory use their own project repairs.
Repairs that install an undeclared peer use the exact tested version. For an
SDK already declared in an npm project, the repair preserves its dependency
class and range. With a compatible lockfile, a clean `npm ci` can restore
missing native files. For a host-owned runtime, follow the reported host repair.
Use compatible Node or a supported host for those faults. Check readiness in a
fresh process after changing SDK files.

### Declaring SDKs in a host application

If your package promises a ready-to-use adapter, publish its SDK alongside
Cligent in `dependencies` with a `"*"` SDK range. Check readiness through your
own installed Cligent, which supplies the compatibility floor. The consuming
project's root lockfile fixes versions for locked installs. A fresh registry
install, including `npm install -g`, may select a newer compatible SDK because
it does not use the published host's `package-lock.json`. Use an exact direct
SDK dependency if fresh registry installs must resolve a specific version.

## Quick start

```ts
import { Cligent } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';

// Cligent — the primary API surface. Wraps an adapter with role identity,
// session continuity, option merging, and protocol hardening.
const agent = new Cligent(new ClaudeCodeAdapter(), {
  role: 'coder',
  model: 'claude-opus-5-5',
});

// agent.run(prompt, overrides?) → AsyncGenerator<CligentEvent>
// CligentEvent extends AgentEvent with an optional `role` field.
// Each event has a discriminated `type` field and a typed `payload`.
for await (const event of agent.run('Fix the login bug')) {
  switch (event.type) {
    case 'text_delta':
      // Streaming token — concatenate deltas to build the full response.
      process.stdout.write(event.payload.delta);
      break;
    case 'tool_use':
      // The agent is invoking a tool (e.g. Bash, Read, Edit).
      console.log(`Tool: ${event.payload.toolName}`);
      break;
    case 'done':
      // Terminal event — always the last event in the stream.
      // status: 'success' | 'error' | 'interrupted' | 'max_turns' | 'max_budget'
      console.log(`\nFinished: ${event.payload.status}`);
      break;
  }
}
```

## Cligent class

`Cligent` is the recommended way to interact with adapters. It provides:

- **Role identity** — when configured, tag every event with a task-level role (e.g. `'coder'`, `'reviewer'`)
- **Session continuity** — automatically resume previous sessions via `resumeToken`
- **Option merging** — set defaults in the constructor, override per-call
- **Single-flight guard** — prevents concurrent `run()` calls on the same instance
- **Protocol hardening** — guarantees exactly one `done` event per call, synthesizes error/done on adapter failures, handles abort racing

```ts
import { Cligent } from '@sublang/cligent';
import type { CligentOptions, RunOptions } from '@sublang/cligent';

// Constructor: Cligent(adapter, options?)
// CligentOptions — instance-level defaults (no abortSignal, no resume).
const agent = new Cligent(adapter, {
  role: 'coder', // injected into every event as event.role
  model: 'claude-opus-5-5',
  permissions: { fileWrite: 'allow', shellExecute: 'ask' },
  maxTurns: 10,
});

// run(prompt, overrides?) → AsyncGenerator<CligentEvent>
// RunOptions extends CligentOptions with abortSignal and resume.
// Per-call overrides win for scalars; permissions are merged by field;
// allowedTools/disallowedTools arrays are replaced entirely.
for await (const event of agent.run('Fix the bug', {
  model: 'claude-sonnet-5-5', // overrides the default
  abortSignal: controller.signal,
})) {
  // event.role === 'coder' (always from constructor defaults)
}
```

## Adapters

Cligent includes three built-in adapters. Pass one of these or your own
`AgentAdapter` implementation to the `Cligent` constructor. For the lower-level
`runAgent` helper, register the adapter in an `AdapterRegistry` and call
`runAgent(adapter.agent, prompt, options, registry)`.

**Claude Code**

```ts
// SDK adapter — wraps @anthropic-ai/claude-agent-sdk.
// Normalises SDKMessage objects into the Unified Event Stream.
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
const agent = new Cligent(new ClaudeCodeAdapter());
```

**Codex CLI**

```ts
// SDK adapter — wraps @openai/codex-sdk.
import { CodexAdapter } from '@sublang/cligent/adapters/codex';
const agent = new Cligent(new CodexAdapter());
```

**OpenCode**

```ts
// SDK adapter — wraps @opencode-ai/sdk.
import { OpenCodeAdapter } from '@sublang/cligent/adapters/opencode';
const agent = new Cligent(new OpenCodeAdapter());
```

Use `model: 'provider/model'` with IDs from your OpenCode provider catalog.

The default managed mode owns a server process for the call. Set
`{ mode: 'external', serverUrl: 'http://localhost:4096' }` on the adapter to use
your own server. Its workspace instance stays running when the call closes,
and cancellation still targets the call's native session.

## Effort

Set `effort` in constructor defaults or in a `run()` override. The
`PortableEffort` ladder, from least to greatest reasoning depth, is `minimal`,
`low`, `medium`, `high`, `xhigh`, and `max`. OpenCode accepts this ladder.
Claude Code additionally accepts `ultracode`, while Codex additionally accepts
`ultra`. The TypeScript API checks each value against its adapter, including
in parallel calls that mix adapters.

```ts
import { Cligent } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
import { CodexAdapter } from '@sublang/cligent/adapters/codex';

const claude = new Cligent(new ClaudeCodeAdapter(), {
  effort: 'ultracode',
});
const codex = new Cligent(new CodexAdapter(), {
  effort: 'ultra',
});

// The same adapter-specific vocabulary is available per call.
for await (const event of claude.run('Review this change', {
  effort: 'high',
})) {
  // ...
}
```

The mappings have a few important qualifications:

- **Claude Code:** `ultracode` maps to SDK `effort: 'xhigh'` plus
  `settings.ultracode: true`. An explicit boolean `ultracode` overrides the
  shorthand's workflow setting on fresh and resumed runs. Ordinary effort
  leaves native workflows alone unless you supply this boolean. Use
  `isUltracodeSupported(adapter)` to discover native support. Other adapters
  reject `true` and accept `false` as a no-op. `minimal` maps to Claude's lowest native tier, `low`.
  Ultracode requires compatible workflow support and an xhigh-capable model,
  account, and installed runtime. Its delegated workflow can increase token
  use, latency, cost, concurrency, and tool activity.
- **Codex:** `minimal` through `xhigh` use the SDK thread effort field. `max`
  and `ultra` pass through unchanged as `model_reasoning_effort` constructor
  configuration; `ultra` enables automatic delegation. Availability still
  depends on the selected model, account, and installed runtime, and delegation
  can increase token use, latency, cost, concurrency, and tool activity.
- **OpenCode:** Effort selects the prompt `variant` the chosen model
  advertises in the server's provider catalog for the run's directory, or else
  its nearest advertised ladder variant, the higher on a tie. GPT-6 Sol's
  `max` reaches `max`, and its `minimal` reaches `low`. A model listed without
  effort variants receives none. Only when the catalog cannot be read within
  10 seconds or does not list the model does a lossy provider table apply:
  Anthropic collapses `minimal` through `high` to `high` and `xhigh`/`max` to
  `max`; OpenAI collapses `max` to `xhigh`; Google collapses `minimal` through
  `medium` to `low` and `high` through `max` to `high`, and any other provider
  receives no variant override. A malformed or omitted model never receives
  one.

Omitting `effort` leaves effort and variant selection to native defaults.
Claude's separate `ultracode` switch still applies when supplied.

Use the deeply frozen `EFFORT_SUPPORT` metadata to build selectors or inspect
each built-in adapter's accepted `values`, provider-native
`orchestrationValues`, `modelDependent` flag, and explanatory `notes`.
`getEffortSupport`, `supportedEffortValues`, `isEffortSupported`, and
`assertSupportedEffort` provide matching lookup and validation helpers (`claude`
is accepted as an alias for `claude-code`):

```ts
import { EFFORT_SUPPORT, assertSupportedEffort } from '@sublang/cligent';

console.log(EFFORT_SUPPORT.codex.values);
const requestedEffort: unknown = process.env.CLIGENT_EFFORT;
assertSupportedEffort('codex', requestedEffort, 'effort');
```

This metadata describes values that Cligent can route; it does not guarantee
that a selected model, account, or installed provider runtime supports a value.
If the backend rejects a metadata-accepted value, Cligent surfaces that upstream
failure without substituting a different effort.

The former public option name `reasoningEffort` has been replaced by `effort`.
Programmatic callers must update the property name. Valid legacy tmux-play YAML
is accepted in memory only after the complete document validates. The loader
then makes a bounded best-effort update of direct legacy key tokens when the
source still matches. If the source changes or the write fails, the run keeps
the validated in-memory value and the launcher warns you to rename
`reasoningEffort` to `effort` manually. Conflicting keys, invalid legacy values,
or any other config error reject without writing.

## Fast mode

`fastMode` requests a provider's lower-latency serving mode independently of
reasoning `effort`. Claude Code and Codex accept the option. OpenCode's
adapter-bound TypeScript options exclude it, and dynamic calls reject a
defined value before provider work starts.

- `true` requests the provider's native fast mode.
- `false` explicitly requests its native standard or off mode and overrides a
  constructor default of `true`.
- Omission adds no Cligent override and leaves provider configuration in
  control.

```ts
import { Cligent } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';

const claude = new Cligent(new ClaudeCodeAdapter(), { fastMode: true });

// Explicit false is retained as a per-run scalar override.
for await (const event of claude.run('Use standard serving for this turn', {
  fastMode: false,
})) {
  // ...
}
```

Fast-mode support means Cligent can deliver the request, not that the selected
model, account, provider, organization policy, billing state, network, or
installed runtime will honor it. A supported backend refusal follows the
ordinary error path; Cligent does not retry at another speed or claim that
fast serving occurred.

Use `FAST_MODE_SUPPORT` and its helpers to build an adapter selector. The
metadata is deeply frozen and separates request support from authentic
observation support. `claude` is accepted as an alias for `claude-code`.

```ts
import {
  FAST_MODE_SUPPORT,
  assertFastModeSupported,
  getFastModeSupport,
  isFastModeSupported,
} from '@sublang/cligent';

console.log(FAST_MODE_SUPPORT['claude-code'].observation); // 'init-and-done'
console.log(getFastModeSupport('codex')?.requestSupported); // true
console.log(isFastModeSupported('opencode')); // false
assertFastModeSupported('codex');
```

Claude may attach authentic `fastMode` observations to `init` and `done`
payloads. Those observations can report `state` (`off`, `cooldown`, or `on`)
and a `disabledReason`; a `done` observation may additionally report the
completed response's `responseSpeed` (`standard` or `fast`). Missing or
unrecognized upstream data stays absent. Codex accepts requests but exposes no
effective-tier event through its public SDK, so its events carry no fast-mode
observation and never echo the requested boolean as one.

## Subagent model and effort

`subagentModel` selects subagent model tuning separately from the run's own
`model`, and `subagentEffort` optionally pins the requested effort. Claude Code
and Codex accept both. OpenCode rejects either option before provider work starts.

- `subagentModel` is a model ID or alias string, passed verbatim, or the
  literal `inherit` for the run's own model. It must contain a non-whitespace
  character. A model the runtime cannot serve is refused through the ordinary
  error path.
- `subagentEffort` requires `subagentModel`. Claude accepts `minimal`, `low`,
  `medium`, `high`, `xhigh`, and `max`; Codex accepts its `CodexEffort` values
  except `ultra`: `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`.
  Omission leaves effort selection to the player and native runtime. Invalid
  efforts, an effort without a model, and unsupported adapters fail before
  provider work.
- A per-run value of either overrides a constructor default.
- Omitting `subagentModel` leaves model and effort selection to the runtime.
  Cligent adds no subagent definitions or delegation directive.

```ts
import { Cligent } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';

const claude = new Cligent(new ClaudeCodeAdapter(), {
  model: 'claude-opus-5-5',
  effort: 'ultracode',
  subagentModel: 'claude-haiku-4-5',
  subagentEffort: 'medium',
});

for await (const event of claude.run('Refactor the parser module')) {
  // ...
}
```

Both adapters follow their model and effort sentence with this guidance on
calls that admit subagent tuning.

```text
Use delegation to save cost.
{cost}
Material you read and output from commands you run stay in your context and are paid for again on every later call that carries them.
Use your judgment to choose tasks you can fully specify and tightly bound without lowering the quality of what you deliver.
Consider reading and searching large amounts of material, running long commands and summarizing their output, mechanical edits, and well-bounded implementation.
Keep deep reasoning and design yourself.
Brief each subagent fully, ask for a concise result with the evidence you need, and verify it before relying on it.
```

Naming a subagent model tells the parent that the caller selected a model
cheaper per token than the parent's model. Cligent uses the caller's selection
without a catalog or price lookup and fills `{cost}` with the sentence
“Your caller identifies this subagent model as cheaper per token than yours.”
With `inherit`, the directive skips that sentence and still explains the cost
of carrying material into later calls. The adapters join the included lines
with single spaces.

Claude applies the following tuning when the run has `subagentModel` and its
tool controls permit `Agent` (or its `Task` alias) or `Workflow`.

- It sets `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` to `1` in the run's own copy of
  the process environment, with `CLAUDE_CODE_SUBAGENT_MODEL` set to a named
  model or, for `inherit`, removed. The force flag makes that model — or, alone,
  the run's own — bind every subagent, including the built-in ones whose
  definitions name a model and any model the main agent would pass for one
  call. Your process environment is not changed.
- It registers subagent definitions on that model, which the Agent tool lists
  with their descriptions — "Runs on {model} at {effort} effort.", or "Runs on
  your model at {effort} effort." for `inherit` — and one short delegate prompt:
  - With `subagentEffort`, one definition named `delegate` at that effort.
  - Without it, one definition per effort Claude accepts for a definition —
    `delegate-low`, `delegate-medium`, `delegate-high`, `delegate-xhigh`, and
    `delegate-max` — so the agent's choice of effort is a choice of definition
    the Agent tool enforces.
  - In both, one definition named `general-purpose` that replaces the built-in
    of that name, with the delegate prompt in place of the built-in's own and
    no model of its own, so the forced model applies. Claude runs a subagent
    that an Agent call starts without a type as `general-purpose`. With `subagentEffort` it runs
    at that effort — "General-purpose agent for research, code search and
    multi-step tasks, on {model} at {effort} effort." Without it, it runs at
    `medium`, the level a session runs at when none is set, and points to the
    delegates — "General-purpose agent for research, code search and multi-step
    tasks, on {model} at medium effort; start a delegate-\<effort\> subagent for
    another effort." Both read "on your model" for `inherit`.
  - The built-in `Explore` and `Plan` keep their own prompts and read-only
    tool restrictions. They use the forced model. With `subagentEffort` they
    run at that effort; without it, Cligent sets none for them.
  - `minimal` maps to `low`, as it does for the run's own effort, and is named
    `low` in the definitions and the directive.
- With `subagentEffort`, it sets `CLAUDE_CODE_SUBAGENT_EFFORT` to that effort
  in the query's `settings.env`. This is Claude's default for every subagent
  whose call and definition name no effort: the agents the Workflow tool
  starts, and the built-in `Explore` and `Plan`. It replaces a value your
  Claude settings give that variable. It is a default, so these come first:
  - an effort an Agent call or a Workflow script call names for itself;
  - the effort in the definition of an agent type a Workflow script call
    names; a call naming none runs Claude's own Workflow agent, not
    `general-purpose`, and takes the default;
  - the effort of the subagent that started this one, or an effort set only
    for the current turn, such as a skill's;
  - a `CLAUDE_CODE_EFFORT_LEVEL` you set, which also outranks the registered
    definitions.

  Claude Code then lowers any subagent effort, a registered definition's
  included, to what the subagent's model supports and to the lowest maximum
  effort that user, project, managed or organization settings set. A subagent
  can therefore run below the effort you pinned: at `high` for `xhigh` or
  `max` on a model without that level, with no effort on a model that takes
  none, or at `medium` under a `high` pin where any of those settings, a
  project's included, sets `maxEffortLevel` to `medium`.

  Without `subagentEffort`, Cligent sets no default, and a Workflow agent that
  names no effort keeps Claude's own choice.
- It passes a custom, unsnapshotted system prompt whose last part is the
  delegation directive. Its first sentence follows the two options below.

  | `subagentModel` | `subagentEffort` | First sentence                                                                    |
  | --------------- | ---------------- | --------------------------------------------------------------------------------- |
  | `inherit`       | omitted          | Your subagents run on your own model; give each one the effort its task warrants. |
  | a model         | omitted          | Your subagents run on {model}; give each one the effort its task warrants.        |
  | `inherit`       | an effort        | Your subagents run on your own model at {effort} effort.                          |
  | a model         | an effort        | Your subagents run on {model} at {effort} effort.                                 |

When `subagentModel` is omitted or tool controls exclude delegation, Cligent
preserves both subagent model environment variables and skips the definitions
and directive, and sets no subagent effort. Delegation is excluded only when
both the Agent tool and the Workflow tool are. An explicit `allowedTools` list
excludes the Agent tool when it names neither `Agent` nor `Task`, and the
Workflow tool when it does not name `Workflow`. In `disallowedTools`, `Agent`
or `Task` excludes the Agent tool, and `Workflow` the Workflow tool, each
alone or followed by `()` or `(*)`. Cligent does not read other patterns that
remove a whole tool, such as `Work*`, as excluding it.

Whenever the Agent tool is available, even without `subagentModel`, Cligent
requests foreground execution for new Claude subagents so the parent can
use their reports before the turn ends.

- In `auto` mode, Cligent sets `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` to
  `1` in the query's `settings.env`. This keeps the reviewed tool input
  intact and also disables background Bash and PowerShell commands.
- In other modes, a `PreToolUse` hook sets only `run_in_background` to
  `false` on `Agent` and `Task` calls. This includes remote requests that
  may run locally. Background shell commands keep their usual behavior.

Cligent applies neither control when the Agent tool is excluded, even if
`Workflow` is available.

The adapter module exports `subagentDirective(selection)`, which returns the
directive for `{ model, effort? }` (a bare model string reads as `{ model }`),
and `composeClaudeSystemPrompt(parts)`, which joins ordered parts with a blank
line into the system prompt the adapter sends. The package exports the
`ClaudeSubagentEffort` type for the accepted efforts.

For Codex, the constructor configuration sends
`agents.default_subagent_model` with the named model. With `inherit`, it sends
the parent `model` explicitly when known; otherwise it omits that default for
native model selection. A pinned effort travels as
`agents.default_subagent_reasoning_effort`. On fresh and resumed tuned calls,
Codex prepends the directive and a blank line to the caller's text and preserves
attachment order. The directive starts with
`When delegating this turn, run your subagents on {model}
and {effort}.` Here `{model}` is the JSON-quoted model ID or `your own model`
for `inherit`. `{effort}` is `use <value> reasoning effort` when pinned or
`choose the reasoning effort each task warrants` when omitted. After the shared
guidance, the directive ends with these two sentences.

> Choose the history each task needs and follow the spawn tool’s supported options.
> Role settings and explicit spawn choices may override defaults.

The tested collaboration and legacy tools honor child defaults and explicit
model and effort on both fresh and full-history spawns. Explicit spawn settings
and custom role settings retain native precedence.
See the [official Codex subagent documentation](https://learn.chatgpt.com/docs/agent-configuration/subagents).

Untuned Codex calls add neither defaults nor the directive. Callers enforcing
tool-free behavior in a Codex control prompt omit child tuning at admission.
Codex rejects explicit `allowedTools` or `disallowedTools` lists before SDK
invocation, including empty lists. Tuning leaves native agent enablement and
unrelated settings alone, and introduces no implicit model default on library
calls. To seed a fresh configuration, use `defaultAgentModels(adapter, env, scope?)`.
Direct Anthropic and OpenAI services receive the release’s primary model. The
helper returns no subagent model: pass `subagentModel` only when the user
chooses one. Supply a local user’s home to
read their Claude user settings and the Codex provider from `$CODEX_HOME/config.toml`
or `~/.codex/config.toml`. Native Codex reads `openai_base_url` there and ignores
`OPENAI_BASE_URL`. A non-OpenAI provider, a custom API base URL,
or an unresolved provider configuration leaves the model to the service.
A server may pass `{ codexHome }` for the seat’s trusted native directory.
Omitting the scope performs no file reads and returns no model when
`CODEX_HOME` explicitly selects a directory. The helper evaluates user-level seed settings. A host that applies
project-local, managed, or invocation-specific routing can pass the corresponding
provider environment or omit the pin.

`CodexSubagentEffort` is exported beside
`ClaudeSubagentEffort`.

Use `SUBAGENT_MODEL_SUPPORT` and its helpers to decide where to offer both
options. The metadata is deeply frozen, and `claude` is accepted as an alias for
`claude-code`.

| Adapter       | `requestSupported` |
| ------------- | ------------------ |
| `claude-code` | `true`             |
| `codex`       | `true`            |
| `opencode`    | `false`            |

```ts
import {
  SUBAGENT_MODEL_SUPPORT,
  assertSubagentModelSupported,
  getSubagentModelSupport,
  isSubagentModelSupported,
} from '@sublang/cligent';

console.log(SUBAGENT_MODEL_SUPPORT['claude-code'].requestSupported); // true
console.log(getSubagentModelSupport('codex')?.notes);
console.log(isSubagentModelSupported('claude')); // true
assertSubagentModelSupported('claude-code');
```

To offer model choices, reuse the adapter's catalog from
[model discovery](../README.md#model-discovery), and offer efforts from
`EFFORT_SUPPORT['claude-code']` less its `orchestrationValues`.

## Skills

`skills` supplies [Agent Skills](https://agentskills.io/specification)
directories as run-private snapshots without changing the runtime's own
configuration. Each entry names a skill directory or its `SKILL.md` file.
Relative paths resolve against the run's `cwd`, or the process working
directory if no `cwd` is set. A per-run list replaces the constructor default.
An empty list clears the supplied skills for that run. Native discovery
continues according to the runtime's configuration and the
[native-skill switch](#native-skills).

```ts
import { Cligent } from '@sublang/cligent';
import { CodexAdapter } from '@sublang/cligent/adapters/codex';

const codex = new Cligent(new CodexAdapter(), {
  cwd: '/path/to/project',
  skills: ['tools/skills/release-notes', 'tools/skills/changelog/SKILL.md'],
});

for await (const event of codex.run('Draft the release notes')) {
  // ...
}

// A per-run list replaces the default; an empty one runs without skills.
for await (const event of codex.run('Answer briefly', { skills: [] })) {
  // ...
}
```

Before any provider work, each built-in adapter checks the whole list and
rejects it, naming the adapter and the entry's index, unless every skill keeps
to the portable subset of the convention:

- The directory holds a regular `SKILL.md` that opens with a `---` YAML
  frontmatter block mapping `name` and `description` to strings.
- `name` matches `^[a-z0-9]+(-[a-z0-9]+)*$`, has at most 64 characters, and
  equals the directory's name as given, before any symbolic link is resolved.
- `description` is non-empty once trimmed and has at most 1024 characters.
- No other `SKILL.md` lies below the directory, following links to
  directories, and no symbolic link inside it is dangling or resolves outside
  it.
- Every entry below the directory is a regular file, a directory, or a
  symbolic link; a FIFO, socket, or device file is rejected.
- No two entries share a `name`.

Cligent rejects a skill rather than rewriting it and does not translate
runtime-specific frontmatter: `allowed-tools` and `hooks`, for example, act
only on Claude.

Each run gets a snapshot. The adapter copies every skill into a carrier its
runtime discovers for that run, keeping file modes and relative links and
turning an absolute link inside the skill into a relative one, and writes each
copy under a temporary name before renaming it into place.

| Adapter | Carrier | The model sees | Checked before the first turn |
| --- | --- | --- | --- |
| `claude-code` | Local plugin named `cligent` | `cligent:<name>` or the bare name while unique | Initialization lists the plugin and every skill |
| `codex` | Plugin named `cligent` in the Codex home plugin cache | `cligent:<name>`. A `$cligent:<name>` mention injects the skill | No |
| `opencode` | Inline skill paths for the managed server | `<name>` | The server lists every skill at its run location |

A failed check ends the run as a setup failure naming each missing or
shadowed skill. Codex gives no evidence before the first model turn, so a
skill its runtime drops is silently absent. A same-named skill discovered
elsewhere can shadow a run skill on OpenCode. On Claude and Codex, another
enabled plugin named `cligent` can collide.

On Claude, include `Skill` in any explicit `allowedTools` list. In
`disallowedTools`, `Skill`, `Skill(cligent:<name>)` for a supplied skill, or
`Skill(cligent:*)` causes the run to fail. The adapter adds a
`Skill(cligent:<name>)` allow rule for each supplied skill so it can run
headless. A skill's `allowed-tools` widens permissions while it is active.
Managed settings keep their authority. `disableSideloadFlags` fails the run at
start. Under `allowManagedPermissionRulesOnly`, a skill that sets
`allowed-tools`, `disallowed-tools`, or `hooks` asks and is denied unless the
permission mode or an approver admits the ask. Codex and OpenCode invoke
skills under their native defaults.

OpenCode delivers skills only to the server it manages. External mode rejects
a non-empty list, because that server's configuration and skill cache are
fixed outside the run. For the run, the managed server's inline configuration
replaces any `skills.paths` from your configuration files.

A resumed session keeps transcript references to the previous run's carrier
paths, so pass the same `skills` on every call of a session that should keep
them.

The adapter removes its carrier after native teardown, or before reporting
the outcome of a run that failed before starting the runtime. A setup failure
retains its original error with any unremoved paths appended to the message.
OpenCode labels that detail `SKILL_CARRIER_CLEANUP_FAILED`. Cleanup failures
after the terminal event or caller abort leave the paths behind and are
suppressed.

Use `SKILL_SUPPORT` and `getSkillSupport` to see where an adapter carries
skills. The metadata is deeply frozen and gives each adapter's `carrier`
(`'run-private'`), the `namespace` the model sees
where the runtime adds one (`'cligent'` on Claude and Codex), and `notes` on
its limits. It describes transport delivery, not whether a model selects a
skill or a runtime policy admits it. `claude` is accepted as an alias for
`claude-code`. A custom adapter receives `skills` unchanged and owns its skill
contract, so `getSkillSupport` returns `undefined` for it.

```ts
import { SKILL_SUPPORT, getSkillSupport } from '@sublang/cligent';

console.log(SKILL_SUPPORT.opencode.carrier); // 'run-private'
console.log(getSkillSupport('claude')?.namespace); // 'cligent'
console.log(getSkillSupport('my-agent')); // undefined
```

### Native skills

Each runtime also discovers skills by itself: from folders in the project and
in your home, and from plugins, extensions, or skills it ships with.
`skills: []` clears only the run's own skills. To keep a call's decisions
independent of the skills installed around it, such as a routing or judging
call, or a call whose inputs must be recorded, set `nativeSkills: false`. The
runtime then offers the run's `skills` and, as far as each adapter can reach,
nothing else. `true` or omitting the option leaves native discovery as the
runtime configures it, and a per-run value replaces the constructor default.

```ts
import { Cligent } from '@sublang/cligent';
import { CodexAdapter } from '@sublang/cligent/adapters/codex';

const judge = new Cligent(new CodexAdapter(), {
  cwd: '/path/to/project',
  nativeSkills: false,
});

for await (const event of judge.run('Pick the better patch')) {
  // ...
}
```

| Adapter | What the switch disables | What stays |
| --- | --- | --- |
| `claude-code` | Parent policy blocks `.claude/skills` and `~/.claude/skills`, including plugins there and their agents, hooks, MCP servers, and commands. Bundled skills and workflows are disabled. The main thread sees the run's `cligent:` skills. | Subagents still list skills from enabled marketplace plugins and managed policy, plus project and user skills where admin policy drops the parent policy. |
| `codex` | Bundled skills and every native `SKILL.md` found before launch, disabled by path. | Skills from account-installed plugins and plugins enabled in user configuration. Codex loads that configuration only without a permission policy. Skills created after launch can still appear. |
| `opencode` | In managed mode, `OPENCODE_DISABLE_EXTERNAL_SKILLS=1` blocks `.claude/skills` and `.agents/skills`. Inline skill paths and URLs replace those from configuration files. | Skill folders in configuration directories such as `~/.config/opencode`, `OPENCODE_CONFIG_DIR`, and each `.opencode`, plus organization or managed skill paths and URLs and the built-in skill. |

With native skills off, Claude also hides its built-in plugin's
`plugin-authoring` skill from subagents. The plugin's other components stay enabled.

The built-in adapters reject a non-boolean value before provider work. Codex
rejects `false` if it cannot read a native skill folder or the disabled paths
would exceed the process-argument limit. OpenCode rejects `false` in external
mode. The switch has no delivery check before the first model turn, and file
tools can still read disabled skills' files.

A resumed session keeps the native skill listings and skill bodies already in
its history, so for an isolated call pass `resume: false`, or resume only a
session every turn of which used `nativeSkills: false`.

`NATIVE_SKILL_SUPPORT` and `getNativeSkillSupport` give, for each adapter,
the `folders` where a skill installed persistently is discovered — `project`
relative to the working directory and `user` relative to your home under the
runtime's default environment — the `reads` lists described below, whether
`disableSupported`, and `notes` on what `nativeSkills: false` leaves, what
else it removes, and which runs reject it. A host that installs skills for a
runtime can read the folder from there instead of hard-coding it.

```ts
import { NATIVE_SKILL_SUPPORT, getNativeSkillSupport } from '@sublang/cligent';

console.log(NATIVE_SKILL_SUPPORT['claude-code'].folders.project); // '.claude/skills'
console.log(getNativeSkillSupport('codex')?.folders.user); // '~/.agents/skills'
console.log(getNativeSkillSupport('codex')?.reads.user); // ['~/.agents/skills', '~/.codex/skills']
console.log(getNativeSkillSupport('opencode')?.disableSupported); // true (managed mode only)
```

A runtime can read more folders than the one a host installs into. `reads`
lists them, written the same way and with the install folder first, so a host
can look for the skills stored for each agent. Cligent does not check whether
they exist. The lists cover only the working directory and your home. They
leave out folders in parent directories or subdirectories of the working
directory, folders elsewhere on the computer, folders moved by an environment
variable or named by configuration, and plugin, synced, and bundled skills.
Some runtimes also load skills nested deeper in a listed folder.

## Session continuity

When an adapter's `done` event includes a `resumeToken`, `Cligent` stores it
and automatically injects it as the `resume` option on the next `run()` call.

```ts
// First run — adapter returns a resumeToken in the done payload.
for await (const event of agent.run('Refactor the auth module')) {
  // ...
}
console.log(agent.resumeToken); // e.g. 'session-abc-123'

// Second run — Cligent auto-injects resume: 'session-abc-123'.
// The agent picks up where it left off.
for await (const event of agent.run('Now add tests for it')) {
  // ...
}

// Override resume behavior per-call via RunOptions:
agent.run('Start fresh', { resume: false }); // force a new session
agent.run('Use this', { resume: 'other-token' }); // explicit token
```

## Token usage

Every `done` event carries `usage.toolUses`, the number of normalized tool calls
Cligent observed. Authentic token accounting is optional at `usage.tokens`.
Absence means the agent exposed no trustworthy report; a present zero is a
measurement, never a placeholder.

```ts
for await (const event of agent.run('Summarize the README')) {
  if (event.type !== 'done') continue;

  const { usage } = event.payload as DonePayload;
  if (!usage.tokens) {
    console.log('token usage unavailable for this turn');
    continue;
  }

  const { input, output } = usage.tokens.totals;
  console.log(input.total, output.total, usage.tokens.coverage);
}
```

`input.total` includes every cache tier, and `output.total` includes reasoning
or thinking. The details are exact subsets:

| Field              | Meaning                                        |
| ------------------ | ---------------------------------------------- |
| `input.uncached`   | input neither read from nor written to cache   |
| `input.cacheRead`  | input served from the prompt cache             |
| `input.cacheWrite` | input written into the prompt cache            |
| `output.visible`   | generated output excluding reasoning           |
| `output.reasoning` | reasoning or thinking included in output total |

```ts
const report = usage.tokens;
if (report?.totals.input.cacheRead !== undefined) {
  console.log(`${report.totals.input.cacheRead} tokens were cache hits`);
}
```

An absent detail is unreported, not zero. When every detail on one side is
present, those details add up exactly to its total. `coverage: 'complete'`
means all model requests caused by this invocation, including subagents, are
represented. `'partial'` means the numbers are exact but the runtime surface
may omit work. A calculation on a partial report covers only reported work
and cannot establish the full run's cost.

### Which rate card applies

A component split still cannot be priced without knowing _what_ was billed at
_which_ rate. `usage.tokens.records` answers that: each entry is one billable
group of the report.

```ts
for (const record of usage.tokens?.records ?? []) {
  console.log(record.model, record.tokens, record.requests, record.cost);
}
```

| Field         | Meaning                                                                                                                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`       | the identifier the agent prices against — **absent when the agent never names it**                                                                                                             |
| `provider`    | the rate-card family reported by the runtime, when available                                                                                                                                   |
| `tokens`      | this group's inclusive totals and exact subsets                                                                                                                                                |
| `requests`    | how many API requests the group covers; `1` means a context-length tier follows from this record's own token counts, more than `1` means it does not, and absent means the count is unreported |
| `cost`        | upstream amount, USD currency, and provenance; never a Cligent calculation                                                                                                                     |
| `pricedUnits` | separately priced non-token quantities such as reported search requests                                                                                                                        |

Records add up to the report totals and every aggregate detail it publishes.
If that identity cannot hold, records are omitted rather than guessed.

`usage.cost` is independent of tokens. Claude Code and OpenCode can report
client-side cost estimates, which Cligent labels `agent-estimate`; that is not
an invoice. Adapter accounting never fills this field from a Cligent calculation.

### What each agent reports

| Agent | Coverage | Records | Direct cost | Important limitation |
| --- | --- | --- | --- | --- |
| `claude-code` | Complete | Per model | Agent estimate | Request count and cache-write TTL are unavailable. |
| `codex` | Partial | Per turn when the effective model is observed | None | Exec omits descendant threads and often the effective model. |
| `opencode` | Complete with tested live-server proof and a settled, attributable task tree. Partial for an attributable subset. Unavailable without a proven run-owned prompt boundary. | Per request | Agent estimate | Reused task sessions, retries, overflow replay, unproved internal prompts, and unsettled background work can prevent complete coverage. The estimate uses OpenCode's price catalog. |

Token records are enough to calculate ordinary text-token list price only when
the model, request tier, cache details, and service-specific modifiers are all
known. Tool fees, cache storage time, subscriptions, account credits, regions,
modalities, and rate changes can still prevent an exact invoice calculation.

### Codex resume accounting diagnostics

Codex's exec stream reports cumulative root-thread counters. Cligent retains
the previous snapshot on the adapter and subtracts it to report one invocation.
A new adapter resuming an existing thread has no such baseline: its first
valid native usage snapshot omits tokens and establishes a baseline for the next turn.

If execution was requested and a run ends without native terminal usage
(for example, after an interrupt), Cligent discards the old baseline.
Failures before execution was requested preserve it. The next valid resumed
snapshot after a discard omits tokens and establishes a new baseline. This
prevents unobserved work from the interrupted run being charged to a later
invocation. Tool counts remain independently available.

Each native completion or failure emits `codex:usage` before `done`. Its payload
contains `status`, an exact `reason`, `resumed`, the known `threadId`, and available
numerically valid `snapshot`, `baseline`, and `delta` counters. Reasons include missing or
invalid usage, missing baseline, changed counter shape, decreased counters, and
invalid token subsets. These diagnostics preserve absent optional counters and
exclude raw provider payloads. A diagnostic delta can fail subset validation;
only `status: 'reported'` confirms a valid token report. Capture diagnostics alongside `done` when investigating
missing tokens; a successful turn alone does not prove attributable usage.

The [resume accounting investigation](https://github.com/sublang-ai/cligent/pull/51) documents the
reproduction and the limits of the original dogfooding evidence.

### Optional cost estimates

Use `estimateCost` after a run when an approximate text-token cost is useful.
It returns a separate result and leaves runtime-reported `usage.cost` unchanged.
No pricing request happens during adapter execution.

```ts
import { estimateCost, getDefaultPricingCachePath } from '@sublang/cligent';

// Supply authoritative USD rates per million tokens; this bypasses all I/O.
const custom = await estimateCost(usage, {
  prices: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
});

// Otherwise select the models.dev identities for your billing route.
// This Codex example supplies both because native usage often omits them.
const estimate = await estimateCost(usage, {
  provider: 'openai',
  model: 'gpt-6-luna',
});

if (estimate.status === 'estimated') {
  console.log(estimate.amount, estimate.currency, estimate.coverage);
  console.log(estimate.source, estimate.records, estimate.assumptions);
} else {
  console.log(estimate.reason, estimate.message);
}

console.log(getDefaultPricingCachePath()); // Delete this file to refresh next time.
```

Without caller prices, native model/provider records select exact entries from
[models.dev](https://models.dev). The `model` option fills only missing model
identity. `provider` explicitly selects the catalog provider for every record.
Both choices are reported as assumptions. Lookups use exact catalog keys.
Claude Code often omits its provider. Supply the provider matching your
billing route, such as `provider: 'anthropic'` for direct Anthropic rates or
`provider: 'google'` for Google rates on an OpenCode run.
One supplied `prices` card applies uniformly across models while preserving known
per-record token details and ignores the catalog-only `model`, `provider`,
`cachePath`, and `timeoutMs` options.

Catalog prices are cached on disk for 24 hours. A missing or expired cache
triggers retrieval; deleting it forces retrieval on the next catalog-based call.
If refresh fails, a valid older snapshot can still be used with `source.stale`
and its original `fetchedAt`. Without usable prices, the result is `unavailable`.
You can override `cachePath` and the retrieval `timeoutMs` (default 5,000).
`getDefaultPricingCachePath()` identifies the platform's Cligent cache file and
can throw if the operating system cannot resolve its location. Catch that error
when calling the accessor directly; `estimateCost` returns `catalog-unavailable`
for the same failure. An explicit `cachePath` avoids default-path lookup.

Estimates preserve complete or partial token coverage and return the exact rates
used for reproducibility. Cache and reasoning subsets replace ordinary rates
without being counted twice. Positive reported cache quantities require their
own rates; missing cache quantities are priced at ordinary input rates with a
disclosed assumption. A distinct reasoning price needs a reported reasoning count.
Context tiers use each record's input only when it represents exactly one request;
aggregated or unknown request counts use standard prices with an assumption.

These are text-token estimates at the selected rates, not actual charges.
Catalog calculations assume standard service mode. Subscriptions, tool fees,
regional rates, fast/priority modes, and other adjustments require caller choices
or are outside this calculation. Missing tokens or unknown model prices remain
unavailable; a partial report remains partial.

## Permissions

> Assumes imports from [Quick start](#quick-start).

Control what the agent is allowed to do with `PermissionPolicy`:

```ts
import { Cligent } from '@sublang/cligent';
import type { PermissionPolicy } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
import { CodexAdapter } from '@sublang/cligent/adapters/codex';

// PermissionPolicy controls approval posture, broad capabilities, and
// additional workspace-relative writable paths.
//
// mode accepts 'auto' | 'bypass'.
// fileWrite / shellExecute / networkAccess each accept
// 'allow' | 'ask' | 'deny' (default: 'ask' when a policy is provided).
// writablePaths grants extra writable workspace subpaths where the adapter
// has a filesystem sandbox, or is satisfied by ambient workspace access
// otherwise. It is not a command allowlist or network grant.
//
// Adapters translate these to vendor-specific controls:
//   Claude Code  → SDK permissionMode, plus a canUseTool callback
//                  for mixed allow/deny policies. Auto mode disables
//                  background tasks when delegation is available.
//   Codex        → default_permissions + approval_policy
//                  (+ SDK config.approvals_reviewer for mode: 'auto')
//                  (+ generated profile rules for writablePaths)
//                  (lossy: networkAccess 'allow' grants network only when
//                   the policy selects :danger-full-access)
//   OpenCode     → permission map
const permissions: PermissionPolicy = {
  fileWrite: 'ask', // prompt the user before creating or modifying files
  shellExecute: 'deny', // block all shell command execution
  networkAccess: 'allow', // allow HTTP requests without prompting
};

// For a Codex-backed agent that should keep protected auto-mode but still
// run git commands that write metadata, grant the .git subtree explicitly.
const codexGitPermissions: PermissionPolicy = {
  mode: 'auto',
  writablePaths: ['.git'],
};

const codexAgent = new Cligent(new CodexAdapter(), {
  model: 'gpt-6.1-sol',
  permissions: codexGitPermissions,
});

// Set permissions as defaults, or override per-call.
const agent = new Cligent(new ClaudeCodeAdapter(), {
  model: 'claude-opus-5-5',
  permissions,
});

for await (const event of agent.run('Refactor auth module')) {
  // ...
}

// Per-call permissions are merged by field with constructor defaults, except
// writablePaths arrays replace the default array rather than merging items.
// This keeps mode: 'auto' but replaces ['.git'] with ['dist'] for this run.
for await (const event of codexAgent.run('Build release artifacts', {
  permissions: { writablePaths: ['dist'] },
})) {
  // ...
}
```

OpenCode `mode: 'auto'` preserves configured permission rules and answers only
the asks that survive them. After a successful automated `once` reply, the
event stream includes an `opencode:permission_decision` audit event with the
native request, permission scope, and tool correlation. It remains distinct
from live `approval_request` events. Legacy `permission_request` is historical telemetry from a request the adapter declined; it is not answerable.

OpenCode does not support explicit `allowedTools` or `disallowedTools`,
including empty arrays. In OpenCode 1.18.33 the prompt `tools` field is merged
into persistent session permission rules rather than applied as an independent
per-call tool registry; an enabled tool can therefore override a native or
explicit deny and affect later resumed calls. Cligent rejects either option
before loading the OpenCode SDK. Omit both options or choose an adapter with
exact tool filtering.

OpenCode also rejects an explicit `maxTurns`, including zero, before loading
the SDK. OpenCode 1.18.33 exposes turn ceilings only through persistent agent
configuration, not an exact per-run control, so Cligent neither leaves a
requested limit silently unenforced nor mutates shared agent state. Omit
`maxTurns` or choose an adapter with an exact per-run turn limit.

### Live host tool approvals

Pass `approvalHandler` to one `run()` call when your application can present a
native tool request and return the user's decision. The callback is not a
constructor default, saved permission policy, or setting carried into the next
resumed turn. Claude and OpenCode's current pending-permission transport
support this route. Codex's exec SDK ignores the handler and continues its
ordinary work.

```ts
import type { ApprovalHandler } from '@sublang/cligent';

// requestApproval is your host's UI/broker: show native tool/input/details,
// render only request.choices, and close the prompt when signal aborts.
const approvalHandler: ApprovalHandler = (request, { signal }) =>
  requestApproval(request, { signal });

for await (const event of agent.run('Perform the requested change', {
  approvalHandler,
})) {
  // Persist approval_request and approval_response with other visible events.
  // Only tool results establish whether an allowed action actually executed.
}
```

`ApprovalRequest` has an opaque invocation-specific `id`, native `agent`,
`sessionId`, `toolUseId`, `toolName`, detached `input`, optional native `details`
and `reason`, exact supported `choices`, and epoch-millisecond `createdAt` and
`expiresAt`. Display the actual action scope, including paths, diffs, native
permission patterns, or other details when supplied. Treat native descriptions
as untrusted display content and default the decision UI to denial, without an
automatic Allow selection or a one-key approval shortcut.

The only decisions are `allow_once` and `deny`; a provider that cannot express a
unique one-time grant offers only denial. Native allows, hard denials, automatic
permission modes, and caller-admitted MCP tools keep their existing precedence.
The callback receives only an unresolved native ask. An `ask` policy is not a
promise that every tool invokes your callback, and an allowance cannot override
native policy or isolation.

Every admitted ask emits `approval_request` with the complete request as its
payload. Its single `approval_response` carries `requestId`, `decision`, and
`source` (`host`, `timeout`, `cancelled`, or `error`). The ten-minute deadline,
caller/native cancellation, invocation teardown, malformed answer, and handler
failure all deny unresolved requests. Late answers have no effect. Timeout or
cancellation aborts the handler's context signal so the host can remove stale
controls. A callback rejection is recorded as `error`; exception names do not
confer a different permission outcome.

Capability discovery returns optional `capabilities.approvals`, using
`supported`, `unsupported` with code `unsupported-transport`, or `unknown`.
Absent facts from a custom adapter are unknown. These facts describe transport
support, not native authorization, account readiness, or automatic human consent.
The callback is independent of tool and application names, so a native consent
tool can use the same route as any other unresolved tool permission.
Structured questions such as Claude `AskUserQuestion`, MCP form or URL
elicitation, and persistent “always allow” grants are outside this boolean
tool-decision API. A later prompt cannot answer a native callback already
waiting inside the current call; those interactions need their own typed
response transport. Operating-system and controlling-application grants must
be completed in the system that owns them.

OpenCode refuses unsupported questions only after proving ownership: a root
question must link to the exact prompt identifier dispatched by that call;
explicitly owned descendants can also be declined on its managed server.
Shared external-server descendants lack an authoritative per-prompt link and
remain untouched, as do root questions after an internally inserted prompt
without a proven link to the dispatched prompt. Unproved and unrelated asks
receive no answer. These runs retain normal inactivity recovery and caller
cancellation. The inactivity limit is not an absolute question deadline: real
session activity can extend it; global server heartbeats cannot. No question
is converted into an allow-once decision or answered with invented text.

## Parallel execution

Run multiple `Cligent` instances side-by-side with `Cligent.parallel`:

```ts
import { Cligent } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
import { CodexAdapter } from '@sublang/cligent/adapters/codex';

const coder = new Cligent(new ClaudeCodeAdapter(), {
  role: 'coder',
  model: 'claude-opus-5-5',
});
const reviewer = new Cligent(new CodexAdapter(), {
  role: 'reviewer',
  model: 'gpt-6.1-sol',
});

// Cligent.parallel(tasks) → AsyncGenerator<CligentEvent>
// Each task's run() is fully hardened (error isolation, abort, exactly-one-done).
// Events are interleaved as they arrive. Use event.agent to identify the
// backend and event.role to identify the task.
for await (const event of Cligent.parallel([
  { agent: coder, prompt: 'Write unit tests' },
  { agent: reviewer, prompt: 'Review the auth module' },
])) {
  console.log(`[${event.role}/${event.agent}] ${event.type}`);
}
```

Each task can have its own `abortSignal` via `overrides`. A shared signal
aborts all tasks; per-task signals abort only that task.

### Low-level parallel (runParallel)

For adapter-level parallel execution without `Cligent` wrapping, use `runParallel`:

```ts
import { runParallel } from '@sublang/cligent';

for await (const event of runParallel([
  {
    adapter: new ClaudeCodeAdapter(),
    prompt: 'Write unit tests',
    options: { model: 'claude-opus-5-5', effort: 'ultracode' },
  },
  {
    adapter: new CodexAdapter(),
    prompt: 'Write integration tests',
    options: { model: 'gpt-6.1-sol', effort: 'ultra' },
  },
])) {
  console.log(`[${event.agent}] ${event.type}`);
}
```

## Abort

> Assumes imports from [Quick start](#quick-start).

Cancel a running agent with a standard `AbortController`:

```ts
// Pass an AbortSignal via RunOptions for cooperative cancellation.
const ac = new AbortController();
setTimeout(() => ac.abort(), 30_000); // cancel after 30 s

for await (const event of agent.run('Fix the login bug', {
  abortSignal: ac.signal,
})) {
  // On abort the generator emits a final 'done' event with
  // status 'interrupted', then ends.
}
```

## Event types

`Cligent.run()` yields `CligentEvent` values, which extend `AgentEvent` with an optional `role` field. Every event carries a typed `payload`:

- `type` — discriminant tag (see table below, or a namespaced string like `'codex:file_change'`)
- `agent` — the emitting adapter's name (`'claude-code'`, `'codex'`, `'opencode'`, or a custom name)
- `role` — task-level identity from `CligentOptions.role` (undefined when not set)
- `timestamp` — Unix epoch milliseconds
- `sessionId` — groups all events within one `run()` call

| Type | Payload | Description |
| --- | --- | --- |
| `init` | `model`, `reportedModel?`, `cwd`, `tools`, `capabilities?`, `fastMode?` | Session started. `reportedModel` and fast-mode state appear when reported. |
| `text` | `content` | Complete text response |
| `text_delta` | `delta` | Streaming text chunk |
| `media` | `mimeType`, `source`, `name?`, `toolUseId?` | Native media bytes or a resource URI |
| `thinking` | `summary` | Agent reasoning |
| `tool_use` | `toolName`, `toolUseId`, `input` | Tool invocation |
| `tool_result` | `toolUseId`, `status`, `output` | Tool outcome |
| `permission_request` | `toolName`, `toolUseId`, `input`, `reason?` | Historical fail-closed permission telemetry |
| `approval_request` | complete `ApprovalRequest` | Live native tool ask being handled by this call's host callback |
| `approval_response` | `requestId`, `decision`, `source` | Host decision or fail-closed lifecycle outcome |
| `opencode:permission_decision` | `requestId`, `permission`, `patterns`, `toolUseId`, `decision`, `automated`, `input`, `reason?` | Successful OpenCode auto approval audit |
| `codex:usage` | `status`, `reason`, `resumed`, `threadId?`, `snapshot?`, `baseline?`, `delta?` | Native terminal token-accounting decision |
| `error` | `code?`, `message`, `recoverable`, `outsideFailure?` | Diagnostic for this occurrence. The run may still succeed. |
| `done` | `status`, `result?`, `resumeToken?`, `usage`, `durationMs`, `fastMode?`, `outsideFailure?` | Final event. Only an error terminal can carry `outsideFailure`. Claude may report fast-mode state and response speed. |

### Outside failures

Use `done.payload.outsideFailure` to decide how to handle a failed run.
The Captain and player results in tmux-play copy this terminal value even if an earlier `error` reported a different cause.
The exported `OutsideFailure` type has three possible kinds.

- `rate_limit` means a quota or request limit was reached. When present, `retryAtMs` is the provider's reset or retry instant in Unix epoch milliseconds.
- `unavailable` indicates a provider outage or a failed connection to the provider or an external runtime.
- `authentication` indicates a credential or sign-in problem.

An absent value means the adapter could not establish an outside cause.
For example, the current Codex stream reports failures as text, so even a message quoting a reset time leaves the field absent.
Cligent never waits, retries or resumes in response to this information.
The host decides what to do next, taking into account any work that may already have taken effect.
