<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# engine: Agent Engine

## Intent

This package lets a consumer drive any registered coding-agent adapter through one role-scoped session object with a uniform event stream, per [DR-001](../decisions/001-unified-cli-agent-interface-architecture.md), [DR-002](../decisions/002-unified-event-stream-and-adapter-interface.md), and [DR-003](../decisions/003-role-scoped-session-management.md).
It owns what a caller may rely on across every adapter — event ordering and terminal cardinality, session continuity, option merging, concurrency, the portable permission and effort vocabularies, independent Claude Ultracode selection, provider-aware defaults for generated configurations, adapter-scoped fast-mode selection and observation, adapter-scoped subagent-model and subagent-effort selection, `skills` and `nativeSkills` option merging and forwarding, runtime readiness, provider model discovery, runtime-reported model identity, and the shape of an authentic usage report — not how any one adapter executes a prompt.
Its requirements are stated in this project's `Cligent`, `AgentAdapter`, `AgentEvent`, `AgentOptions`, `PermissionPolicy`, and `DonePayload` vocabulary, the surface it defines and every adapter implements, and in the dependency trees reachable from the installed adapter.

## External Behavior

### Cligent Class

### engine-1

Per [DR-003](../decisions/003-role-scoped-session-management.md), the `Cligent` constructor shall accept this input shape:

