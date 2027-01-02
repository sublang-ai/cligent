<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# tmux-play

`tmux-play` is a reference application built on the `@sublang/cligent`
SDK. The Boss (you, the human) chats with a Captain agent in the left
pane; the Captain coordinates per-player `Cligent` instances whose
output streams into read-only panes on the right.

Install Cligent and the SDKs for the adapters you want to use in the same
global npm prefix. This example installs the Codex SDK.

```bash
npm install -g --include=optional @sublang/cligent @openai/codex-sdk@0.159.1
tmux-play                                 # discover or create config
```

If you are upgrading an existing global install, add the SDKs used by your
config to that installation's prefix. The tested Claude SDK is
`@anthropic-ai/claude-agent-sdk@0.3.325`. For OpenCode, install
`@opencode-ai/sdk@1.18.33` in the same prefix and make the tested
`opencode-ai@1.18.33` CLI available as `opencode` on `PATH`. For a project-local
installation or a pnpm global group, keep the SDKs in the project or group that
runs Cligent. See the [installation guide](guide.md#install) for supported
versions and host application dependencies.

Requirements:

- [`tmux`](https://github.com/tmux/tmux/wiki/Installing) 3.3 or newer.
- [`glow`](https://github.com/charmbracelet/glow#installation) — Markdown renderer used by the in-pane output pipeline; the launcher fails fast if it is missing.
- Node.js 18.3.0 or newer and a version that satisfies each selected SDK. The
  tested Claude SDK requires Node.js 18.14.0 or newer.
- A supported host with the native platform packages for Claude or Codex, if
  selected. Keep optional dependencies enabled for those SDKs.
- Provider credentials and access to the model each role uses. The provider
  checks authentication and model access when a role runs.

The launcher checks runtime readiness before creating the session. It reports
each unavailable adapter, the configured roles that use it, the config path,
and the applicable repair. Run any displayed commands as written so they target
the active Cligent installation, then rerun `tmux-play`. For a Node mismatch,
use the reported Node range. For a host-owned runtime, follow the host repair
guidance.

tmux-play YAML accepts the three built-in adapter names `claude`, `codex`,
and `opencode`. Library consumers can still pass a custom `AgentAdapter`
to `Cligent` or register it in an `AdapterRegistry` for `runAgent()`.

## Config

Discovery order:

1. `tmux-play.config.yaml` in the cwd.
2. `${XDG_CONFIG_HOME:-~/.config}/tmux-play/config.yaml`.

If neither file exists and `--config` is not set, `tmux-play` creates the
home config with the default `fanout` Captain and one player per usable
adapter, up to two players, in the order `claude`, `codex`, `opencode`.
The Captain uses the first adapter in that roster. The launcher prints the
config path and the selected adapters, then continues. With no usable runtime,
it reports each adapter's fault and applicable repair guidance, then exits
without creating a config. Installing another runtime leaves the roster as
written, and a cwd config takes precedence over the home file. Use
`tmux-play --config ./tmux-play.config.yaml` to launch with a specific YAML file
and skip discovery and auto-creation.

An unsupported adapter name fails validation on the Captain or player field
that names it. To update an older config, choose a supported adapter and
review that role's model, effort, and permissions for the new runtime. Start
a fresh backend session when switching runtimes.

When an older home config is loaded through fallback discovery, `tmux-play`
adds only missing safe defaults to that home YAML: `theme: auto`, resolved
layout defaults, `captain.options: {}`, and the notification defaults shown
below. It preserves existing values and does not add model, instruction,
permissions, `fastMode`, `subagentModel`, `subagentEffort`, `skills`, or an
`effort` default to old files.

Legacy cwd configs named `tmux-play.config.mjs`, `tmux-play.config.js`, or
`tmux-play.config.json` are ignored; when one is present without a cwd YAML
config, `tmux-play` prints a warning to rename or convert it.

Install both the Claude and Codex SDKs to use this configuration.

```yaml
theme: auto
notifications:
  player_finished: bell
  turn_finished: desktop
captain:
  from: '@sublang/cligent/captains/fanout'
  adapter: claude
  model: claude-fable-5-2
  effort: xhigh
  instruction: Coordinate the players and answer the Boss.
  permissions:
    mode: auto
  options: {}
players:
  - id: claude
    adapter: claude
    model: claude-fable-5-2
    effort: xhigh
    permissions:
      mode: auto
  - id: codex
    adapter: codex
    model: gpt-6-astra
    effort: xhigh
    permissions:
      mode: auto
```

The top-level `theme` field selects the Catppuccin flavor applied to the
session chrome (status bar, pane-border row, accent colors). Accepted
values are `mocha` (dark terminals), `latte` (light terminals), and
`auto` (default; the launcher probes the terminal's background color
via an OSC 11 query and falls back to Mocha when the terminal does not
answer — run `tmux-play --theme-diagnostics` to see how the flavor was
resolved). A managed launch prepared for later native attachment performs the
same probe before writing its snapshot; a public `attach: false` launch does
not probe and uses the fallback unless a concrete flavor is set. The presenter
inside each pane uses the same resolved flavor for speaker prefixes,
status lines, and tool lifecycle, so the `boss>` prompt and per-player
text stay readable on the host terminal's background.

The optional top-level `notifications` map accepts only these record keys:
`player_finished`, `turn_finished`, and `turn_aborted`. Each key accepts one
sink: `off`, `bell`, or `desktop`. Omitting the block disables
notifications. The generated home config plays a sound cue after every player
finishes without writing terminal BEL (`\x07`) or requesting desktop badging,
and sends a desktop notification when the full Boss turn finishes. On macOS,
turn completion also writes one terminal BEL (`\x07`) so tmux can forward the
turn-completion bell to the outer terminal for Dock/badge handling; users with
audible bell enabled may hear a terminal or system bell. Other desktop
notification events do not write terminal BEL or notification escape bytes.
`turn_aborted` is off by default; when enabled, user cancellations such as ESC,
SIGHUP, SIGINT, SIGTERM, EOF, and runtime disposal stay silent. Sound cues are
best-effort: Hero via `afplay` on macOS, the freedesktop `complete` cue on
Linux, the Windows generic notification sound on Windows, and no-op elsewhere.
Desktop notifications are best-effort: `osascript` on macOS, `notify-send` on
Linux, and no-op elsewhere.

The generated config gives the Captain and every player `permissions: { mode: auto }`.
See [Permissions](#permissions) for each adapter's behavior.

- Player IDs match `^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*$`, are unique, and may not be `captain`. Dot-delimited IDs such as `dev.coder` provide namespacing. Multiple players may share an adapter or model; `players: []` selects the Boss/Captain-only form.
- `subagentModel` and `subagentEffort` are accepted on `claude` and `codex` Captain and player entries; see [Subagent model and effort](#subagent-model-and-effort).
- `skills` is accepted at the top level and on the Captain and each player; see [Skills](#skills).
- `captain.from` is a local path (`./captains/router.mjs`) or a package subpath. The runtime owns every `Cligent`; the Captain just orchestrates.
- `captain.options` is opaque to the runtime and forwarded to the factory. The built-in `fanout` captain accepts no options — YAML keys under `captain.options` are forwarded but inert. Each player's full `finalText` is included in the summary prompt verbatim; the Captain instruction ("do not copy raw player logs wholesale") is the soft check, and cligent imposes no hard cap on player output length. Workloads that need a cap should wrap the fanout captain or write a custom one.

### Effort

The Captain and each player accept an optional `effort` value. The selected
`adapter` determines the accepted vocabulary; provider-native terms are kept
intact instead of being treated as cross-provider aliases.

```yaml
captain:
  from: '@sublang/cligent/captains/fanout'
  adapter: claude
  effort: ultracode
  options: {}
players:
  - id: coder
    adapter: codex
    effort: ultra
```

| Adapter    | Accepted values                                                 | Provider transport and qualifications                                                                                                                                                                                                                                                                                            |
| ---------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claude`   | `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultracode` | Portable values set SDK `effort`. `minimal` maps to `low`. The `ultracode` shorthand selects `xhigh` and enables workflows. An independent boolean `ultracode` overrides that choice. Ordinary effort alone preserves the native workflow setting. |
| `codex`    | `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`     | `minimal` through `xhigh` use SDK thread `modelReasoningEffort`. `max` and `ultra` pass through unchanged as constructor `config.model_reasoning_effort`, leaving the thread field unset.                                                                                                                                        |
| `opencode` | `minimal`, `low`, `medium`, `high`, `xhigh`, `max`              | The value maps to the v2 prompt body's `variant`: the one the model advertises in the server's provider catalog, else its nearest advertised effort variant, the higher on a tie. A model listed without effort variants, or an omitted or malformed model, gets no effort override.                                             |

When the catalog cannot be read within 10 seconds or does not list the model,
OpenCode falls back to these provider-specific prompt variants, and any other
provider gets no effort override:

| `effort`  | Anthropic | OpenAI    | Google |
| --------- | --------- | --------- | ------ |
| `minimal` | `high`    | `minimal` | `low`  |
| `low`     | `high`    | `low`     | `low`  |
| `medium`  | `high`    | `medium`  | `low`  |
| `high`    | `high`    | `high`    | `high` |
| `xhigh`   | `max`     | `xhigh`   | `high` |
| `max`     | `max`     | `xhigh`   | `high` |

Omitting `effort` sets no provider effort, orchestration, or variant
override and leaves the applicable adapter, model, account, runtime, and user
configuration defaults in control. A value accepted here means cligent knows
how to transport or map it; it does not guarantee that the selected model,
account, or installed agent version makes it available. Backend rejection is
reported through the adapter's normal error path without silently choosing a
different value.

`ultracode` and `ultra` may increase token use, latency, cost, concurrency,
and tool activity because they enable provider-native delegation. Selecting
either one does not change the independently configured `permissions` block.

The loader validates `captain.effort` and every `players[N].effort` before the
runtime starts. An unsupported value fails startup with an error naming the
offending path, adapter, and that adapter's allowed values. Claude rejects
`ultra`, Codex rejects `ultracode`, and OpenCode rejects both.

### Fast mode

The Captain and each player may request fast serving independently of
`effort`. Only Claude and Codex accept the optional boolean `fastMode` key:

```yaml
captain:
  from: '@sublang/cligent/captains/fanout'
  adapter: claude
  fastMode: true
  options: {}
players:
  - id: coder
    adapter: codex
    fastMode: false
```

| Adapter                      | Request                                                         | Authentic observation                                                                                                |
| ---------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `claude`                     | `true` requests fast serving; `false` requests standard/off     | Optional state and disabled reason on initialization and completion; optional completed-response speed on completion |
| `codex`                      | `true` requests fast serving; `false` requests the default tier | None; the public SDK exposes no effective-tier event                                                                 |
| `opencode`                   | Rejected when present, including `false`                        | None                                                                                                                 |

Omission adds no override and leaves the provider default in control. The
loader retains explicit `false` and validates the value against its adapter
before runtime startup, naming the offending Captain or player path on error.
The generated home config always omits `fastMode`, so first-run configuration
never opts into an account-dependent paid serving mode. Request support does
not guarantee availability for a selected model, account, provider, policy,
network, or installed runtime.

### Subagent model and effort

Claude and Codex Captain and player entries accept optional `subagentModel`
and `subagentEffort` tuning, separately from the role's own model and effort:

```yaml
captain:
  from: '@sublang/cligent/captains/fanout'
  adapter: claude
  model: claude-opus-5-5
  subagentModel: claude-haiku-4-5
  subagentEffort: medium
  options: {}
players:
  - id: claude
    adapter: claude
    subagentModel: inherit
```

When you name a `subagentModel`, Cligent tells the Claude or Codex role that
you consider the named model cheaper per token than the role's own model.
With `inherit`, the delegation instructions omit that price comparison.

| Adapter                               | `subagentModel`                                                                                                                               | `subagentEffort`                                                                              |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `claude`                              | The model ID or alias every subagent the role starts runs on, or `inherit` for the role's own; the role is also told to delegate deliberately | One of `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; omitted, the role chooses per task |
| `codex` | A named model or `inherit`; native default plus explicit spawn guidance on every tuned call, including resume | `minimal`, `low`, `medium`, `high`, `xhigh`, or `max`; omitted, native/player selection |
| `opencode` | Rejected when present | Rejected when present |

`subagentModel` must be a string with a non-whitespace character.
`subagentEffort` requires `subagentModel` on the same role and is never
`ultracode` for Claude or `ultra` for Codex. With Claude tuning, the built-in `general-purpose`, which a
subagent an Agent call starts without a type runs as, is replaced: at the pinned effort, or
at `medium` when the role chooses. The built-in `Explore` and `Plan` keep their
own definitions, read-only tools included. A pinned effort is also the default
for `Explore`, `Plan` and the agents the Workflow tool starts. An effort that an
Agent call or Workflow script call names, the effort in the definition of an
agent type a Workflow script call names, the effort of a spawning subagent or
of the current turn, and a `CLAUDE_CODE_EFFORT_LEVEL` you set come first.
Claude Code then lowers any subagent effort to what the subagent's model
supports and to the lowest maximum effort that user, project, managed or
organization settings set. With
`subagentEffort` omitted, Cligent sets no effort for these agents. The loader
checks both options against the role's adapter before runtime startup and names the offending
Captain or player path and adapter on error.
On the direct Anthropic and OpenAI services the generated home config pins
the primary models shown in the [first config example](#config). It names no
`subagentModel` or `subagentEffort`, so a role's subagents follow the runtime's
own defaults and the role receives no delegation instructions until you set
`subagentModel`. On Claude, a subagent then runs at the role's own effort,
`xhigh` in the generated config, unless its definition sets another. A home
config written by an earlier release keeps the `subagentModel` lines it has.
To return to the runtime's defaults, remove them together with any
`subagentEffort` on the same role.
Claude cloud or custom routes in the environment or user settings keep their
model selection. Codex reads the provider and endpoint from its user config.
Codex sends `agents.default_subagent_model` with the selected model, using the
known parent model for `inherit`, or omitting it when unknown. A pinned effort
uses `agents.default_subagent_reasoning_effort`. Each tuned call asks the player to use the selected settings when delegating,
choose the history its task needs, and follow the spawn tool’s supported
options. Explicit spawn choices and custom role overrides retain their
native precedence. Omitted tuning preserves native enablement and defaults.


### Legacy `reasoningEffort` compatibility

During the compatibility period, every discovered home config, cwd config, or
explicit `--config` YAML can still use direct `captain.reasoningEffort` and
`players[N].reasoningEffort` keys. The loader accepts their values in memory
only after the complete document validates, then makes a bounded best-effort
attempt to change those exact parsed key tokens to `effort`. Other occurrences,
including comments, instructions, and opaque `captain.options`, are not changed.

If one Captain or player contains both names (even with equal values), if a
legacy value is invalid for that object's adapter, or if any other part of the
document is invalid, loading fails without writing and preserves the source
byte-for-byte.

If the source no longer matches what was validated, or any read, temporary
write, or replacement step fails, tmux-play skips the disk update and continues
with the validated in-memory `effort`. The launcher warns with the config path
and affected fields and asks you to rename the key manually. An observed newer
source is not overwritten.

This is a small upgrade convenience, not a lossless migration contract. A
successful attempt changes only the direct key tokens, but users should not
rely on preservation of symlink targets, permission metadata, or every
concurrent-writer race. Rename the keys manually when those properties matter.

### Permissions

Captain and each player accept an optional `permissions` block that tmux-play
retains as a runtime-held call default and supplies at the `Cligent.run()`
boundary, where it reaches the adapter's SDK knobs. The runtime-owned
`Cligent` itself carries no permission default, so a complete per-call
`settings` replacement can omit the YAML policy rather than inherit it.
The field is typed; arbitrary adapter-specific knobs are not
settable from YAML.

```yaml
captain:
  from: '@sublang/cligent/captains/fanout'
  adapter: claude
  options: {}
  permissions:
    mode: auto
players:
  - id: dev.coder
    adapter: codex
    instruction: Implement the requested change.
    permissions:
      mode: auto
      writablePaths:
        - .git # allow git metadata writes under mode: auto
  - id: dev.reviewer
    adapter: claude
    instruction: Review the proposed approach and report risks.
    permissions:
      fileWrite: ask # per-capability levels
      shellExecute: deny
      networkAccess: deny
  - id: dev.researcher
    adapter: opencode
    instruction: Research the question and summarize relevant sources.
    permissions:
      mode: auto
      fileWrite: deny
      shellExecute: deny
```

- `mode: auto` selects the adapter's native automation posture. Claude uses
  `permissionMode: auto`, which still blocks high-risk actions and falls back
  to prompts after repeated denies. When a Claude role has the Agent tool, Cligent
  disables background tasks for the run so Claude waits for new subagents.
  This also disables background Bash and PowerShell commands, even when the
  role omits `subagentModel`. Codex uses `on-request` with `auto_review`
  and defaults to the `:workspace` profile when capability fields are absent.
  OpenCode keeps its configured rules and answers asks that survive rule
  evaluation `once` without a human. OpenCode labels that behavior dangerous.
  Explicit capability fields compose with OpenCode auto, and omitted fields
  leave provider and user rules in effect.
- `mode: bypass` selects unchecked bypass on Claude and Codex. OpenCode
  rejects it because its SDK/server path has no unchecked-bypass control.
- A policy with no `mode` derives its posture from `fileWrite`,
  `shellExecute`, and `networkAccess`. Each field accepts `allow`, `ask`, or
  `deny`. An empty policy still selects the adapter's mapping for a supplied
  policy.
- `writablePaths` lists additional workspace-relative paths that should be
  writable for the run. Use `writablePaths: ['.git']` when a Codex player
  running with `mode: auto` needs git metadata writes such as `git add` or
  `git commit`; the `.git` directory entry covers `.git/index`,
  `.git/objects`, `.git/refs`, and the rest of that subtree. The field does
  not approve commands or grant network access. Claude and OpenCode report
  these paths as ambient, with no additional sandbox enforcement.
- `writablePaths` entries must stay inside the workspace. Valid examples
  include `.git`, `.git/objects`, and `generated/cache`; invalid examples
  include `.`, `./`, absolute paths, paths containing `..`, globs such as
  `.git/**`, and shell expansions.
- Omitting `permissions` leaves the adapter on its SDK default.

### Skills

The optional top-level `skills` list names [Agent Skills](https://agentskills.io/specification)
directories, or the `SKILL.md` file each holds, that the Captain and every
player receive on each call. A role's own `skills` replaces the top-level list
for that role, and `skills: []` gives the role none.

```yaml
skills:
  - ./skills/review # relative to this config file
captain:
  from: '@sublang/cligent/captains/fanout'
  adapter: claude
  options: {}
players:
  - id: claude
    adapter: claude # inherits ./skills/review
  - id: codex
    adapter: codex
    skills:
      - ./skills/review
      - /opt/team-skills/release/SKILL.md
  - id: opencode
    adapter: opencode
    skills: [] # no skills for this role
```

- Supply your own skill directories at the example paths before running this
  config. Each `SKILL.md` needs a `name` matching its directory and a
  `description` in its frontmatter.
- The loader resolves each relative entry against the config file's
  directory, as it does a local `captain.from`; absolute entries stay as
  written, and the snapshot stores every entry as an absolute path.
- Each list must be an array of non-blank strings without NUL; anything else
  fails loading with the `skills`, `captain.skills`, or `players[i].skills`
  path.
- Each adapter validates the skills and prepares a private copy for the run.
  Claude uses a local plugin, Codex uses its home plugin cache, and managed
  OpenCode uses inline skill paths. The adapter cleans up its copy after the
  run. `SKILL_SUPPORT` from `@sublang/cligent` describes the carriers and their
  limits, including OpenCode's refusal of nonempty skill lists on an external
  server.
- A Claude Captain control call with an explicit `allowedTools` list receives
  the supplied skills only if the list includes `Skill`.
- The generated and migrated home configs never add `skills`.
- The config has no `nativeSkills` key; a Captain turns a runtime's own skill
  discovery off for one call through its [call settings](#custom-captains).
- `createTmuxPlayRuntime` from `@sublang/cligent/tmux-play` accepts the same
  top-level and role `skills`, with the same list validation. Relative entries
  pass through unchanged and resolve against the
  runtime's `cwd`. The factory copies each list when it is called, so
  changing those arrays afterwards changes no role's skills.

## Layout

Boss/Captain occupies the left pane; the visible players fill the right in
order. Sessions start on a 174×49 grid. The visible columns derive from the
_visible_ player set (see `layout.initialVisible` below), not the full
roster: an empty roster uses one full-width Boss/Captain column, one visible
player uses two columns, and two or more use three. The first player column
holds `ceil(visibleCount / 2)` players from top to bottom.

The optional top-level `layout` block tunes the window grid, the per-column
weights, and which players are visible at startup:

```yaml
layout:
  window:
    columns: 174 # initial cell grid (default 174 × 49)
    rows: 49
  multiPlayerColumnWeights: [1, 1, 1] # Boss + 2 player columns (3-column shape)
  singlePlayerColumnWeights: [1, 1] # Boss + 1 player column (2-column shape)
  initialVisible: # panes shown at startup (default: all, in order)
    - claude
    - codex
```

- `window.columns` / `window.rows` set the initial tmux grid (default
  `174 × 49`); each defaults independently when only one is supplied.
- `singlePlayerColumnWeights` (length 2) and `multiPlayerColumnWeights`
  (length 3) are the canonical per-column weights, selected by the visible
  column shape. A non-rightmost column `i` takes `floor(W * w_i / sum(w))`
  cells of a `W`-cell window; the rightmost column absorbs the remainder.
  Weights are positive integers — scale a fractional ratio yourself (write
  `[1, 3]` for a `0.5 : 1.5` split). Defaults are `[1, 1]` and `[1, 1, 1]`.
- `columnWeights` is a backward-compatible alias: a two-element value feeds
  `singlePlayerColumnWeights`, a three-element value feeds
  `multiPlayerColumnWeights`. Setting `columnWeights` together with the
  matching canonical field is rejected; a home config that still uses
  `columnWeights` is migrated to the canonical field in place.
- `initialVisible` is an optional, duplicate-free subset of the configured
  player IDs naming the players whose panes appear at startup, in that order.
  It may be `[]` only when `players` itself is empty; that Boss/Captain-only
  session has no player pane or log-tail process. Omitting it shows every
  configured player in `players` order, including the empty set.
  Hidden players stay live and keep accumulating output to their per-player
  logs; a Captain can change the visible set during the session via
  `setVisiblePlayers`, and a re-shown player's pane is rebuilt from the recent
  tail of its log.

### Controls

- Use **Ctrl+Left/Right** or **Shift+Left/Right** to switch panes without the
  tmux prefix.
- Press **Esc** from any pane to stop the active Boss turn and keep the
  session open. Press **Ctrl+C** from any pane to shut down the session.
  Both controls also work in copy mode.
- Drag to select text within a pane. Releasing the mouse keeps the selection
  highlighted in copy mode. Right-click copies it through tmux and also to
  the host clipboard when `pbcopy`, `wl-copy`, `xclip`, `xsel`, `clip.exe`, or
  OSC 52 clipboard delivery through tmux is available.

## Snapshot and work directory

The launcher validates the config and writes
`tmux-play.config.snapshot.json` into a `tmux-play-*` work directory under
`os.tmpdir()`, then re-execs itself in session mode with `--work-dir` set.
Local `captain.from` paths are rewritten to absolute `file://` URLs
relative to the original config file; package specifiers pass through
unchanged. `skills` entries are stored as absolute paths. The session reads
the snapshot, so YAML is not re-parsed inside tmux.

## Custom Captains

A Captain module default-exports a factory. The full typed contract —
`Captain`, `CaptainSession`, `CaptainContext`, `BossTurn`,
`PlayerRunResult`, `CaptainRunResult`, and the record/observer types — is exported from
`@sublang/cligent/tmux-play`. Captains call players via
`context`, and may retain the `CaptainSession` from `init()` to
`emitStatus`/`emitTelemetry` from `init`, during turns, or between turns.
The optional `prepareDispose()` hook is the final point at which those session
emissions remain live; it runs after the active turn settles and before the
session signal aborts. Use `dispose()` only for post-close resource release —
session emissions reject there.
Both `session` and per-turn `context` expose `setVisiblePlayers(playerIds)`;
pass a duplicate-free subset of configured player IDs to choose which player
panes are visible. An empty list is accepted only when the configured roster
is empty; a nonempty roster cannot be hidden completely. The roster stays
unchanged, hidden players keep their logs, and awaiting the call lets the pane
rebuild finish before later player output is presented.

Every turn-scoped `CaptainContext` surface — `callPlayer`, `callCaptain`,
`setVisiblePlayers`, and `emitReply` — accepts new work only until the runtime
resumes from `handleBossTurn`. Promises obtained before that boundary continue
to settle, and the turn remains abortable while the runtime joins and drains
them before its terminal record.

Use `context.emitReply(text)` for natural Captain prose in the Boss pane. It
renders through the normal Markdown pipeline under the `captain> ` prefix;
use retained `CaptainSession.emitStatus` / `emitTelemetry` for operational or
structured session-lifetime output instead.

`context.callPlayer(playerId, prompt, options?)` also accepts
`{ resume: <token> }` to select an opaque backend session explicitly, or
`{ resume: false }` to force a fresh session even when that persistent player
has an automatic resume token. Omitting `options.resume` preserves the default
auto-resume behavior. Persist and reuse only result-level resume tokens —
`PlayerRunResult.resumeToken` or `CaptainRunResult.resumeToken`; event-level
`sessionId` values are transport correlation and may be synthetic.

`context.callCaptain(prompt, options?)` accepts the same `resume` selection,
plus `visibility: 'visible' | 'hidden'` and `allowedTools`. A hidden call
keeps its output out of the Boss pane while observers still receive its
records. Claude accepts an explicit `allowedTools` list, including `[]` for
a tool-free call. An explicit Claude list cannot be combined with browser
tools or explicit MCP servers. Codex and OpenCode reject any explicit list
before invoking the backend.

Both call surfaces also accept a complete `settings` replacement. This
example calls the `dev.coder` role from the [permissions config](#permissions).

```js
await context.callPlayer('dev.coder', prompt, {
  settings: {
    model: { kind: 'provider-default' },
    effort: { kind: 'value', value: 'high' },
    fastMode: false,
    instruction: 'Implement the smallest coherent change.',
    permissions: { mode: 'auto', writablePaths: ['.git'] },
  },
});
```

Omit `settings` to use the role's configured defaults, including model,
effort, Ultracode, fast mode, subagent tuning, skills, instruction, permissions,
browser selection, and any programmatically configured MCP servers. A supplied
`settings` object replaces those defaults for the call. Omitted `fastMode` or
`subagentModel` selects the provider default, and omitted `subagentEffort`
leaves the effort to the agent. Claude and Codex roles accept the same
[subagent tuning](#subagent-model-and-effort), and `subagentEffort` requires
`subagentModel`. Omitted `skills`, `instruction`, and `permissions` leave
those overrides unset. Omitted `browser` and `mcpServers` give the call no
configured browser or MCP tools.

Use `nativeSkills: false` in call settings to suppress native skill discovery
where the adapter supports it. `true` or omission leaves native discovery as
the runtime configures it. The switch applies only to the call. For support
and remaining skill sources, see `getNativeSkillSupport(adapter)` from
`@sublang/cligent`. Managed OpenCode supports the switch. External OpenCode
servers reject `false` because they control their own discovery. A resumed
session keeps skill listings and bodies already in its history.

Set each `model` and `effort` selector to `{ kind: 'value', value: '…' }` or
`{ kind: 'provider-default' }`. The latter leaves the option unset for the
adapter. Codex uses its current default model even on a resumed call. Fresh
Claude calls use the current default model. With the model omitted on resume,
Claude keeps the session model unless `ANTHROPIC_MODEL` is set in the process
environment or Claude's user settings `env`. OpenCode
supports a provider-default model on fresh calls and provider-default effort
with a concrete model on resumed calls. A resumed OpenCode call rejects a
provider-default model because the server exposes no model reset. On a
resumed OpenCode call, complete settings that omit `permissions` clear the
prior Cligent-owned session ruleset.

Invalid or unenforceable settings, such as a non-boolean `nativeSkills` or
an explicit `fastMode` on OpenCode, fail preflight before the prompt record
or provider run and preserve the stored resume token.
tmux-play resolves the effective explicit, forced-fresh, or automatic resume
selection once at admission and uses that same selection for reset preflight
and the provider run.
Those failures reject with the public `AgentCallSettingsError`, preserving the
original diagnostic and `cause`. Use `isAgentCallSettingsError(error)` from
`@sublang/cligent/tmux-play` when deciding whether to retain the selected
session and ask for corrected settings. The predicate remains valid across
duplicate package instances and does not match turn-scope, unknown-player,
provider-execution, or observer-dispatch failures.

## Embedding a managed interactive session

`launchManagedTmuxPlay` and `runManagedTmuxPlaySession` are the public boundary
for a front end that owns durable session state. The launcher requires the
front end's public session ID to match
`^[A-Za-z0-9][A-Za-z0-9_-]*$`; the corresponding tmux session is named exactly
`tmux-play-<sessionId>`. Invalid IDs reject before work-directory or tmux
mutation. The launcher returns a prepared handle only after the pane child has
initialized or restored its runtime. Input is still gated then, so
the front end can report that ID before it calls `await prepared.attach()`.
Use `await prepared.cancel()` if reporting or handoff fails.
`runManagedTmuxPlaySession` independently validates the same grammar before it
starts lifecycle or presentation work.

An embedding front end can retain signal ownership until native attach with
`await prepared.attach({ signal, beforeNativeAttach })`. An abort before native
handoff gracefully retires the managed child and rejects only after bounded
shutdown and cleanup, with the abort reason first if cleanup also fails.
Immediately before the native tmux client starts, Cligent disarms managed
abort handling and synchronously invokes `beforeNativeAttach`; use that hook to
transfer or remove the embedding's temporary signal handlers. Signals after
the hook belong to the embedding and native client. With `attach: false`, the
hook never runs and abort remains managed through coordination cleanup.

The session-command context also supplies shutdown-request and shutdown-complete
paths plus `workDirOwnedByLauncher`. Pass that ownership boolean unchanged to
`runManagedTmuxPlaySession`; the child requires both a true value and a
launcher-ownership marker matching its own session ID before it can remove the
work directory. Marker presence by itself never grants cleanup ownership.
Cancellation and post-start launch failures request graceful child
shutdown, await cleanup acknowledgement and pane exit under the independent
`shutdownTimeoutMs`, and only then use a forced tmux kill as a bounded fallback.
After that kill, Cligent allows a fixed 500 ms for tmux to stop reporting the
pane; if it cannot prove retirement, it preserves the work and coordination
state and reports the cleanup defect.
Input-gate and shutdown-request markers are atomically published, so a polling
child cannot mistake an in-progress write for an invalid control message.
Launcher-created work directories carry the matching ownership marker and are
removed when no child can own cleanup. Caller-supplied directories carry no
such marker and are never recursively removed by the launcher or child, so the
directory and unrelated pre-existing entries survive shutdown; tmux-play still
writes its named logs, snapshot, and session artifacts there during a
successful launch. With `attach: false`, activation completes without an outer client,
closes the launcher coordination boundary, and leaves signals or EOF as the
child-owned cleanup path.

The child supplies lifecycle hooks to `runManagedTmuxPlaySession`. The runner
first removes the hosting session's `TMUX` and `TMUX_PANE` handles from the
environment inherited by agent subprocesses, just like stock session mode;
the orchestrator retains a private snapshot for its own tmux operations. A nonempty
turn awaits `beforeNonEmptyTurn`, crosses the runtime's complete turn fence,
then invokes `afterTurn` with detached Captain replies and the exact
`turn_finished` or `turn_aborted` record. Replies remain invisible until a
finished turn's `afterTurn` succeeds, and that successful settlement still
releases its replies if shutdown has started and is awaiting the transaction;
aborted and failed turns release none.
Pre-activation input remains queued as semantic prompts, including one
newline-preserving prompt for a bracketed multiline paste. If the fenced
runtime rejects after emitting its terminal record, `afterTurn` still receives
that record before the original failure enters managed shutdown.
Shutdown from EOF, SIGHUP, SIGINT, SIGTERM, or the embedding request first
aborts active work, then awaits the full hook/turn transaction
and runtime disposal before the lifecycle shutdown hook, so an embedding host
can release its lease without racing write-ahead, settlement, or semantic
runtime disposal. The lifecycle hook and an active turn see the exact reason
`embedding shutdown request` for that marker, distinct from `SIGHUP` for the
signal. The child publishes shutdown completion only after cleanup.
If the initiating failure and later shutdown steps both fail, the returned
`AggregateError` keeps the initiating failure first and includes every cleanup
defect; a lone failure retains its original object identity.

```js
export default function createCaptain(options = {}) {
  let captainSession;
  return {
    async init(session) {
      captainSession = session;
      await session.emitStatus('Captain ready', {
        players: session.players.length,
      });
      await session.emitTelemetry({
        topic: 'captain.ready',
        payload: { options },
      });
    },

    // Minimal example: real Captains usually frame prompts per player.
    async handleBossTurn(turn, context) {
      const results = await Promise.all(
        context.players.map((r) => context.callPlayer(r.id, turn.prompt)),
      );
      const summary = results
        .map(
          (r) =>
            `${r.playerId}: ${r.finalText ?? r.error ?? '(no final text)'}`,
        )
        .join('\n\n');
      await context.callCaptain(
        `Boss:\n${turn.prompt}\n\nPlayers:\n${summary}`,
      );
    },

    async prepareDispose() {
      await captainSession.emitTelemetry({
        topic: 'captain.disposed',
        payload: { complete: true },
      });
    },

    async dispose() {},
  };
}
```

Built-in `fanout` (`@sublang/cligent/captains/fanout`) uses this same
contract — third-party Captains aren't second-class.

## Acceptance checks

Run the live fanout acceptance suite from a Cligent checkout with dependencies
installed.

```bash
npm run test:acceptance -- src/app/tmux-play/fanout.acceptance.test.ts
```

The suite uses a Claude Captain and three players, one each for `claude`,
`codex`, and `opencode`. It checks that every player returns the requested
token, that the Captain receives all three results, and that its synthesis
contains the token. The live test requires `ANTHROPIC_API_KEY`, `CODEX_API_KEY`,
`MOONSHOT_API_KEY`, and the `opencode` CLI on `PATH`. OpenCode uses
`moonshotai-cn/kimi-k3` by default, with `OPENCODE_MODEL` available to override
the model. The live case skips locally when a prerequisite is missing and
fails under CI.