| Input | Contract |
| --- | --- |
| `AgentAdapter` | required adapter |
| `CligentOptions` | optional instance defaults for `role`, `cwd`, `model`, `permissions`, `maxTurns`, `maxBudgetUsd`, `effort`, `fastMode`, `ultracode`, `subagentModel`, `subagentEffort`, `mcpServers`, `browser`, `skills`, `nativeSkills`, `allowedTools`, and `disallowedTools` |
| `abortSignal`, `resume`, `attachments`, and the live `approvalHandler` | excluded from instance defaults and available only per invocation in `RunOptions` [[approvals-1](approvals.md#approvals-1)] |

### engine-2

`Cligent.run()` shall throw when called while a previous `run()` generator on the same instance is still active (single-flight enforcement per [DR-003](../decisions/003-role-scoped-session-management.md)).

### engine-3

When `Cligent.run()` resolves instance defaults and per-call overrides, it shall select the effective `RunOptions` per [DR-003](../decisions/003-role-scoped-session-management.md) through this matrix:

| Field | Selection |
| --- | --- |
| `permissions` object | merge by member, with a provided per-call member taking precedence |
| `permissions.writablePaths` | replace the instance array with a provided per-call array rather than merging elements |
| `mcpServers` | replace the instance map with a provided per-call map, including an empty one |
| `skills` | replace the instance array with a provided per-call array, including an empty one |
| `allowedTools` or `disallowedTools` | replace the instance array with a provided per-call array, including an empty one |
| `fastMode`, `ultracode`, `subagentModel`, `subagentEffort`, `nativeSkills`, or another scalar shared by both option types | use the per-call value when provided, including `false`, otherwise the instance default |
| `abortSignal`, `resume`, `attachments`, or `approvalHandler` | accept only the per-call value because these fields do not exist in instance defaults, including the live handler [[approvals-1](approvals.md#approvals-1)] |

### engine-4

When `Cligent.run()` yields an event, it shall select the `role` member through this matrix:

| `CligentOptions.role` | Event `role` |
| --- | --- |
| set | the configured value |
| omitted | omitted |

### Attachments

### engine-98

When `AgentAdapter.run()`, `Cligent.run()`, `runAgent()`, `runParallel()`, or `Cligent.parallel()` receives `attachments?: readonly Attachment[]`, the engine shall pass the turn-local file list [[attachments-1](attachments.md#attachments-1)] to its selected adapter unchanged, without validating custom-adapter support or carrying the list into any later call, including an automatically resumed call.

### Caller Tools and Browser

### engine-124

When an engine entrypoint selects options for its adapter, it shall pass the effective caller MCP server map [[mcp-1](mcp.md#mcp-1)], browser selection [[mcp-3](mcp.md#mcp-3)], skill list [[skills-1](skills.md#skills-1)], and native-skill selection [[skills-9](skills.md#skills-9)] unchanged, allowing custom adapters to implement their own admission and leaving built-in native configuration to each adapter.

### Skills

### engine-130

When a `skills` option reaches a typed or dynamic adapter path, Cligent shall select this outcome per [DR-036](../decisions/036-cross-agent-skill-installation.md):

| Input and adapter | Outcome |
| --- | --- |
| omitted, or empty on a built-in adapter | add no Cligent skill configuration, leaving the runtime's own skill discovery as [[engine-132](#engine-132)] selects it |
| non-empty list on a built-in adapter | pass the list unchanged to the adapter, which prepares it [[skills-2](skills.md#skills-2)], snapshots it [[skills-3](skills.md#skills-3)], and delivers the snapshot through its native carrier for the run [[claude-code-85](adapters/claude-code.md#claude-code-85)], [[codex-75](adapters/codex.md#codex-75)], [[opencode-67](adapters/opencode.md#opencode-67)], with the carrier's kind, namespace, and limits disclosed by [[skills-5](skills.md#skills-5)] and without promising model selection or runtime-policy admission |
| non-empty list on a built-in adapter whose carrier rejects the run [[claude-code-85](adapters/claude-code.md#claude-code-85)], [[opencode-67](adapters/opencode.md#opencode-67)] | reject before backend invocation with that carrier's error |
| any other defined value on a built-in adapter | reject through the adapter's preparation [[skills-2](skills.md#skills-2)] |
| any defined value on a dynamically registered custom adapter | pass it unchanged, leaving admission to that adapter |

### engine-132

When a `nativeSkills` option reaches a typed or dynamic adapter path, Cligent shall select this outcome per [DR-037](../decisions/037-per-run-native-skill-switch.md):

| Input and adapter | Outcome |
| --- | --- |
| omitted, or `true` on a built-in adapter | add no Cligent native-skill configuration, leaving the runtime's own skill discovery in force |
| `false` on a run its built-in adapter can serve [[skills-11](skills.md#skills-11)] | pass it unchanged to the adapter, which turns its runtime's own skill discovery off for the run [[claude-code-90](adapters/claude-code.md#claude-code-90)], [[codex-82](adapters/codex.md#codex-82)], [[opencode-72](adapters/opencode.md#opencode-72)] while delivering any run skills [[engine-130](#engine-130)], with what stays disclosed by [[skills-11](skills.md#skills-11)] |
| `false` on a run its built-in adapter cannot serve [[codex-82](adapters/codex.md#codex-82)], [[opencode-72](adapters/opencode.md#opencode-72)] | reject before backend invocation with that adapter's error |
| any other defined value on a built-in adapter | reject through the adapter's preparation [[skills-10](skills.md#skills-10)] |
| any defined value on a dynamically registered custom adapter | pass it unchanged, leaving admission to that adapter |

### Session Continuity

### engine-5

When the adapter emits a `done` event with a `resumeToken`, `Cligent` shall store that token for session continuity.

### engine-33

When a subsequent `Cligent.run()` selects the adapter's `resume` option, it shall use this precedence matrix:

| Per-call `resume` | Stored token from [[engine-5](#engine-5)] | Adapter option |
| --- | --- | --- |
| string, including empty | any | the exact per-call string |
| `false` | any | omitted, forcing a fresh session |
| omitted | stored string, including empty | the exact stored token |
| omitted | absent | omitted |

### engine-6

When the adapter emits `done` without a `resumeToken`, `Cligent` shall leave subsequent calls without an injected `resume`, making auto-resume a no-op for adapters that do not support it.

### Event Helpers

### engine-7

The engine shall export `createEvent()`, `generateSessionId()`, and `isAgentEvent()` helpers for constructing events, generating unique session IDs, and runtime type-guarding `AgentEvent` values.

### engine-100

When an adapter emits a `media` event before terminal completion, the engine shall forward its normalized native media payload [[media-1](media.md#media-1)] unchanged with ordinary agent, session, timestamp, and optional role identity, without adding it to textual terminal results or changing tool-use accounting.

### Outside Failures

### engine-147

When an adapter emits a unified `error` or `done`, it shall select the optional `outsideFailure` member of its payload from structured runtime evidence for that occurrence per [DR-056](../decisions/056-outside-run-failures.md):

| Evidence | `OutsideFailure` value |
| --- | --- |
| Usage quota exhausted or request rate limited | `{ kind: 'rate_limit', retryAtMs?: number }` with the applicable runtime-reported reset or retry instant, if established, as a safe integer in Unix epoch milliseconds |
| Provider unavailable, or connection to the provider or an externally managed runtime failed | `{ kind: 'unavailable' }` |
| Missing, invalid or expired credentials, or sign-in required | `{ kind: 'authentication' }` |
| Absent, ambiguous, conflicting or unrelated evidence | Omit the member |

- An `error` describes its own failure, and an error-status `done` describes the failure that ended that invocation.
- The classification alone has no effect on event order, status, diagnostic code or message, recoverability, or session continuity.
- Every other terminal status omits the member, including success after a failed attempt.
- Diagnostic prose, tool output, retry activity and `recoverable` alone establish neither a cause nor a time.

### engine-148

When a caller consumes a serial or parallel event stream, the engine shall forward each adapter event's [[engine-147](#engine-147)] classification or omission unchanged and omit the member on events the engine synthesizes.

### engine-149

When an adapter reports an outside failure [[engine-147](#engine-147)], the adapter and engine shall leave any wait, retry or resume in response to the host.

### Protocol Hardening (run)

### engine-8

When the adapter's generator throws, `run()` shall select this outcome:

| Stream state | Outcome |
| --- | --- |
| no `done` yielded | `error` with `code: 'ADAPTER_ERROR'` and `recoverable: false`, then `done` with `status: 'error'`, clearing any stored resume token before a subsequent call |
| `done` already yielded | suppress the exception |

### engine-9

When an `AbortSignal` is already aborted before `run()` invokes the adapter, `run()` shall yield `done` with `status: 'interrupted'` without calling the adapter.

### engine-34

When an `AbortSignal` fires after adapter invocation and before terminal `done`, `run()` shall call `.return()` on the adapter generator after applying [[engine-35](#engine-35)]'s bounded drain outcome.

### engine-35

When an abort interrupts a pending adapter read, `run()` shall drain for at most 500 milliseconds and select this outcome:

| Drain result | Outcome |
| --- | --- |
| `approval_response` | preserve the host-decision audit event [[approvals-4](approvals.md#approvals-4)] before terminal selection |
| other non-terminal event | suppress it and continue draining within the same deadline |
| adapter-emitted `done` | yield and process that event normally, including [[engine-5](#engine-5)] resume-token capture, before generator cleanup |
| no `done` before the deadline | synthesize `done` with `status: 'interrupted'`, preserving a non-empty inbound `resume` token when present and never fabricating one from a non-terminal event `sessionId` |

### engine-73

While a built-in `AgentAdapter.run()` is active and has emitted no terminal `done`, when its caller `AbortSignal` fires, the adapter shall yield exactly one `done` with `status: 'interrupted'`.

### engine-10

When a `done` event is yielded from the adapter or synthesized, the engine shall call `.return()` on the generator and suppress every subsequent event so nothing follows that terminal.

### engine-11

Exactly one `done` event shall be yielded per `run()` call.

### engine-12

When the adapter's generator exhausts without yielding a `done` event, `run()` shall yield an `error` event (`code: 'MISSING_DONE'`, `recoverable: false`) followed by a `done` event (`status: 'error'`) and clear any stored resume token before a subsequent call.

### engine-13

When the engine synthesizes terminal `done`, it shall select this payload shape:

| Member | Value |
| --- | --- |
| `usage.toolUses` | the independently observed distinct tool-use count, or zero |
| `usage.tokens` and `usage.cost` | omitted rather than fabricated |
| `durationMs` | elapsed time measured from adapter invocation |

### engine-36

When an adapter-emitted `done` is available before terminal synthesis, the engine shall yield that event instead of a synthesized one, including when [[engine-35](#engine-35)] observes an interrupted terminal during abort drain.

### Cligent.parallel()

### engine-14

`Cligent.parallel()` shall merge multiple `Cligent` streams as they become available while selecting each yielded `CligentEvent` identity through this matrix:

| Member and source configuration | Outcome |
| --- | --- |
| `agent` | the source adapter's backend identity, always present |
| configured `CligentOptions.role` | the exact configured task identity selected by [[engine-4](#engine-4)] |
| omitted `CligentOptions.role` | no `role` member per [[engine-4](#engine-4)] |

### engine-15

When one instance's adapter throws before terminal `done`, `parallel()` shall isolate the failure by yielding `error` and `done` for that instance, removing it from the pool, and continuing every remaining instance.

### engine-16

When one or more `Cligent.parallel()` task signals fire, `parallel()` shall select this interruption scope:

| Signal ownership | Outcome |
| --- | --- |
| signal used by one active task | yield interrupted `done` for that task, remove it, and continue the others |
| one controller's signal shared by several active tasks | yield interrupted `done` for every task sharing it and remove each while unrelated tasks continue |

### Tool Filtering

### engine-17

When an adapter maps portable tool restrictions, it shall select this outcome per [DR-002](../decisions/002-unified-event-stream-and-adapter-interface.md):

| Input and adapter surface | Outcome |
| --- | --- |
| both lists omitted | preserve the adapter's native tool surface, less any tool the adapter withholds as one it cannot serve |
| non-empty `allowedTools` | restrict available tools to those exact identifiers |
| empty `allowedTools` | make no tools available |
| `disallowedTools` also present | remove its exact identifiers from the allowed set |
| adapter explicitly documents pattern support | apply that documented matching behavior instead of exact matching |
| an explicit restriction has no compatible surface | reject before backend invocation rather than ignore or weaken it |

### Adapter Thread Safety

### engine-18

Where an adapter documents no environmental constraint, concurrent calls on one `AgentAdapter` instance shall keep streams and options isolated through fresh call-local state without mutable cross-run instance state per [DR-003](../decisions/003-role-scoped-session-management.md), except for [[engine-37](#engine-37)] and [[engine-38](#engine-38)].

### engine-37

Where a backend reports cumulative per-session rather than per-turn token accounting, the adapter shall manage its permitted baseline through this attribution matrix:

| Session state | Outcome |
| --- | --- |
| backend session identifier known | retain at most one newest baseline under that identifier |
| different session identifier | never observe another session's counters |
| resumed session whose baseline the adapter did not observe | omit tokens under [[engine-58](#engine-58)] rather than attribute the accumulated total to one turn |

### engine-38

Where an adapter retains [[engine-37](#engine-37)]'s cumulative baseline, it shall order concurrent calls through this matrix:

| Calls or exit | Outcome |
| --- | --- |
| same non-empty resume identifier | enter the backend serially through terminal cleanup so snapshots have one causal order |
| fresh calls or different resume identifiers | remain concurrent |
| normal, error, interrupted, or setup-failure exit after acquisition | release the queue for its successor |

### Effort

### engine-20

Per [DR-009](../decisions/009-adapter-scoped-effort-vocabularies.md), `AgentOptions<E>.effort` shall accept the selected adapter's effort vocabulary `E`, with `undefined` deferring to applicable adapter, model, account, user-configuration, and configuration-isolation defaults.

### engine-39

The public `PortableEffort` type shall define the ordered least-to-greatest ladder `'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'`.

### engine-40

The public built-in effort aliases shall select their values through this matrix:

| Alias | Values |
| --- | --- |
| `ClaudeEffort` | [[engine-39](#engine-39)] plus `ultracode`, whose provider mapping is defined by [[claude-code-8](adapters/claude-code.md#claude-code-8)] |
| `CodexEffort` | [[engine-39](#engine-39)] plus `ultra`, whose provider mapping is defined by [[codex-7](adapters/codex.md#codex-7)] |
| `OpenCodeEffort` | [[engine-39](#engine-39)], whose provider mapping is defined by [[opencode-12](adapters/opencode.md#opencode-12)] |
| adapter-neutral `Effort` | every value present in the three aliases |

### engine-41

The public built-in effort aliases shall derive from the literal `values` arrays in [[engine-24](#engine-24)] rather than maintain a second vocabulary definition.

### engine-42

Where a built-in provider lacks a one-to-one portable value, its adapter shall select the portable fallback through this matrix:

| Mapping state | Outcome |
| --- | --- |
| provider has neighbouring supported values | select the nearest neighbour in [[engine-39](#engine-39)]'s order |
| mapping depends on an absent or unrecognised concrete model or provider | leave the provider override unset and document that behavior in the adapter item |

### engine-43

The statically adapter-bound `AgentAdapter<E>`, `CligentOptions<E>`, `RunOptions<E>`, and `Cligent<E>` surfaces shall preserve one adapter's vocabulary through constructor defaults, run overrides, direct calls, `Cligent.parallel()`, and `runParallel()` without widening it to another adapter's values.

### engine-44

Where a custom adapter binds an arbitrary string-literal effort vocabulary, direct and heterogeneous parallel calls shall preserve its names and number of levels.

### engine-45

On the legacy name-based mutable-registry path, `runAgent()` shall accept `AgentOptions<string>` and forward the exact effort string without claiming compile-time name-to-vocabulary correlation across registrations that may be removed or rebound.

### engine-46

When an effort reaches a dynamic input path, validation responsibility shall follow this matrix:

| Adapter path | Responsibility |
| --- | --- |
| built-in adapter | perform its specified runtime validation |
| custom adapter | validate its own dynamic input |
| caller requiring compile-time correlation | use direct `AgentAdapter<E>`, `Cligent`, `Cligent.parallel()`, or `runParallel()` |

### engine-24

The exported `EFFORT_SUPPORT` object shall be deeply frozen at runtime and give each built-in adapter immutable `values`, `orchestrationValues`, `modelDependent`, and `notes` members without promising model, account, or installed-runtime availability.

### engine-47

Each `EFFORT_SUPPORT` entry shall select its machine-readable members through this matrix:

| Member | Required value |
| --- | --- |
| `values` | the adapter's [[engine-40](#engine-40)] alias in declared order |
| Claude `orchestrationValues` | `['ultracode']` |
| Codex `orchestrationValues` | `['ultra']` |
| OpenCode `orchestrationValues` | `[]` |
| `modelDependent` | `true` for every built-in adapter |

### engine-48

Each `EFFORT_SUPPORT.notes` value shall disclose any lossy mapping or omitted override caused by an absent concrete model or provider.

### engine-49

The public `getEffortSupport()`, `supportedEffortValues()`, `isEffortSupported()`, and `assertSupportedEffort()` helpers shall expose and validate the same `EFFORT_SUPPORT` values, resolve `claude` to `claude-code`, and narrow a known adapter's accepted values to its [[engine-40](#engine-40)] alias.

### engine-50

When an effort helper receives an unknown adapter or unsupported value, it shall select this result:

| Input and helper kind | Result |
| --- | --- |
| unknown adapter; `getEffortSupport()` or `supportedEffortValues()` | `undefined` |
| unknown adapter; `isEffortSupported()` | `false` |
| unknown adapter; `assertSupportedEffort()` | error naming the adapter and validation path |
| known adapter and unsupported value; `assertSupportedEffort()` | error naming the adapter, validation path, and allowed values |

### engine-51

Where a metadata-accepted effort is unavailable to the selected model, account, or installed runtime, when the backend rejects the run, the adapter shall expose that upstream failure through its normal error path without substituting another effort.

### Claude Ultracode

### engine-134

The public run and instance options shall accept optional `ultracode: boolean`, merging explicit per-call values over instance defaults independently of effort and forwarding the result unchanged to Claude's native mapping [[claude-code-94](adapters/claude-code.md#claude-code-94)].

### engine-135

When a built-in adapter receives `ultracode`, it shall reject non-booleans and unsupported explicit `true`, accept unsupported `false` without forwarding any native option, and advertise native-request support only for `claude-code` and its `claude` alias through `isUltracodeSupported()`.

### Fast Mode

### engine-74

Per [DR-021](../decisions/021-agent-runtime-fast-mode.md), the public statically adapter-bound surfaces shall preserve a defaulted fast-mode capability parameter `FM extends boolean = never` through this matrix:

| Surface or adapter | Contract |
| --- | --- |
| `AgentAdapter<E, FM>`, `AgentOptions<E, FM>`, `CligentOptions<E, FM>`, `RunOptions<E, FM>`, and `Cligent<E, FM>` | expose `fastMode?: FM` and retain `FM` through constructor defaults and run overrides |
| `Cligent.parallel()` and `runParallel()` | preserve each source adapter's `FM` independently |
| Claude Code or Codex | bind `boolean` |
| OpenCode | bind `never`, making an explicit boolean a compile-time error |
| custom adapter omitting `FM` | default to `never` |
| custom adapter opting in | bind `boolean` |
| existing single-parameter generic source | remain source- and assignment-compatible when it does not supply `fastMode`, including assignment of an inferred supported or unsupported adapter and `Cligent` instance to its existing `AgentAdapter<E>` or `Cligent<E>` annotation |

### engine-75

When a `fastMode` option reaches a typed or dynamic adapter path, Cligent shall select this outcome per [DR-021](../decisions/021-agent-runtime-fast-mode.md):

| Input and adapter | Outcome |
| --- | --- |
| omitted | add no Cligent fast-mode override |
| `true` on a request-supported adapter | forward the adapter's native fast request |
| `false` on a request-supported adapter | forward the adapter's native standard or off request |
| a defined non-boolean value on a request-supported built-in adapter | reject before backend invocation with an error naming the adapter, validation path, and expected boolean type |
| any defined value, including `false`, on an unsupported built-in adapter | reject before backend invocation with an error naming the adapter and validation path |
| any defined value on a dynamically registered custom adapter | let that adapter validate its declared capability and value |
| legacy name-based mutable-registry path | accept `AgentOptions<string, boolean>` without claiming compile-time name-to-capability correlation |

### engine-76

The exported `FAST_MODE_SUPPORT` object shall be deeply frozen at runtime and expose immutable descriptors, including `notes`, through this adapter-transport matrix without promising selected-model, account, provider, policy, network, or installed-runtime availability:

| Adapter | `requestSupported` | `observation` | `modelDependent` | `accountDependent` |
| --- | ---: | --- | ---: | ---: |
| `claude-code` | `true` | `'init-and-done'` | `true` | `true` |
| `codex` | `true` | `'none'` | `true` | `true` |
| `opencode` | `false` | `'none'` | `false` | `false` |

The `notes` define support as native-request delivery, disclose Claude's authentic init-and-terminal observation under [[claude-code-53](adapters/claude-code.md#claude-code-53)], disclose Codex's lack of an effective-tier SDK event under [[codex-56](adapters/codex.md#codex-56)], and state that OpenCode exposes no native request surface under [[engine-75](#engine-75)].

### engine-77

The public `getFastModeSupport()`, `isFastModeSupported()`, and `assertFastModeSupported()` helpers shall read the same [[engine-76](#engine-76)] data and select this result:

| Input and helper | Result |
| --- | --- |
| `claude` alias | resolve to `claude-code` |
| known adapter; `getFastModeSupport()` | its frozen descriptor |
| known adapter; `isFastModeSupported()` | its `requestSupported` value |
| known unsupported adapter; `assertFastModeSupported()` | error naming the adapter and validation path |
| unknown adapter; `getFastModeSupport()` | `undefined` |
| unknown adapter; `isFastModeSupported()` | `false` |
| unknown adapter; `assertFastModeSupported()` | error naming the adapter and validation path |

### engine-78

The public fast-mode observation types and payload members shall preserve only authentic upstream observations through this matrix per [DR-021](../decisions/021-agent-runtime-fast-mode.md):

| Member or source state | Contract |
| --- | --- |
| `FastModeObservation<RS extends FastModeResponseSpeed = never>` | state and disabled-reason members plus `responseSpeed?: RS`, with the default `never` forbidding response speed |
| `InitPayload.fastMode` | optional default `FastModeObservation` |
| `DonePayload.fastMode` | optional `FastModeTerminalObservation` |
| `FastModeTerminalObservation` | alias of `FastModeObservation<FastModeResponseSpeed>` |
| `state` | optional `FastModeState` value `'off' \| 'cooldown' \| 'on'` |
| `disabledReason` | optional `FastModeDisabledReason` value `'free' \| 'preference' \| 'extra_usage_disabled' \| 'network_error' \| 'unknown' \| 'not_first_party' \| 'disabled_by_env' \| 'model_not_allowed' \| 'sdk_opt_in_required' \| 'pending'` |
| `responseSpeed` | optional `FastModeResponseSpeed` value `'standard' \| 'fast'`, scoped to the response represented by the upstream terminal usage rather than every internal model request |
| terminal response-speed source is null, unrecognized, or lacks authentic evidence that any upstream response completed | omit `responseSpeed` |
| one or more observed members | emit one observation object containing exactly those members |
| no observed member | omit `fastMode` entirely |
| requested option without observation | never echo it as observation or synthesize `off`, `unknown`, or another placeholder |
| upstream `cooldown` without a disabled reason | preserve only the state and invent no reason |

### engine-79

Where [[engine-76](#engine-76)] marks an adapter request-supported but fast mode is unavailable to the selected model, account, provider, policy, network, or installed runtime, when the backend determines the outcome, the adapter shall preserve it without Cligent substitution through this matrix:

| Backend outcome | Cligent outcome |
| --- | --- |
| refusal | expose the ordinary upstream error path without substituting another fast-mode request |
| native standard-speed fallback or cooldown | preserve the ordinary backend completion and any authentic [[engine-78](#engine-78)] observation without manufacturing an error or fast-delivery claim |
| no effective-tier observation | emit no placeholder or requested-value echo |

### Subagent Model and Effort

### engine-90

Per [DR-028](../decisions/028-subagent-model.md) and [DR-029](../decisions/029-subagent-effort.md), the public statically adapter-bound surfaces shall preserve a defaulted subagent-model capability parameter `SM extends string = never` and, after it, a subagent-effort capability parameter `SE extends string` defaulting to `never` when `SM` is `never` and otherwise to `E` without `ultracode`, through this matrix:

| Surface or adapter | Contract |
| --- | --- |
| `AgentAdapter<E, FM, SM, SE>`, `AgentOptions<E, FM, SM, SE>`, `CligentOptions<E, FM, SM, SE>`, `RunOptions<E, FM, SM, SE>`, and `Cligent<E, FM, SM, SE>` | expose `subagentModel?: SM` and `subagentEffort?: SE` and retain both through constructor defaults and run overrides |
| `Cligent.parallel()` and `runParallel()` | preserve each source adapter's `SM` and `SE` independently |
| Claude Code | bind `SM` to `string` and `SE` to the exported `ClaudeSubagentEffort`, the [[engine-40](#engine-40)] `ClaudeEffort` values other than `ultracode` |
| Codex | bind `SM` to `string` and `SE` to the exported `CodexSubagentEffort`, the [[engine-40](#engine-40)] `CodexEffort` values other than `ultra` |
| OpenCode | bind both to `never`, making an explicit value of either a compile-time error |
| custom adapter omitting `SM` | default both to `never` |
| custom adapter opting into `SM` | bind `string`, with `SE` defaulting to its effort vocabulary without `ultracode` unless it binds `SE` itself, `never` opting out |
| existing one-, two-, or three-parameter generic source | remain source- and assignment-compatible when it supplies neither `subagentModel` nor `subagentEffort`, including assignment of an inferred supported or unsupported adapter and `Cligent` instance to its existing `AgentAdapter<E>`, `AgentAdapter<E, FM>`, `AgentAdapter<E, FM, SM>`, `Cligent<E>`, `Cligent<E, FM>`, or `Cligent<E, FM, SM>` annotation whose `E` is that adapter's own vocabulary, or a wider one where a three-parameter annotation binds `SM` as the adapter does |

### engine-91

When a `subagentModel` option reaches a typed or dynamic adapter path, Cligent shall select this outcome per [DR-028](../decisions/028-subagent-model.md) and [DR-029](../decisions/029-subagent-effort.md):

| Input and adapter | Outcome |
| --- | --- |
| omitted | add no subagent model or effort override, definitions or delegation directive, leaving the runtime's own subagent-model order in force |
| a valid selection on a Claude call whose tool restrictions exclude delegation | omit Cligent’s delegation controls under [[claude-code-60](adapters/claude-code.md#claude-code-60)] |
| the literal `inherit` on a request-supported adapter permitting delegation | request the parent model through the adapter's native control, with adapter-specific precedence |
| any other string containing a non-whitespace character on a request-supported adapter permitting delegation | forward it verbatim to the adapter's native control, with adapter-specific precedence, without checking it against any model catalog |
| a defined non-string, empty, or whitespace-only value on a request-supported built-in adapter | reject before backend invocation with an error naming the adapter, validation path, and expected non-blank string |
| any defined value on an unsupported built-in adapter | reject before backend invocation with an error naming the adapter and validation path |
| any defined value on a dynamically registered custom adapter | let that adapter validate its declared capability and value |
| legacy name-based mutable-registry path | accept `AgentOptions<string, boolean, string, string>` without claiming compile-time name-to-capability correlation |
| forwarded value the runtime refuses | expose the ordinary upstream error path without substituting another model |

### engine-97

When a `subagentEffort` option reaches a typed or dynamic adapter path, Cligent shall select this outcome per [DR-029](../decisions/029-subagent-effort.md):

| Input and adapter | Outcome |
| --- | --- |
| omitted | leave each subagent's effort to the agent's choice per task where an accepted [[engine-91](#engine-91)] `subagentModel` is present, and otherwise add nothing |
| any defined value on an unsupported built-in adapter | reject before backend invocation with an error naming the adapter and validation path |
| any defined value on a request-supported built-in adapter without a `subagentModel` | reject before backend invocation with an error naming the adapter and validation path and stating that `subagentModel` is required |
| a defined value outside the adapter's [[engine-40](#engine-40)] vocabulary less its orchestration values, including a non-string, empty, `ultracode`, or `ultra` value, on a request-supported built-in adapter with a `subagentModel` | reject before backend invocation with an error naming the adapter, validation path, and accepted values |
| a value inside that vocabulary on a Claude call excluding delegation under [[engine-91](#engine-91)] | omit the delegation settings |
| a value inside that vocabulary on a request-supported built-in adapter permitting delegation with a `subagentModel` | forward it to the adapter's native control for the effort of the subagents the run starts |
| any defined value on a dynamically registered custom adapter | let that adapter validate its declared capability and value |

### engine-92

The exported `SUBAGENT_MODEL_SUPPORT` object shall be deeply frozen at runtime and expose immutable `requestSupported` and `notes` descriptors through this adapter-transport matrix without promising selected-model, account, provider, or installed-runtime availability:

| Adapter | `requestSupported` |
| --- | ---: |
| `claude-code` | `true` |
| `codex` | `true` |
| `opencode` | `false` |

The `notes` define support as native-request delivery of both `subagentModel` and `subagentEffort`, disclose Claude's forced subagent-model variables, its subagent-effort default for Workflow agents and other subagents naming no effort and the efforts and runtime limits that outrank or lower it, delegation directive, and registered subagent definitions under [[claude-code-60](adapters/claude-code.md#claude-code-60)], [[claude-code-109](adapters/claude-code.md#claude-code-109)], [[claude-code-61](adapters/claude-code.md#claude-code-61)], and [[claude-code-67](adapters/claude-code.md#claude-code-67)], disclose Codex's native defaults and per-call prompt directive, explicit-spawn and role overrides, and absence of runtime-wide enforcement under [[codex-87](adapters/codex.md#codex-87)] and [[codex-88](adapters/codex.md#codex-88)], and state that OpenCode exposes no per-run subagent-model or subagent-effort surface under [[engine-91](#engine-91)] and [[engine-97](#engine-97)].

### engine-93

The public `getSubagentModelSupport()`, `isSubagentModelSupported()`, and `assertSubagentModelSupported()` helpers shall read the same [[engine-92](#engine-92)] data and select this result:

| Input and helper | Result |
| --- | --- |
| `claude` alias | resolve to `claude-code` |
| known adapter; `getSubagentModelSupport()` | its frozen descriptor |
| known adapter; `isSubagentModelSupported()` | its `requestSupported` value |
| known unsupported adapter; `assertSubagentModelSupported()` | error naming the adapter and validation path |
| unknown adapter; `getSubagentModelSupport()` | `undefined` |
| unknown adapter; `isSubagentModelSupported()` | `false` |
| unknown adapter; `assertSubagentModelSupported()` | error naming the adapter and validation path |

### Permission Policy Mode

### engine-21

`PermissionPolicy.mode` shall accept the closed set `'auto' | 'bypass' | undefined` per [DR-005](../decisions/005-per-adapter-permission-configuration.md).

### engine-52

When a built-in adapter maps `PermissionPolicy.mode` at its SDK-knob selection step, it shall apply this exhaustive matrix per [DR-005](../decisions/005-per-adapter-permission-configuration.md):

| Mode and SDK surface | Outcome |
| --- | --- |
| `permissions` policy absent | preserve the adapter's native SDK posture |
| policy present with `mode: undefined`, including an empty policy | derive SDK options from `fileWrite`, `shellExecute`, and `networkAccess`, with the empty-policy result stated by the adapter |
| `auto` | select the provider's native auto posture, including its protected automatic reviewer when applicable, without expanding filesystem, network, or sandbox permissions |
| `bypass` with native unchecked bypass | select it |
| posture and local-access axes are independent | let mode govern posture while capabilities may additionally derive local access |
| posture and local-access axes are not independent | let mode take precedence over capability levels |
| architecture cannot reach the selected mode | reject at mapping time with an error naming the constraint, surfaced through the decision's failure rule |

### Workspace Writable Paths

### engine-22

`PermissionPolicy.writablePaths` shall accept an optional array of workspace-relative path strings per [DR-006](../decisions/006-workspace-writable-paths.md).

### engine-53

When an adapter normalizes a `writablePaths` entry, it shall select this result:

| Input | Result |
| --- | --- |
| accepted workspace-relative path | canonical `/` separators with leading `./`, trailing slashes, and `.` components removed |
| empty or root-equivalent path | reject |
| absolute path, `..`, empty segment, glob metacharacter, shell expansion character, or control character | reject |

### engine-23

`WritablePathsEnforcement` shall accept the closed set `'profile' | 'sandbox' | 'ambient'` per [DR-006](../decisions/006-workspace-writable-paths.md).

### engine-54

When an adapter produces `WritablePathsPermissionMapping`, it shall select this output:

| `writablePaths` policy | Output |
| --- | --- |
| accepted non-empty array | [[engine-53](#engine-53)] canonical `paths` and the field-local [[engine-23](#engine-23)] enforcement class |
| absent or empty | no mapping payload |

### Runtime Compatibility

### engine-139

When readiness, availability or a direct adapter call observes a runtime, it shall use the identity execution uses:

| Runtime | Identity and lifetime |
| --- | --- |
| SDK | Resolve the peer from the installed adapter [[package-32](package.md#package-32)] and read the version of its compatibility authority [[package-16](package.md#package-16)]. Retry resolution and the floor check after an earlier miss. Once the process imports an SDK, retain its resolved identity, tree, declared Node range and authority version for that module instance, including when the floor check refuses it. A replacement on disk takes effect in a fresh process. Before using an imported SDK or spawning its native runtime, compare the resolved SDK and its selected authority with the captured locations and readable versions. A different location or a known version change requires a restart so the loaded module cannot execute against a different runtime under its old verdict. |
| External CLI | Probe the configured command through the native `PATH` lookup used to execute it, reporting that command as its portable identity. |

### engine-25

When an adapter checks a required runtime [[engine-139](#engine-139)], it shall apply the first matching load outcome below, using the supported floor of the observed authority [[package-16](package.md#package-16)]:

| Observation | Gate |
| --- | --- |
| SDK absent or CLI command absent | Refuse before use and name the required runtime, supported range and its guidance [[engine-26](#engine-26)]. |
| Readable version below the supported floor | Refuse before use, naming the runtime, installed version, floor, peer's resolved tree or configured CLI command, and its guidance [[engine-26](#engine-26)]. |
| An imported SDK or its authority has been replaced on disk [[engine-139](#engine-139)] | Refuse before use, retain the imported runtime's identity and version, and advise restarting the process. |
| Observed SDK manifest's readable `engines.node` range excludes the running Node version | Refuse before an SDK call, naming the running Node version and the SDK's required range and advising use of a compatible Node runtime. |
| Adapter's required load, executable or CLI probe fails | Refuse before use with the observed fault and its guidance [[engine-26](#engine-26)], including the native lookup result for Claude and Codex [[engine-88](#engine-88)]. |
| All required probes pass | Admit the runtime, including a version above the tested target or one whose version is unreadable. |

- `adapter.isAvailable()` is true exactly when every runtime required by the adapter's selected mode passes this gate.

### engine-26

When a caller awaits `getAgentRuntimeReadiness(agent, options?)`, the engine shall return one `AgentRuntimeReadiness` verdict per required runtime in descriptor order (OpenCode defaults to managed mode and requires only the SDK in external mode), reporting its observed identity [[engine-139](#engine-139)], `installed` version and peer's `resolvedFrom` tree when known or the CLI's `target.command`, the descriptor's supported range, tested version, exact `repair.spec` and follow-up `repair.steps` [[package-16](package.md#package-16)], its `repair.guidance` [[engine-140](#engine-140)], a `diagnostic` field present exactly when the load gate refuses execution and equal to the direct refusal message including its guidance [[engine-25](#engine-25)], and the first matching state:

| Observation at the load gate [[engine-25](#engine-25)] | State |
| --- | --- |
| Runtime absent | `missing` |
| Readable version below floor | `unsupported` |
| Runtime present but refused by a required probe, including a required restart or Node or native incompatibility | `missing`, retaining the installed version when known |
| Admitted with unreadable version | `unknown` |
| Admitted above tested version | `untested` |
| Admitted from floor through tested version inclusive | `satisfied` |

### engine-143

When a caller invokes `readRuntimeVersion(target)`, the engine shall synchronously return the selected runtime's version [[engine-139](#engine-139)] or `undefined` if unreadable.

### engine-145

When a caller invokes `classifyRuntime(target, available, installed?)`, the engine shall classify the caller's availability flag and supplied version (defaulting to [[engine-143](#engine-143)]) according to the states of [[engine-26](#engine-26)] and return a version-only `RuntimeReadiness` (also exported as `RuntimeVersionClassification`) with state, target, optional installed version and peer tree, and repair specifier and steps.

### engine-146

When a caller invokes `describeRuntimeReadiness(verdict)` with a version-only classification [[engine-145](#engine-145)] or an adapter-probed verdict [[engine-26](#engine-26)], the engine shall return the verdict's `diagnostic` if present or a human-readable description of its state and observed version otherwise.

### engine-140

When a verdict or direct refusal needs to explain a runtime's repair, the engine shall select the same `repair.guidance` by the first applicable case below, using the observed fault [[engine-25](#engine-25)] and the descriptor's exact tested specifier `<spec>` [[package-16](package.md#package-16)]:

| In order | Guidance |
| --- | --- |
| Runtime admitted | `{kind:'none', reason:'ready'}`. |
| An imported SDK or its authority has been replaced, including after repairing a below-floor version [[engine-139](#engine-139)] | `{kind:'none', reason:'restart'}`. Restart to load and assess the replacement. |
| SDK refused for its Node range | `{kind:'none', reason:'node-version', running, required}` with the actual Node version and SDK manifest range. Use a Node satisfying that range and restart. |
| SDK refused because no native executable is published for the host [[engine-88](#engine-88)] | `{kind:'none', reason:'unsupported-host', platform, arch}`. |
| External CLI | For absence or a below-floor version, give `{kind:'command', commands:[…]}` containing `npm install -g <spec>` when the shell invocation below is available, or manual instructions to install the same specifier globally otherwise. Display the descriptor's follow-up steps once. For any other probe failure, give manual guidance naming the configured command and the probe's diagnostic. |
| Packaged host controls the runtime, or an installed host's nearer declaration or private copy takes precedence over a repair at the consuming root | `{kind:'host', owner, path}`. Name the application or installed package and its location, and direct the caller to upgrade or reinstall it. |
| An SDK load or probe fails without establishing an absent SDK, a below-floor version or a missing native component | `{kind:'manual', location, instruction}`. Report the fault and direct the installation owner to check the SDK and the dependencies it loads. |
| Identified pnpm isolated global installation | For an absent or below-floor peer use `pnpm --dir <global-root> --global --global-dir <global-root> --config.global-bin-dir=<bin> add --save-exact <group>`, with the running entry's original global and bin directories. Establish ownership from the running entry, its executable shim or symlink, and the active `v11` group metadata including its registry key. The group contains every existing direct member at its installed version and the tested SDK, replacing only the affected SDK. With pnpm 11.0 pass the members as separate arguments to one global add. With later 11.x releases and with 12.x pass one comma-joined argument. For native damage, or if ownership, manager syntax, peer reachability, member sources or absence of collateral replacement cannot be established, give manual guidance to reinstall that entry and its SDKs together. A physical path in a shared store alone cannot establish ownership. |
| npm project or global prefix | Classify from the running adapter's physical location [[package-32](package.md#package-32)]. Exclude package-manager stores and projects identified as managed by another package manager. In an ordinary npm layout the directory above the outermost enclosing `node_modules` is a project if its manifest defines the install (use the checkout root for an uninstalled source tree). Otherwise recognize a global tree only as `<prefix>/lib/node_modules` on POSIX or `<prefix>/node_modules` on Windows. Apply the workspace ownership rule below to npm projects. For a writable standalone project or global destination whose `node_modules` is on the adapter's search path with no intervening selected copy, return the command sequence below. Otherwise give manual guidance. |
| Other or ambiguous installation, including a managed store | `{kind:'manual', location, instruction}`. Identify the consuming application or installation, the exact SDK specifier and how to supply it through the owner's package manager where its Cligent resolves peers. Never instruct the caller to modify a store or an installed dependency. |

- Command guidance carries `commands: string[]` in execution order and, for a peer, `location` naming the project or global installation targeted. An npm peer command also reports its target `node_modules` directory as `destinationTree` and names it in the diagnostic. Quote each operand for the POSIX shell or Windows PowerShell, use absolute paths for identified files and directories, and target the running installation regardless of the caller's directory or package-manager defaults. On Windows invoke npm or pnpm through an identified Node executable and the installed manager's CLI entry, or a verified native pnpm executable, without executing a batch or PowerShell shim. Give manual guidance when such an invocation cannot be established.
- Give manual guidance at the workspace root when the physical project declares `workspaces` or the installed npm recognizes that exact project directory as a member of an ancestor workspace, including hoisted and member-local installations. Determine membership from the current manifests using npm's workspace pattern semantics, including glob exclusions and re-inclusions, independently of lockfile contents and the caller's npm settings. If membership cannot be determined for a project with an ancestor workspace declaration, give manual guidance at the project.
- For an npm global peer use `npm install -g --prefix <prefix> <spec>`. For each npm project command below include `--global=false --location=project --prefix <project>`. Include `--include=optional` on every npm peer command for Claude and Codex, and include the declared dependency class when an omit setting could exclude it (in particular `--include=dev` for a development pin).
- For a project with no SDK declaration, use `npm install --save-prod --save-exact=false --save-prefix=">=" <spec>`. If the fault is a missing native component, also request `--package-lock=true` and follow the install with `npm ci` to restore damaged files.
- For an already declared SDK, preserve every manifest entry and its dependency class. With a synchronized project lock that supplies a compatible peer and required platform packages, use `npm ci`. With a missing or stale lock and a direct effective registry declaration that allows npm to install a compatible selection, use `npm update --save=false --package-lock=true <sdk-name>`. For a missing native component follow it with `npm ci`. If the declaration or other constraints exclude a compatible selection, or npm cannot restore the peer this way (for example, an optional peer alone), use manual guidance naming the constraining declaration and required range. A repair never widens an existing declaration.
- For a missing native component name the failed component and host [[engine-88](#engine-88)] beside the guidance. After executing a repair, recheck in a fresh process against the installed authority [[engine-139](#engine-139)].

### engine-88

When a caller passes `claude` or `codex` to `locateAgentExecutable(runtime)`, the public engine API shall report the native executable that runtime's SDK spawns, found by the lookup behind that adapter's availability [[claude-code-13](adapters/claude-code.md#claude-code-13)], [[codex-8](adapters/codex.md#codex-8)], as the result of the first matching row of this matrix:

| Lookup outcome | Result |
| --- | --- |
| the runtime's SDK does not resolve from any dependency tree reachable from the running adapter [[package-32](package.md#package-32)] | `{ state: 'no-sdk' }`, so a host reports no second fault beside the missing SDK |
| the lookup finds the executable within the selected installation's dependency trees [[package-32](package.md#package-32)] | `{ state: 'present', path }` |
| the SDK publishes no executable for the host [[claude-code-56](adapters/claude-code.md#claude-code-56)], [[codex-63](adapters/codex.md#codex-63)]: for Claude, the SDK manifest declares at least one optional dependency and none of them is a host candidate package; for Codex, the launcher has no target for the host | `{ state: 'unsupported', platform, arch }` |
| Codex's CLI entry does not resolve | `{ state: 'missing', package: '@openai/codex', platform, arch }` |
| no platform package the SDK would spawn from on this host holds the executable | `{ state: 'missing', package, platform, arch }`, with `package` the first of those packages the SDK would try |

- `platform` and `arch` are the host's `process.platform` and `process.arch`.
- A Claude SDK manifest that is unreadable, is not the SDK's, or declares no optional dependency is no evidence of an unsupported host, so such a lookup reads `missing`.

### Provider-aware Configuration Defaults

### engine-137

Per [DR-047](../decisions/047-provider-aware-model-defaults-and-fork-history.md) and [DR-059](../decisions/059-a-subagent-model-is-the-users-choice.md), the package root shall expose `defaultAgentModels(adapter, env, scope?)`, whose result and declared return type hold an optional primary `model` string and no other member, for generated configurations with these rules:

| Input | Selection |
| --- | --- |
| effective environment | supplied `env`, with string entries from the user’s Claude `settings.json` environment overlaying it only for Claude with an explicit local home directory string; settings directory is `CLAUDE_CONFIG_DIR` or the home’s `.claude` |
| Codex user config | a local home string selects `CODEX_HOME/config.toml` or `<home>/.codex/config.toml`; a caller-vetted `{codexHome}` selects only that seat directory’s regular `config.toml`, refusing a conflicting environment path, symbolic link or unreadable file; an omitted scope reads no file and an explicit uninspected `CODEX_HOME` yields no pin |
| Codex provider | top-level `model_provider` defaults to `openai`; only that provider with direct `openai_base_url` or no override receives the model; ignore unused profile tables and `OPENAI_BASE_URL`; a missing file uses native defaults, while an unreadable or malformed file or a retired top-level `profile` selector yields no pin |
| seed boundary | the caller's environment and authorized user-level files, excluding later per-run, project-local and managed settings |
| direct service | absent or blank provider URL, or the provider's HTTPS API origin with root or `/v1` path (optional trailing slash) and no userinfo, query or fragment |
| `claude` or `claude-code` | `{model: 'claude-fable-5-2'}` on a direct `ANTHROPIC_BASE_URL` for `https://api.anthropic.com` without a true (`1`, `yes`, `on`, `true`, ignoring case and surrounding whitespace) `CLAUDE_CODE_USE_` selector for Bedrock, Mantle, Vertex, Foundry, Anthropic AWS or Anthropic Google Cloud |
| `codex` | `{model: 'gpt-6-astra'}` on the built-in OpenAI provider routed directly to `https://api.openai.com` |
| any other route or adapter | empty object |

### Authentic Usage Accounting

### engine-31

Per [DR-014](../decisions/014-unified-token-usage-breakdown.md), `DonePayload.usage` shall expose this public shape:

| Member | Contract |
| --- | --- |
| `toolUses` | required finite non-negative safe integer under [[engine-56](#engine-56)] |
| `tokens` | optional authentic token report |
| `cost` | optional provenance-bearing cost report |
| `tokenAvailability`, `inputTokens`, `outputTokens`, `totalCostUsd`, or `breakdown` | absent from `DoneUsage` |

### engine-55

Where `usage.tokens` is present, its totals shall include cache and reasoning quantities through this matrix:

| Total | Inclusive quantities |
| --- | --- |
| `totals.input.total` | uncached input, cache reads, and cache writes |
| `totals.output.total` | visible output and reasoning or thinking |

### engine-56

Every numeric member of an authentic usage report shall satisfy this validity matrix:

| Member kind | Required form |
| --- | --- |
| total, detail, priced-unit quantity, or cost amount | finite and non-negative |
| token, request, tool-use, or other count | finite, non-negative safe integer |

### engine-57

When a producer publishes token details, it shall preserve their measurement and reconciliation semantics through this matrix:

| Detail state | Meaning or constraint |
| --- | --- |
| absent | unreported |
| present zero | measured zero |
| input `uncached`, `cacheRead`, or `cacheWrite` | exact subset of [[engine-55](#engine-55)]'s inclusive input total |
| output `visible` or `reasoning` | exact subset of [[engine-55](#engine-55)]'s inclusive output total |
| every detail on one side present | details sum exactly to that side's total |
| unexplained residual or invalid subtraction | never clamp, estimate, or allocate it |

### engine-58

When a producer selects token-report coverage, it shall use this authenticity matrix:

| Established scope | Outcome |
| --- | --- |
| every model request causally owned by the current invocation, including descendant work and excluding resumed history | `coverage: 'complete'` |
| every published number authentic but the runtime surface may omit invocation work | `coverage: 'partial'` |
| no exact owned scope, including a synthesized terminal or runtime with no authentic token source | omit `tokens` rather than publish a placeholder |

### engine-59

When `tokens.records` is present, the producer shall select each record and the aggregate through this matrix:

| Record concern | Required outcome |
| --- | --- |
| scope | one authentic rate-card group with inclusive input and output totals |
| reconciliation | records sum exactly to `tokens.totals` and every aggregate detail published |
| model or provider unknown | omit that identity rather than substitute a placeholder |

### engine-60

When a producer constructs a usage record, it shall select the optional `requests` member through this context-tier matrix:

| Value | Meaning |
| --- | --- |
| absent | request count unreported |
| `1` | the record describes one model request |
| greater positive safe integer | counts aggregate several requests whose per-request context tiers cannot be recovered |
| any other value | invalid under [[engine-56](#engine-56)] |

### engine-61

Where a runtime reports cost, the producer shall preserve `{ amount, currency: 'USD', source }` without applying a Cligent price table, with `source` distinguishing `agent-estimate`, `provider-reported`, and `account-estimate` and never claiming billed cost without that authority.

### engine-62

When token and cost accounting are independently available, the producer shall preserve either valid report when the other is absent.

### engine-63

When a runtime reports a separately priced non-token quantity, the producer shall emit it as a named `pricedUnits` member rather than fold it into token totals.

### engine-64

Where an adapter reads a run-owned supplementary accounting source, it shall publish that source only after cross-validating it against ordinary terminal counters, omitting it on absence, read or parse failure, duplication, or mismatch and remaining inside every applicable protocol boundary.

### engine-65

When the engine or a built-in adapter emits any terminal status, it shall preserve the independently known `toolUses` count whether `tokens` and `cost` are present or absent.

### engine-84

When an adapter identifies a rejected provider session token, it shall report `SESSION_RESUME_REJECTED` only with proof that the selected nonempty token was rejected before prompt execution ([DR-022](../decisions/022-definite-session-rejection.md)):

- emit `error` with `code:'SESSION_RESUME_REJECTED'` and `recoverable:true`, followed by the ordinary error terminal event without a resume token;
- authoritative session-lookup or provider rejection evidence must prove that no prompt execution or model/tool output occurred for the call; absence of observed events is insufficient;
- authentication, permissions/settings rejection, timeouts, transport failures, unknown errors and any possible execution retain ordinary error codes;
- diagnostic text and user content never establish the classification;
- the engine preserves the classification and clears the rejected automatic resume token; neither engine nor adapter retries, and a fresh call remains the caller's decision.

### engine-86

When a caller requests `discoverAgentModels(adapter, options?)`, Cligent shall return the selected runtime's model catalog without sending a prompt, creating or resuming a durable provider conversation, or changing configuration ([DR-023](../decisions/023-provider-model-discovery.md), [DR-026](../decisions/026-runtime-reported-model-identity.md)):

- `options` accepts `cwd`, an environment overlay, an abort signal, and a positive `timeoutMs` (default `10000`); discovery ends on cancellation or deadline and closes each owned SDK query or child process; after discovery settles, child cleanup allows at most 500 ms for termination before closing inherited pipes, without discarding an obtained catalog or replacing its failure.
- A catalog is obtained after complete valid protocol replies, or successful CLI exit and stream closure; printed output alone does not settle a CLI listing.
- Success is `{status:'available',models}` in provider order, retaining only the first row for each exact `id`, plus any `defaultModel` selected by [[engine-19](#engine-19)]; unsupported discovery, unavailable runtime, malformed responses and operational failures return `{status:'unavailable',reason}`, never an invented catalog.
- Each model has `id` and `name`, the runtime's human name or otherwise the `id`, with `description`, `effortValues`, `defaultEffort` and `fastModeSupported` only when reported or derived through an existing adapter mapping [[engine-42](#engine-42)]; `description` is the runtime's own text, verbatim; absent effort/fast support means unknown, while `[]` and `false` mean known unsupported.
- Claude reports the concrete model as `resolvedModel` verbatim from a non-blank `resolvedModel` string in the same SDK catalog row, preserving the row's selectable `id`, including an alias; Claude omits `resolvedModel` for rows without such a string, and Codex and OpenCode omit it.
- Available catalogs may expose `unreportedEffortValues`: adapter choices the discovery interface cannot describe, not guarantees of model eligibility; Claude reports its orchestration values [[engine-47](#engine-47)] here, and other adapters omit the field.
- Model effort choices include only levels this adapter transports [[engine-24](#engine-24)]; they remain distinct from adapter-wide acceptance, orchestration capabilities and installed-runtime readiness [[engine-26](#engine-26)] [[engine-76](#engine-76)].
- Claude and Codex return `unavailable` with the missing SDK's package and repair [[engine-25](#engine-25)] when the executable lookup reports `no-sdk` [[engine-88](#engine-88)].
- Claude uses its resolved Agent SDK's initialization model catalog with empty input and persistence/hooks/tools disabled, spawning the native binary found by the lookup behind the adapter's availability [[claude-code-13](adapters/claude-code.md#claude-code-13)] exactly as a run does, and returns `unavailable` with the adapter's native refusal [[claude-code-56](adapters/claude-code.md#claude-code-56)] when the SDK resolves but its binary is unavailable. Codex uses its SDK-owned executable's `initialize` and paginated `model/list`, without a thread or turn request, deriving fast support only from a reported `additionalSpeedTiers` list containing `fast` (an empty list means false). Both take `name` from `displayName` and `description` from `description`.
- JavaScript entry points run in Node mode under Node or Electron, with overrides confined to the discovery child’s environment.
- OpenCode checks only its CLI in the discovery environment [[engine-25](#engine-25)] before running `opencode models --verbose`, taking only `name` from the pretty-printed JSON detail that follows each `<provider>/<model>` ID; listing failures never quote listing output.
- The catalog is advisory: absence never rejects a custom model string, establishes account entitlement, substitutes settings, or triggers discovery during ordinary validation or execution.

### engine-19

When discovery obtains an available catalog, Cligent shall set `defaultModel` to the model value the runtime's own configuration selects when the caller configures none, as a run in the discovery context would resolve it, through this matrix, omitting it whenever the row cannot establish that value ([DR-026](../decisions/026-runtime-reported-model-identity.md)):

| Adapter | Selected value | Omitted when |
| --- | --- | --- |
| Claude | non-empty `ANTHROPIC_MODEL` in the discovery environment, otherwise the effective `model` from the resolved Agent SDK's settings resolver for `cwd`, or without project and local settings when `cwd` is absent, otherwise `default` | the SDK exports no resolver, resolution fails or yields a malformed `model`, the resolved settings `env` sets `ANTHROPIC_MODEL`, or the overlay changes the host's `CLAUDE_CONFIG_DIR`, `HOME` or `USERPROFILE` |
| Codex | the effective `model` from the app-server's `config/read` for `cwd`, or without project layers when `cwd` is absent, otherwise the first `model/list` row flagged `isDefault` | the read is refused or malformed, or no model is configured and no row is flagged |
| OpenCode | none, because no non-session interface reports its effective default | always |

- The value may name a model absent from `models`, and no catalog row substitutes for configuration the runtime cannot report.
- Configuration reads share discovery's deadline and cancellation, and their failure omits only `defaultModel`.

### engine-27

When a built-in adapter emits `init`, it shall set `InitPayload.reportedModel` to the model identifier its runtime's own stream or protocol names for that call, verbatim ([DR-026](../decisions/026-runtime-reported-model-identity.md)):

- it is absent when the runtime names none, without filling it from the requested model or a synthesized placeholder such as `unknown`;
- `InitPayload.model` keeps its requested-model and `unknown` fallbacks.

### engine-126

The `Cligent` instance shall expose context discovery and explicit browser setup through `getCapabilities` and `prepareBrowser`, with an optional `AgentAdapter.getCapabilities` hook and the outcomes defined by [[capabilities-1](capabilities.md#capabilities-1)], option handling defined by [[capabilities-2](capabilities.md#capabilities-2)], and setup sequencing defined by [[capabilities-4](capabilities.md#capabilities-4)] and [[capabilities-5](capabilities.md#capabilities-5)].

### engine-128

When an active raw `runParallel()` pool shuts down through cancellation or consumer teardown, it shall abort every owned invocation so pending host approvals settle fail closed [[approvals-3](approvals.md#approvals-3)] and select its cleanup outcome:

| Cause | Outcome |
| --- | --- |
| task cancellation while the consumer remains active | retain whole-pool interruption, collecting approval response audit events [[approvals-4](approvals.md#approvals-4)] within concurrent 500-millisecond drains before interrupted terminals |
| consumer teardown | close pending callbacks and clean up owned generators without requiring further consumption |

## Verification

### engine-123

When a native-media adapter is run through direct and parallel engine entry points, integration checks shall verify unchanged media payloads and source identity, ordinary ordering before one terminal, role attribution, and unchanged tool counts and textual results [[engine-100](#engine-100)].

### engine-125

Given instance defaults and per-call overrides of caller tools and browser selection, when direct, registered, and parallel calls run, integration verification shall assert option forwarding [[engine-124](#engine-124)], map replacement and explicit browser disabling [[engine-3](#engine-3)], and failure isolation [[engine-15](#engine-15)].

### engine-99

When engine integration tests submit attachments through direct, registered, and both parallel call paths, they shall verify unchanged per-call forwarding and omission on a resumed turn [[engine-98](#engine-98)], exclusion from instance defaults [[engine-1](#engine-1)], and independent successful completion beside one rejected attachment request [[engine-15](#engine-15)].

### engine-101

Given a mock adapter, when `Cligent.run()` is exercised with configured and omitted roles, the check shall assert [[engine-4](#engine-4)]'s exact event-member matrix.

### engine-102

When `run()` is called while a previous `run()` generator is still active on the same `Cligent` instance, the second call shall throw [[engine-2](#engine-2)].

### engine-103

Where instance defaults and per-call overrides are supplied, when `run()` invokes the adapter, the check shall assert every [[engine-3](#engine-3)] field-selection row, including per-call replacement of `permissions.writablePaths`, `allowedTools`, `disallowedTools`, and `skills` arrays plus both `fastMode` and both `nativeSkills` boolean override directions.

### engine-104

Given an adapter terminal carrying a resume token, when later calls omit, explicitly replace, or set `resume: false`, the check shall assert token capture under [[engine-5](#engine-5)] and every [[engine-33](#engine-33)] selection outcome.

### engine-105

When the adapter emits `done` without `resumeToken`, the next `run()` call shall not pass `resume` to the adapter [[engine-6](#engine-6)].

### engine-106

Given a mock [[engine-1](#engine-1)] `AgentAdapter` that yields canned events, when the consumer constructs `Cligent` and calls `run()`, the check shall assert those `CligentEvent` values remain in order and exactly one is terminal under [[engine-11](#engine-11)].

### engine-107

When `AbortSignal` fires during `run()`, the check shall assert [[engine-34](#engine-34)] `.return()` invocation, [[engine-35](#engine-35)] interrupted terminal output, and post-terminal suppression under [[engine-10](#engine-10)].

### engine-66

Given an adapter that yields post-abort non-terminal events then interrupted `done` with a resume token within 500 milliseconds, when abort interrupts a pending read, the check shall assert [[engine-35](#engine-35)] suppression of those non-terminals, native-terminal precedence under [[engine-36](#engine-36)], [[engine-5](#engine-5)] token capture, and injection on the next call through [[engine-33](#engine-33)].

### engine-67

Given an adapter that reaches no terminal within 500 milliseconds and a `Cligent` holding a prior resume token, when abort interrupts a pending read, the check shall assert [[engine-35](#engine-35)]'s synthesized interrupted terminal without clearing the stored token selected by [[engine-33](#engine-33)] on the next call.

### engine-108

When the adapter generator throws before and after terminal output, the check shall assert both rows of [[engine-8](#engine-8)]'s timing matrix, including stored-resume clearing after a pre-terminal throw.

### engine-109

When the adapter's generator exhausts without yielding `done`, the check shall assert [[engine-12](#engine-12)]'s exact error-then-`done` sequence and stored-resume clearing before the next omitted-resume call.

### engine-110

When `AbortSignal` fires concurrently with the adapter emitting its own `done`, the engine shall yield exactly one `done` event per session under [[engine-36](#engine-36)] and [[engine-11](#engine-11)].

### engine-111

Given multiple `Cligent` instances with mock adapters, when calling `Cligent.parallel()`, the check shall assert [[engine-14](#engine-14)] interleaving and identity selection plus exactly one [[engine-11](#engine-11)] terminal per instance through this matrix:

| Source role | Every yielded event |
| --- | --- |
| configured | exact backend `agent` and configured `role` |
| omitted | exact backend `agent` and no `role` member |

### engine-112

Given one failing and one healthy parallel instance, when the first adapter throws, the check shall assert [[engine-15](#engine-15)]'s failing-stream terminal sequence and continued healthy stream.

### engine-113

Given one exhausting and one healthy parallel instance, when the first generator ends without `done`, the check shall assert [[engine-12](#engine-12)]'s missing-terminal sequence and [[engine-15](#engine-15)]'s continued healthy stream.

### engine-114

When task-local and shared abort signals fire during parallel runs, the check shall assert every interruption-scope row of [[engine-16](#engine-16)].

### engine-115

Where a TypeScript consumer uses the public effort API, the type-level check shall assert [[engine-39](#engine-39)] and [[engine-40](#engine-40)] alias imports derived under [[engine-41](#engine-41)], [[engine-43](#engine-43)] built-in and heterogeneous correlation, [[engine-44](#engine-44)] custom vocabularies, and compile-time rejection of cross-adapter and out-of-vocabulary values.

### engine-116

Where a consumer imports effort metadata and helpers from the public entry point, the check shall assert [[engine-24](#engine-24)] immutability, [[engine-47](#engine-47)] entry values, [[engine-48](#engine-48)] notes, [[engine-49](#engine-49)] helper consistency and narrowing, and every [[engine-50](#engine-50)] invalid-input outcome.

### engine-117

Where a custom adapter is registered through the legacy mutable registry, when `runAgent()` receives a custom effort, the runtime check shall assert exact forwarding under [[engine-45](#engine-45)].

### engine-80

Where a TypeScript consumer uses the public fast-mode API, the type-level check shall assert [[engine-1](#engine-1)] constructor-option placement; [[engine-74](#engine-74)] built-in, custom, direct, and heterogeneous-parallel capability correlation; source and assignment compatibility for existing single-parameter `AgentAdapter<E>`, `AgentOptions<E>`, `CligentOptions<E>`, `RunOptions<E>`, and `Cligent<E>` uses that omit `fastMode`; and [[engine-78](#engine-78)] observation member unions and phase availability, including rejection of a named terminal-observation value on `InitPayload`.

### engine-81

Where a consumer imports fast-mode metadata and helpers from the public entry point, the check shall assert [[engine-76](#engine-76)] deep immutability, every descriptor row, and required notes content plus [[engine-77](#engine-77)] alias, known-adapter, unsupported-adapter, and unknown-adapter outcomes.

### engine-82

Where supported built-in adapters, unsupported built-in adapters, and custom adapters are exercised at the engine integration boundary through direct, instance-default, per-run, parallel, and legacy-registry paths, the check shall assert [[engine-75](#engine-75)] omitted, boolean, malformed-value, and custom-validation outcomes, [[engine-3](#engine-3)] explicit-false precedence, [[engine-74](#engine-74)] custom opt-in, and pre-backend rejection for OpenCode.

### engine-83

Where request-supported adapter integrations produce refusal, standard-speed fallback, cooldown, authentic partial observation, null or unrecognized speed, speed without completed-response evidence, and no-observation outcomes, when their unified streams are consumed, the check shall assert every [[engine-79](#engine-79)] outcome and [[engine-78](#engine-78)] omission, verbatim-value, completed-response-evidence, response-scope, and no-placeholder rule.

### engine-94

Where a TypeScript consumer uses the public subagent-model and subagent-effort API, the type-level check shall assert [[engine-1](#engine-1)] constructor-option placement of both options; [[engine-90](#engine-90)] built-in, custom, direct, and heterogeneous-parallel capability correlation for both, including the literal `inherit`, every `ClaudeSubagentEffort` and `CodexSubagentEffort` value, and rejection of their respective `ultracode` and `ultra` orchestration values; and source and assignment compatibility for existing one-, two-, and three-parameter `AgentAdapter`, `AgentOptions`, `CligentOptions`, `RunOptions`, and `Cligent` uses that omit both options, including a three-parameter annotation widening a Claude adapter's effort to `Effort`.

### engine-95

Where a consumer imports subagent-model metadata and helpers from the public entry point, the check shall assert [[engine-92](#engine-92)] deep immutability, every descriptor row, and required notes content plus [[engine-93](#engine-93)] alias, known-adapter, unsupported-adapter, and unknown-adapter outcomes.

### engine-96

Where supported built-in adapters, unsupported built-in adapters, and custom adapters are exercised at the engine integration boundary through direct, instance-default, per-run, parallel, and legacy-registry paths, the check shall assert [[engine-91](#engine-91)] omitted, `inherit`, forwarded, malformed-value, unsupported-adapter, custom-validation, and upstream-refusal outcomes, [[engine-97](#engine-97)] omitted, forwarded, missing-`subagentModel`, out-of-vocabulary, `ultracode`, `ultra`, unsupported-adapter, and custom-validation outcomes, [[engine-3](#engine-3)] per-call precedence over an instance default for each option, omission of child tuning where Claude’s tool selection excludes delegation [[engine-91](#engine-91)], [[engine-97](#engine-97)], and pre-backend rejection of either option for OpenCode.

### engine-68

Where a TypeScript consumer uses the legacy mutable-registry declarations, the type-level check shall assert [[engine-45](#engine-45)]'s `AgentOptions<string>` acceptance without name-to-vocabulary narrowing.

### engine-118

Given installed adapters with one required runtime varied per case and all other required probes passing, when a caller probes readiness and exercises the adapter, verification shall assert identity and version [[engine-139](#engine-139)], verdict fields [[engine-26](#engine-26)], and agreement with availability and the direct load gate [[engine-25](#engine-25)] across this matrix:

| Observation | Expected result |
| --- | --- |
| SDK or configured CLI absent, including only files or dangling links at SDK candidate paths, or a direct import that reports the missing SDK with a suggested alternative | `missing` without an installed version, unavailable |
| SDK load fails because its entry, a dependency or module evaluation is broken, including a dependency reporting the same missing SDK | `missing`, retaining a readable version, unavailable with the observed fault and applicable command-free guidance [[engine-140](#engine-140)]. |
| Readable installed version, with Node range mismatch, missing native package or unsupported native host | `missing` with installed version, unavailable |
| Readable below floor, including an ancestor SDK or SDK-owned authority beyond files or dangling links, or a simultaneous Node or native fault | `unsupported` with installed version, unavailable |
| Supported floor through tested version | `satisfied`, available |
| Above tested | `untested`, available |
| Unreadable version on a working runtime | `unknown`, available |

### engine-144

When an installed consumer exercises the public readiness APIs, verification shall assert:

- the synchronous version read matches the selected runtime [[engine-143](#engine-143)];
- the caller's availability and version yield the expected version-only classification [[engine-145](#engine-145)];
- the description reports the observed state and version or reproduces the probed refusal diagnostic [[engine-146](#engine-146)];
- the published version-only and adapter-probed types compile with their respective repair fields [[engine-145](#engine-145)], [[engine-26](#engine-26)].

### engine-141

Given isolated installations with the adapter states in [[engine-118](#engine-118)], when a caller obtains a verdict and exercises the same gate, verification shall assert the structured guidance and matching direct diagnostic for each applicable repair case [[engine-140](#engine-140)]:

| Installation and fault | Assertions |
| --- | --- |
| Missing peer in a nested npm consumer or global prefix, including shell metacharacters in the path and a different working directory and npm default scope | Execute the quoted command verbatim in a POSIX shell and in Windows PowerShell. Include typographic single quotes in a Windows path and a Windows npm installation with only the batch shim. The command targets the physical project or platform-specific global prefix, installs the tested peer, preserves the installed host, and leaves an open production declaration only in the previously undeclared project. |
| Missing peer with Cligent installed at a workspace root, hoisted from a member, or in a member's private tree | Identify the workspace and give manual guidance without a command, including for a member re-included by an npm workspace pattern. |
| Missing peer in an independent project or global prefix beneath a directory with a workspace declaration, including a project excluded by a glob and still listed in the ancestor lock | Run the printed command and verify it installs the peer into the physical project or prefix while preserving the ancestor manifest and lock. |
| Project declares the peer at `*` or as an exact development pin | With a compatible lock restore the locked version. With a missing or below-floor lock and a compatible declaration, run the printed update and check the new lock and installation. An incompatible pin yields manual guidance. Preserve all declarations and their classes, including collisions across fields. |
| Project declares an exact SDK and its lock omits the nested Cligent | Restore the root SDK and native file without changing the declaration. If npm resolves a compatible optional peer nearer to Cligent while rebuilding the lock, verify the adapter uses the SDK and native file supplied by that rebuilt lock. |
| Supported Claude or Codex installation with its native file deleted but package manifest present | Identify the missing component and restore it by running the command sequence with optional dependencies included under hostile omit settings. Exercise project clean install with a valid lock, lock creation or update followed by clean install, and exact global reinstall. |
| SDK entry, dependency or evaluation fails in a consumer-owned installation | Report the fault and give manual guidance that identifies the installation and directs its owner to check the SDK and its dependencies, without a command. |
| pnpm isolated global entry with a companion package and a missing or below-floor SDK | Run the printed command with real pnpm 11.0.0, 11.1.0, 11.29.0 and 12.29.0 installations. The entry's Cligent resolves the SDK after the repair and retains the companion. Later minors of each supported major retain its grouping syntax. Unrecognized or inconsistent shims, ambiguous ownership, altered registry routes, an unverified manager or a collision with a second group give manual guidance without a command. |
| Nearer host-owned copy, unmanaged layout, missing external CLI, incompatible Node, unsupported native host, or a ready runtime | Assert the corresponding host, manual, CLI command with follow-up steps, or command-free reason and its fields. |

### engine-142

Given an installed adapter initially missing its peer, when a long-lived process probes it across independent SDK installations, verification shall assert this load sequence for both a below-floor first version and a supported first version [[engine-139](#engine-139)]:

1. After the initial miss, install the first version. The same process retries and reports that version as unsupported or satisfied according to its floor [[engine-25](#engine-25)], [[engine-26](#engine-26)].
2. After the module has been imported, replace its files with a supported newer version. The original process retains the imported version, reports `unsupported` for the old below-floor version or `missing` for the formerly admitted version, and gives the restart guidance [[engine-26](#engine-26)], [[engine-140](#engine-140)]. A direct call refuses before using the replacement. Include a Codex SDK whose selected executable package changes in place.
3. A fresh process reports and uses the replacement with its own version and verdict [[engine-26](#engine-26)].

### engine-89

Given fake module trees in which each of the `claude` and `codex` runtimes lacks its SDK, meets a host its SDK publishes no executable for, lacks its platform package, and holds its executable, with Codex also lacking its CLI entry, and Claude on both glibc and musl Linux hosts, holding an executable its manifest does not list, and with an unreadable manifest or one declaring no optional dependencies on a host it publishes nothing for, together with decoys supplying an otherwise missing SDK or native component through `NODE_PATH` or the user’s home and this checkout's own install of both SDKs and their platform packages, when the lookup runs over each, the check shall assert every [[engine-88](#engine-88)] result with its package, platform, architecture, or path.

### engine-122

Where a TypeScript consumer constructs `DoneUsage`, the type-level check shall assert [[engine-31](#engine-31)]'s required, optional, and removed members.

### engine-69

When the engine synthesizes terminal `done` across its terminal paths, the check shall assert [[engine-13](#engine-13)]'s unique observed tool count with no token or cost placeholder.

### engine-70

Where a producer publishes token totals, details, requests, records, and priced units, the check shall assert [[engine-55](#engine-55)], [[engine-56](#engine-56)], [[engine-57](#engine-57)], [[engine-59](#engine-59)], [[engine-60](#engine-60)], and [[engine-63](#engine-63)] across valid, invalid, zero, and omitted members.

### engine-71

Where exact token counters cover complete, partial, or unestablished invocation scope, the check shall assert every [[engine-58](#engine-58)] classification and omission outcome.

### engine-72

Where cost and token reports are present together or independently, the check shall assert [[engine-61](#engine-61)] provenance and currency plus [[engine-62](#engine-62)]'s valid independent shapes.

### engine-201

Given an application configuration that supplies a permission policy for an agent role, when the configuration loader returns, the loaded value shall be a typed [[engine-21](#engine-21)] `PermissionPolicy` whose [[engine-22](#engine-22)] `writablePaths` entries satisfy [[engine-53](#engine-53)].

### engine-202

Given a `PermissionPolicy` accepted by a caller, when the runtime constructs the corresponding `Cligent` and calls `run()`, the check shall assert the exact value reaches `AgentOptions.permissions` unchanged under [[engine-3](#engine-3)], including its [[engine-21](#engine-21)] mode and any [[engine-53](#engine-53)] canonical `writablePaths`.

### engine-203

Given each built-in adapter with an active `run()` and no terminal `done`, when its caller `AbortSignal` fires, the check shall assert exactly one interrupted terminal under [[engine-73](#engine-73)].

### engine-204

Where a caller selects representative effort values covering each distinct adapter transport class, when the runtime constructs and invokes the corresponding `Cligent`, each value shall reach that adapter's own effort surface without cross-aliasing under [[engine-43](#engine-43)].

### engine-209

Given `allowedTools` and `disallowedTools` options, each adapter shall enforce whitelist and precedence semantics or reject before backend invocation when it has no compatible restriction surface, per [[engine-17](#engine-17)].

### engine-214

Where an adapter documents no environmental constraint, when concurrent calls use one adapter instance, the check shall assert [[engine-18](#engine-18)] stream and option isolation with no cross-run state beyond [[engine-37](#engine-37)]'s baseline and [[engine-38](#engine-38)]'s ordering queue.

### engine-218

Where built-in adapters receive every accepted, omitted, other-adapter, and arbitrary effort input, when each maps a run, the check shall assert this matrix:

| Input | Assertion |
| --- | --- |
| each [[engine-40](#engine-40)] value | observable control for that value, including [[engine-42](#engine-42)]'s lossy mappings, and none belonging to another adapter's vocabulary |
| omitted | no effort, orchestration, or variant override |
| other adapter's provider-specific value or arbitrary unknown string | rejection before backend invocation with [[engine-50](#engine-50)]'s adapter and allowed-values error |

### engine-219

Where each built-in adapter receives `CligentOptions.permissions = { mode: 'auto' }`, when `run()` first creates and then updates a temporary file in a throwaway working directory, the acceptance check shall exercise [[engine-52](#engine-52)] and assert one complete fresh probe with these conditions:

- expected filesystem contents after each phase as the ground truth;
- no `permission_request`, denied tool result, or error in either stream;
- successful terminal `done` in each stream;
- retry only after explicit upstream overload, rate limit, or service unavailability, with at most two retries and every other failure or third consecutive named transient fatal;
- per-adapter self-skip preceded by one stderr diagnostic naming the affected adapter leg and every missing prerequisite when its spawned external `opencode` CLI is absent from `PATH` or its credential is absent from the environment, hard failure instead under `CI`, and no skip of another adapter's leg;
- no SDK-absence skip because a checkout capable of the suite has installed the loaded packages;
- per-adapter self-skip with a logged reason, including under `CI`, where the host cannot initialize that adapter's OS-level sandbox.

### engine-221

Given each built-in adapter's permission mapping, when `writablePaths` is exercised over accepted, invalid, absent, and empty inputs, the check shall assert every canonicalization and rejection row in [[engine-53](#engine-53)] plus the [[engine-23](#engine-23)] enforcement set and every output row in [[engine-54](#engine-54)].

### engine-226

Where an effort value is valid for a built-in adapter but unavailable to the selected model, account, or installed runtime, when the backend rejects the run, the check shall assert [[engine-51](#engine-51)]'s ordinary upstream error path without substitution.

### engine-229

Where `allowedTools` is an explicit empty list, when the built-in adapters run, the adapters shall enforce the closed empty set where supported [[engine-17](#engine-17)].

### engine-240

Given authentic zero, authentic nonzero, malformed, and absent accounting from every built-in adapter, when terminal usage is emitted, the check shall assert [[engine-31](#engine-31)]'s public shape, [[engine-55](#engine-55)] inclusive totals, [[engine-56](#engine-56)] numeric validity, [[engine-57](#engine-57)] detail reconciliation, [[engine-58](#engine-58)] coverage, [[engine-59](#engine-59)] records, and [[engine-65](#engine-65)] independent tool count.

### engine-32

Given an adapter retains [[engine-38](#engine-38)]'s cumulative-accounting queue, when concurrent equal-resume, different-resume, and fresh runs exit normally or through error, interruption, and setup failure after acquisition, the check shall assert every serialization, concurrency, and queue-release outcome.

### engine-85

When the adapter/engine integration matrix supplies proven rejection before execution, ordinary authentication/settings/transport failures, misleading error text, and failure after possible execution, it shall verify the rejection rules [[engine-84](#engine-84)]:

- the exact rejection code only in the proven case;
- one error terminal event without a token;
- no automatic retry;
- unchanged handling of ordinary failures.

### engine-150

When a consumer runs a matrix of single and concurrent invocations through the public engine, the integration check shall verify:

- each [[engine-147](#engine-147)] kind, both limit timing cases and ordinary omission on the error event and its matching terminal;
- precise forwarding [[engine-148](#engine-148)] across overlapping invocations, including a classified event followed by success or an unrelated error terminal, and omission on synthesized adapter-exception and missing-terminal errors and terminals [[engine-8](#engine-8)], [[engine-12](#engine-12)];
- ordinary completion with the original status, diagnostic, recoverability and resume token, with a single adapter invocation even for a limit with a future retry instant [[engine-149](#engine-149)].

### engine-87

When a discovery integration suite supplies provider initialization responses, the installed Claude settings resolver over fixture settings, and real fixture child processes, it shall verify model discovery [[engine-86](#engine-86)] and its default model [[engine-19](#engine-19)]:

- exact IDs, human names, descriptions, defaults, mapped model effort levels and true/false/unknown fast support, with Claude’s unreported orchestration choices separate from model facts and absent on other catalogs;
- Claude's aliases retained as selectable IDs with the exact `resolvedModel` reported by their SDK rows, including a `default` row whose concrete model differs from the configured `defaultModel`, and `resolvedModel` omitted on unreported Claude rows and on Codex and OpenCode rows [[engine-86](#engine-86)];
- OpenCode verbose names, with no other listing detail or credential in any result or failure;
- `defaultModel` for every [[engine-19](#engine-19)] row, present and absent: Claude settings for a `cwd` versus without one, environment precedence, `default`, and each omission; Codex configuration versus the listing flag and a refused read; and OpenCode's absence;
- native CLI command arguments and peer-runtime checks through the public entry point, plus complete paginated Codex results with only initialization, configuration-read and model-list requests;
- JavaScript child execution under Electron despite a missing or conflicting caller mode flag, with other environment values preserved;
- the distinct `unavailable` reason and repair when the Claude or Codex SDK is absent [[engine-86](#engine-86)];
- under Electron, Claude's SDK query naming the unpacked native binary where the lookup found one in an archived layout and leaving the SDK's own lookup elsewhere, and a missing native binary returning `unavailable` before any SDK query;
- no prompt, durable session, tool, hook or credential disclosure;
- success, empty catalog, malformed response, unavailable interface, timeout and cancellation: bounded cleanup preserves completed protocol results and earlier failures, while CLI listings await stream closure and remain subject to cancellation or timeout.

### engine-28

Where each built-in adapter's runtime names a model or names none, with and without a requested model, when the adapter emits `init`, the check shall assert verbatim `reportedModel` when named and its omission when none is named, with `InitPayload.model` falling back in the latter case to the requested model if supplied or `unknown` otherwise [[engine-27](#engine-27)].

### engine-127

When a consumer uses instance discovery and setup with built-in and custom adapters, integration checks shall verify the optional adapter hook and both public methods [[engine-126](#engine-126)].

### engine-129

When two real adapters in a raw parallel pool wait on native permission callbacks and one task is cancelled, integration checks shall verify both callbacks abort, both tools remain denied, both response audits precede interrupted completion, and cleanup is bounded [[engine-128](#engine-128)].

### engine-131

Where `skills` is supplied across direct adapter, instance-default, per-run, parallel, and legacy-registry paths, when built-in and custom adapters run, the check shall assert [[engine-130](#engine-130)] omitted, empty, forwarded, rejection, malformed-value, and custom-adapter outcomes, [[engine-124](#engine-124)] unchanged forwarding, and [[engine-1](#engine-1)] constructor-option placement.

### engine-133

Where `nativeSkills` is supplied as `false`, `true`, omitted, and a malformed value across direct adapter, instance-default, per-run, parallel, and legacy-registry paths, when built-in and custom adapters run, the check shall assert [[engine-132](#engine-132)] omitted, `true`, forwarded `false`, rejection, malformed-value, and custom-adapter outcomes, [[engine-124](#engine-124)] unchanged forwarding, and [[engine-1](#engine-1)] constructor-option placement.

### engine-138

When generated configuration is selected through the public resolver with a direct service, an alternate provider and local Claude settings or native Codex TOML, including trusted seat scope, explicit uninspected homes, unrelated environment endpoints, unused profile tables, rejected selectors and unreadable routing, integration verification shall assert the literal primary model, the absence of a `subagentModel` member in every result and in the published return type, and the empty result for alternate providers under [[engine-137](#engine-137)], together with each direct service’s default model name in its installed native runtime.

### engine-136

Where a Claude adapter records its native query, when instance defaults and per-call `ultracode` booleans are combined, the integration check shall assert independent effort merging and preservation of explicit false [[engine-134](#engine-134)], with unsupported built-in activation rejected and false accepted without native forwarding [[engine-135](#engine-135)].
