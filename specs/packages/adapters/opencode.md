<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# opencode: OpenCode Adapter

## Intent

This package lets a consumer of the agent-adapter contract run OpenCode through the `@opencode-ai/sdk`, against either a server the adapter spawns and owns or one the caller supplies, per [DR-002](../../decisions/002-unified-event-stream-and-adapter-interface.md).
It owns how a portable request becomes an OpenCode session and prompt, how a portable permission policy becomes OpenCode permission rules and headless replies, and how that session's multiplexed event stream becomes unified events, resume continuity, and causally scoped token accounting, together with the server lifecycle and inactivity recovery those require, not what a caller does with them and not the server's own behavior.
Its requirements are stated in this project's `AgentAdapter`, `AgentEvent`, `AgentOptions`, `PermissionPolicy`, `DonePayload`, and `Cligent` vocabulary, which the engine defines and without which this adapter's behavior cannot be stated.

## External Behavior

### Adapter Identity

### opencode-1

The adapter shall implement `AgentAdapter` with `agent: 'opencode'`.

### SDK Loading

### opencode-2

Where the OpenCode SDK is not installed, the adapter module shall remain
importable so consumers can register it unconditionally.

### opencode-3

When `isAvailable()` uses the adapter's default probes, it shall classify the
configured server mode through the first matching row of this matrix:

| Mode and probe outcome | Result |
| --- | --- |
| the installed SDK fails the shared compatibility gate for its version floor, Node range or a required restart [[engine-25](../engine.md#engine-25)] | `false` |
| external mode and the OpenCode SDK is loadable under [[engine-26](../engine.md#engine-26)] runtime readiness | `true` without probing the CLI |
| external mode and the SDK is not loadable | `false` without probing the CLI |
| managed mode, the SDK is loadable, and `opencode --version` succeeds within 5,000 ms with a version that [[engine-25](../engine.md#engine-25)] does not find below the supported floor | `true` |
| managed mode, the SDK is loadable, the CLI command succeeds, and its installed version is unreadable | `true` under [[engine-26](../engine.md#engine-26)]'s fail-open unreadable-version rule |
| managed mode and either runtime is missing, the CLI exits nonzero or times out, or a readable CLI version is below that floor | `false` |

### opencode-22

Where the `@opencode-ai/sdk` peer package is absent from the adapter's package resolution scope and neither tool-list field is present [[opencode-15](#opencode-15)], while caller cancellation has not been observed, when `run()` reaches SDK loading in either server mode, the adapter shall throw an error naming the missing SDK and its supported version floor [[engine-25](../engine.md#engine-25)] and reporting the shared repair guidance [[engine-140](../engine.md#engine-140)], appending the loader's `Error` message when one exists.

### opencode-23

Where managed mode is configured, while the caller has not cancelled and the OpenCode CLI fails the shared runtime gate [[engine-25](../engine.md#engine-25)], when `run()` reaches the CLI check after SDK loading, the adapter shall refuse before server spawn through the setup-error sequence [[opencode-28](#opencode-28)] with the CLI verdict's diagnostic [[engine-26](../engine.md#engine-26)] and repair guidance [[engine-140](../engine.md#engine-140)].

### Two Modes

### opencode-4

The adapter shall support two modes, selectable via constructor options: managed mode (default; spawn `opencode` server process) and external mode (connect to a user-provided `serverUrl`).

### Event Normalization

### opencode-5

When the adapter receives a current-run OpenCode SSE event after `init`, it
shall dispatch the event according to this table:

| SSE Event                                                                       | AgentEvent                                                                                                                                                                  |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| assistant `message.part.updated` (text, no delta)                               | `text`                                                                                                                                                                      |
| assistant `message.part.updated` (text, canonical sibling or legacy part delta) | `text_delta`                                                                                                                                                                |
| assistant text `message.part.delta` / `session.next.text.delta`                 | `text_delta`                                                                                                                                                                |
| reasoning `message.part.delta` / `session.next.reasoning.delta`                 | suppressed in favor of `thinking` snapshots                                                                                                                                 |
| `message.part.updated` (tool part)                                             | the lifecycle selected by [[opencode-16](#opencode-16)]                                                                                                                     |
| assistant `message.part.updated` (thinking)                                     | `thinking`                                                                                                                                                                  |
| `message.part.updated` (file part)                                              | `opencode:file_part` (extension)                                                                                                                                            |
| `message.part.updated` (image part)                                             | `opencode:image_part` (extension)                                                                                                                                           |
| `permission.updated` / `permission.asked`                                       | the headless outcome selected by [[opencode-20](#opencode-20)]                                                                                                              |
| `permission.replied`                                                            | the reply outcome selected by [[opencode-16](#opencode-16)]                                                                                                                 |
| `question.asked` / `question.v2.asked` | unsupported-question refusal selected by [[opencode-65](#opencode-65)] |
| `session.idle` or idle `session.status`                                          | the terminal selected by [[opencode-26](#opencode-26)]                                                                                                                      |
| `error` or `session.error`                                                       | the payload and state effect selected by [[opencode-27](#opencode-27)]                                                                                                      |
| absent or any other event type                                                   | no event                                                                                                                                                                    |

### opencode-24

When a run emits its first unified event, the adapter shall emit exactly one
`init` whose session identity comes from [[opencode-25](#opencode-25)] and whose
payload is selected by this matrix:

| Available state | `InitPayload` |
| --- | --- |
| normal setup reaches a usable SSE iterator | `model`: non-nullish requested model, otherwise non-empty wrapper model, otherwise `unknown`; `reportedModel` [[engine-27](../engine.md#engine-27)]: non-empty wrapper model only, otherwise omitted; `cwd`: non-nullish requested cwd, otherwise non-empty wrapper cwd, otherwise `process.cwd()`; `tools`: the wrapper's array entries that are non-empty strings or objects with non-empty string `name`; `capabilities.mode`: configured server mode; `capabilities.toolsKnown`: whether that tool list is non-empty; `capabilities.toolsSource`: `sdk` when known and `unavailable` otherwise |
| setup fails before normal init, including after a wrapper result with no usable stream | `model`: non-nullish requested model or `unknown`; no `reportedModel`; `cwd`: non-nullish requested cwd or `process.cwd()`; `tools: []`; configured `capabilities.mode`; `capabilities.toolsKnown: false`; `capabilities.toolsSource: 'unavailable'` |

### opencode-25

When the adapter selects a run or event session identity, it shall use the first
non-empty value in the applicable row and ignore generic stream-event `id`
fields:

| Selection | Priority |
| --- | --- |
| provisional run identity | inbound `AgentOptions.resume`, otherwise an identifier generated through [[engine-7](../engine.md#engine-7)] |
| wrapper result | `sessionId`, `session_id`, `threadId`, `thread_id`, top-level `id`, `session.id`, `thread.id` |
| stream envelope or its `data`, `info`, `message`, then `part` | `sessionID`, `sessionId`, `session_id`, `threadId`, `thread_id`, `session.id`, `thread.id`; for `session.created`, `session.updated`, or `session.deleted` only, fall back to `info.id` |
| unified event identity before a backend result is known | the provisional run identity |
| unified event identity after the wrapper identifies the backend session | that backend identity |

### opencode-26

While no terminal has been emitted, when a current-session `session.idle` or a
`session.status` whose nested `status.type` is `idle` arrives, the adapter shall
emit exactly one `done` selected by this matrix after flushing resolvable queued
content:

| State | Terminal payload |
| --- | --- |
| caller abort already observed | `status: 'interrupted'`, continuity from [[opencode-11](#opencode-11)], usage selected by [[opencode-21](#opencode-21)], and elapsed duration |
| an earlier `session.error` was observed | `status: 'error'` regardless of the idle event's status, continuity from [[opencode-11](#opencode-11)], its non-empty string `result`, exact usage from [[opencode-21](#opencode-21)], and first finite `durationMs`, `duration_ms`, or elapsed duration |
| no earlier session error | case-insensitive status `success` / `completed` / `ok` / absent / unrecognized → `success`; `interrupted` / `cancelled` / `aborted` → `interrupted`; `max_turns` / `maxturns` → `max_turns`; `max_budget` / `maxbudget` / `budget_exceeded` → `max_budget`; `error` / `failed` → `error`, with the same result, resume, usage, and duration selection as above |

### opencode-27

When a current-session `error` or `session.error` event arrives, the adapter
shall emit one `error` and update terminal state according to this matrix:

| Input | Normalized outcome |
| --- | --- |
| generic `error` | normalize the whole event and apply no terminal-status override |
| `session.error` | normalize `event.error` when non-nullish, otherwise the whole event, and remember an error-status override for the later idle terminal |
| code within the selected normalization source | first non-empty top-level `code`, nested `error.code`, or nested `error.type`; omit when none exists; replace upstream `SESSION_RESUME_REJECTED` with `OPENCODE_STREAM_ERROR` because provider codes do not establish pre-execution rejection [[engine-84](../engine.md#engine-84)] |
| message within the selected normalization source | first non-empty top-level `message`, nested `error.message`, `data.message`, or `error.data.message`; otherwise `OpenCode SDK error` |
| recoverability within the selected normalization source | `true` when its top-level or nested `error` has `recoverable: true` or `retryable: true`; otherwise `false` |

### opencode-28

While no terminal has been emitted, when setup or stream processing throws,
the adapter shall first emit [[opencode-24](#opencode-24)]'s `init` if needed,
flush resolvable queued content, and select this terminal sequence:

| State | Sequence |
| --- | --- |
| caller abort observed | one interrupted `done` with [[opencode-11](#opencode-11)] continuity, usage selected by [[opencode-21](#opencode-21)], and elapsed duration; no adapter error |
| selected nonempty resume; pre-prompt `session.get` returns HTTP 404 with typed `NotFoundError` and string `data.message` | recoverable `SESSION_RESUME_REJECTED` with that message, then one error `done` without a token; no prompt or fresh session [[engine-84](../engine.md#engine-84)] |
| other thrown `Error` | non-recoverable `OPENCODE_STREAM_ERROR` carrying its message, then one error `done` with ordinary failure continuity, usage selected by [[opencode-21](#opencode-21)], and elapsed duration |
| other thrown value | the same error sequence with message `OpenCode adapter failed during stream` |

### opencode-29

While no terminal has been emitted, when the SSE iterator ends, the adapter
shall flush resolvable queued content and select this terminal sequence:

| State | Sequence |
| --- | --- |
| caller abort observed | one interrupted `done` with [[opencode-11](#opencode-11)] continuity, usage selected by [[opencode-21](#opencode-21)], and elapsed duration |
| no caller abort | non-recoverable `MISSING_SESSION_IDLE` error with message `Protocol violation: OpenCode stream ended without session.idle`, then one error `done` with ordinary failure continuity, usage selected by [[opencode-21](#opencode-21)], and elapsed duration |

### opencode-75

When the adapter normalizes a failure, it shall attach the structured `outsideFailure` [[engine-147](../engine.md#engine-147)] selected by this matrix to that failure's unified `error` and, where the same failure determines an error `done`, to that terminal, per [DR-056](../../decisions/056-outside-run-failures.md):

| Eligible evidence | `outsideFailure` |
| --- | --- |
| native `ProviderAuthError` or `APIError.data.statusCode` equal to `401` | `{ kind: 'authentication' }` |
| native `APIError.data.statusCode` equal to `429` or provider body code `insufficient_quota` | `{ kind: 'rate_limit' }`, with `retryAtMs` when the provider response supplies valid retry guidance |
| native `APIError.data.statusCode` equal to `500`, `502`, `503`, `504`, or `529`; provider body code `server_is_overloaded` or `server_error`; native `APIError.data.metadata.code` equal to `ECONNRESET` or `ProviderHeaderTimeoutError` | `{ kind: 'unavailable' }` |
| in external mode [[opencode-4](#opencode-4)], a request to the configured `serverUrl` ends the run with `code` on the SDK exception or its direct `cause` equal to `ECONNREFUSED`, `ECONNRESET`, `EHOSTUNREACH`, `ENETUNREACH`, `ENOTFOUND`, `EAI_AGAIN`, `UND_ERR_CONNECT_TIMEOUT`, or `UND_ERR_SOCKET` | `{ kind: 'unavailable' }` |
| failure to reach the adapter's own managed server, or that child's unexpected exit [[opencode-10](#opencode-10)] | omit `outsideFailure` |
| inactivity timeout while the session still reports `retry` [[opencode-38](#opencode-38)] | omit `outsideFailure` |
| evidence matching different kinds, or no matching evidence | omit `outsideFailure` |

- Native errors come from the `error` member of a `session.error` payload in `properties` or `data` explicitly identifying the current root [[opencode-6](#opencode-6)].
- A synchronous SDK prompt result's `data.info.error` [[19]] can supply the same evidence for an existing failure with matching native error data where the returned assistant message identifies the current root and submitted prompt.
- Provider body codes are exact string values of `error.code` in a successfully decoded JSON object from `APIError.data.responseBody` [[35]], [[36]], with malformed and unrecognized bodies supplying no code evidence.
- Read provider `APIError.data.responseHeaders` case-insensitively in priority order: a nonnegative integer `retry-after-ms` delay in milliseconds, then a valid `Retry-After` HTTP date or nonnegative integer delay in seconds [[37]].
- Convert a delay to absolute epoch milliseconds using the time the adapter first observes that response, and use that same value on both events.
- Use the first header yielding a safe integer Unix timestamp in milliseconds, omitting `retryAtMs` if neither does.
- Evidence outside the matrix includes OpenCode route status and headers, bare provider `402` or `403`, `isRetryable`, prose, untyped timeouts, and SDK retry status or backoff `next`.
- An idle [[opencode-26](#opencode-26)] or recovered-idle [[opencode-38](#opencode-38)] error terminal determined by a session error takes the classification of the most recent session error that applied the override [[opencode-27](#opencode-27)], including omission for an unclassified cause.
- Evidence selection preserves existing event counts and terminal status.

### opencode-16

When the adapter receives a tool-part snapshot or correlated rejected permission
reply, it shall evolve that call through this matrix:

| Input or state | Unified outcome |
| --- | --- |
| call identity | first non-empty `part.callID`, `part.callId`, `part.toolUseId`, or `part.id`; otherwise an identifier generated through [[engine-7](../engine.md#engine-7)] |
| tool name | first non-empty `part.toolName`, `part.name`, string `part.tool`, or `part.tool.name`; otherwise `unknown_tool`, with every later non-fallback name replacing the retained name |
| input | first non-nullish `state.input`, `part.input`, `part.arguments`, `part.args`, or `part.tool.input`; any object, including an array, is preserved, any JSON object or array string is parsed, an invalid string becomes `{ raw: <string> }`, and null, a primitive, or a string decoding to one becomes `{}` |
| description | first non-empty `part.description` or `state.title`; omit when neither exists |
| `pending` | retain correlation without emitting a use |
| first non-pending snapshot before a result | one `tool_use` with the selected identity, name, input, and optional description; increment observed tool use once |
| first `completed` snapshot | ensure that use exists, then one success `tool_result` whose output is `state.output` or `null` |
| first `error` snapshot | ensure that use exists, then one error `tool_result` whose output is `state.error` or `null` |
| terminal snapshot with finite `state.time.start` and `.end` | `durationMs` is `end - start`; otherwise omit duration |
| repeated running or terminal snapshot | no duplicate use, result, or tool count |
| tool part without lifecycle state | one immediate use per selected identifier from the same selectors |
| rejected permission reply before a terminal result | one denied result with the call identity and tracked tool name, output from the first defined permission reason, event reason, permission output, event output, or `null`; suppress any later result and any use that would follow the denial |
| rejected permission reply after a terminal result | no denied result |

### opencode-17

When conversational part and message-role events interleave, the adapter shall
apply this ordered correlation matrix after [[opencode-6](#opencode-6)] session
filtering:

| Event state | Outcome |
| --- | --- |
| role from top-level `role`, `info.role`, or `message.role`, case-insensitively `assistant` | emit that message's `text`, `text_delta`, and `thinking` content without comparing its bytes to the prompt |
| corresponding role is `user` | discard its content |
| identified part arrives before role | hold it until the role resolves |
| later message resolves while earlier content is held | keep global stream order until the earlier entry resolves or is removed |
| terminal completion with unresolved roles | discard unresolved entries and release later known assistant content in original order |
| legacy content with no message identifier | preserve ordinary normalization while respecting the same ordering gate |
| `message.removed` identifies held content | discard it, release any newly unblocked events, and release its retained payload |
| metadata from another session | neither release nor discard current-session content |

### opencode-19

When OpenCode content deltas and settled snapshots interleave, the adapter shall
normalize them through this correlation matrix:

| Input or state | Outcome |
| --- | --- |
| v1 `message.part.updated` | classify the sibling `delta`, otherwise legacy `part.delta`, from `part.type` |
| v2 `session.next.text.delta` / `session.next.reasoning.delta` | classify from the event type and correlate `textID` / `reasoningID` with the settled part identifier |
| generic v2 `message.part.delta` with known inline or correlated part type | classify by that type, never by `field` alone |
| assistant text delta | `text_delta` |
| reasoning delta | no delta event; retain the settled snapshot as the single `thinking` representation |
| user delta | suppress per [[opencode-17](#opencode-17)] |
| generic delta preceding its part metadata | hold by part identifier, then release or suppress when type resolves |
| generic delta with no correlatable identifier or type | discard immediately without blocking later content |
| generic delta whose type never resolves | discard at terminal rather than defaulting to output |
| repeated settled snapshot with the same part identifier, kind, and content | emit at most once |
| settled text exactly reconstructed by emitted deltas for its part | suppress the snapshot so semantic output appears once |
| interleaved part identifiers | preserve independent state and original stream order even when later metadata resolves first |
| part removal | release queued payloads and clear pending deltas, emitted-delta history, settled history, and classification state |
| owning-message removal | clear the same state for all of its parts without requiring individual removals |

### Session Filtering

### opencode-6

While OpenCode's global SSE stream multiplexes sessions [[2]], the adapter shall
select event visibility through this matrix:

| Event scope | Visibility |
| --- | --- |
| current root session | ordinary output and control processing |
| no explicit session or thread identity | pass through because many global event kinds are untagged |
| run-owned descendant | permission control only through [[opencode-20](#opencode-20)] and lifecycle ownership only through [[opencode-56](#opencode-56)]; no ordinary child conversation |
| unrelated identified session | no output or control processing |
| same OpenCode session concurrently driven by another invocation/client, or receiving delayed background work from an earlier invocation [[16]] | no turn-level isolation guarantee because the stream exposes no turn identity; callers needing [[engine-18](../engine.md#engine-18)] concurrency use distinct sessions |

### Permission Mapping

### opencode-7

When the exported permission mapper receives the closed
[[engine-21](../engine.md#engine-21)] policy-mode set under [[engine-52](../engine.md#engine-52)], it shall select OpenCode
permission controls through this exhaustive [DR-005](../../decisions/005-per-adapter-permission-configuration.md)
matrix, mapping `fileWrite` → `edit`, `shellExecute` → `bash`, and
`networkAccess` → `webfetch`:

| Policy | Mapping and headless posture |
| --- | --- |
| missing | no adapter-generated permission control; preserve OpenCode defaults |
| supplied with omitted mode, including `{}` | normalize every omitted capability to `ask`, retaining the distinction from a missing policy |
| supplied with omitted mode and capability values | map every present value and normalize every omitted capability to `ask` |
| `mode: 'auto'` without capability values | no wildcard or capability rule; preserve native and user-configured rules and answer only surviving asks `once` through [[opencode-20](#opencode-20)] |
| `mode: 'auto'` with capability values | map only present values, leave omitted values absent, append no wildcard, and apply the same surviving-ask response posture |
| `mode: 'bypass'` with absent or valid `writablePaths` | reject with the SDK/server-architecture diagnostic because no unchecked-bypass route exists; a direct mapper call rejects immediately, while `run()` rejects before browser preparation for MCP admission and otherwise after SDK loading but before managed spawn, client creation, session work, subscription, or prompt |
| any mode with invalid `writablePaths` | [[opencode-31](#opencode-31)] validation rejects before mode-specific mapping |

### opencode-31

When a `PermissionPolicy` carries `writablePaths`, the adapter shall select its
independent reporting surface through this matrix:

| Input | `WritablePathsPermissionMapping` |
| --- | --- |
| absent or empty | omitted per [[engine-54](../engine.md#engine-54)] |
| valid non-empty entries | canonical [[engine-53](../engine.md#engine-53)] paths with `enforcement: 'ambient'` per [[engine-54](../engine.md#engine-54)], leaving the OpenCode permission rules unchanged |
| invalid entry | reject under [[engine-53](../engine.md#engine-53)] validation |

`ambient` records that this is not confinement: OpenCode retains host
filesystem authority, `external_directory` remains a tool-approval rule, and
native auto can answer a surviving ask `once`.

### opencode-20

While a headless run receives `permission.updated` or `permission.asked` for
its root or a descendant owned through [[opencode-56](#opencode-56)], the
adapter shall resolve each provider-pending native request once through this
outcome matrix, including unknown permission names:

| State | Observable outcome |
| --- | --- |
| `mode: 'auto'` or an admitted-tool match through [[opencode-61](#opencode-61)], without an explicit deny for that capability, and the `once` reply succeeds | no `permission_request`; after confirmation, exactly one `opencode:permission_decision` with native request and session identifiers, permission name, patterns, correlated tool-use identifier, `decision: 'once'`, `automated: true`, normalized input, and optional reason |
| outside auto mode without an admitted-tool match or explicit capability deny, with a host approval handler and an authoritative pending registry | await one host decision through the per-call handler [[approvals-1](../approvals.md#approvals-1)] with the exact operation and scope [[approvals-2](../approvals.md#approvals-2)], then revalidate session, native request, tool-call identity, permission, patterns, and normalized input before replying `once` for approval or `reject` for denial; no automated-decision extension |
| an explicit capability deny, or outside auto mode without an admitted-tool match or actionable host route, after the registry confirms pending and before any reply attempt or failure | one `permission_request` with normalized tool name, correlation identifier, input, and optional reason, followed by `reject`; no automated-decision extension |
| host waiting ends but the native request disappeared or any operation identity field changed | no reply to that native identity and no automated-decision extension |
| host decision pending | recheck the exact pending identity once per second, with each lookup bounded to five seconds; disappearance or mutation cancels the host request, lookup failure cancels it and takes the permission-reply failure path, and settlement cancels outstanding monitoring I/O without charging human waiting or monitoring to the shared initial-lookup/revalidation/reply budget |
| composite session/request identity absent from OpenCode's pending-permission registry, including a replay after its matching `permission.replied` | no reply or event [[6]] |
| provider removes the request after the pending lookup but before the reply arrives | treat its exact `PermissionNotFoundError` as already resolved, retain the active denial correlation until matching native confirmation or terminal cleanup, and emit no error or automated-decision extension [[6]] |
| same composite session/request identity repeated before its matching `permission.replied` is observed | no second reply or event |
| same composite identity is provider-pending again after the earlier lifecycle's matching `permission.replied` | resolve it once as a later native request lifecycle [[6]] |
| unrelated session tree | no response or event per [[opencode-6](#opencode-6)] |
| missing request identifier | non-recoverable `OPENCODE_PERMISSION_REQUEST_INVALID` naming session, missing request, and permission, then error `done` |
| pending-registry lookup, post-decision revalidation, or reply route unavailable, rejected, an SDK-result error, or their one shared provider-operation budget consumes five seconds | non-recoverable `OPENCODE_PERMISSION_REPLY_FAILED` naming session, request, permission, and failure, then error `done`; host waiting and downstream event-consumption suspension consume none of that budget, and an already-settled operation wins against an exhausted budget |
| caller abort before or during response | one interrupted `done` with no automated-decision extension |

Failed, timed-out, and aborted paths use [[opencode-35](#opencode-35)] transport
cancellation before cleanup.

### opencode-13

Where `PermissionPolicy` is absent, the adapter shall omit adapter-generated
permission data from fresh-session creation, resumed-session updates, and
prompt requests on every supported SDK path so OpenCode's native defaults
remain in effect.

### Server Lifecycle

### opencode-8

Where managed mode is configured, when a mapped run reaches server startup, the
adapter shall spawn `opencode serve` with the configured URL's `--hostname` and
`--port`, the requested working directory, and piped stdio, wait within the
configured readiness timeout for either output stream to announce an HTTP(S)
URL, then connect the SDK client to that URL [[2]].

### opencode-9

When a managed run begins with or receives caller `AbortSignal` cancellation,
the adapter shall select this phase-specific outcome:

| Cancellation phase | Outcome |
| --- | --- |
| already aborted before SDK loading | start no SDK or backend work; yield [[engine-73](../engine.md#engine-73)] `done` with `status: 'interrupted'`; send no child signal |
| pending SDK loading | preempt the wait; start no managed child, client, session, or prompt work; yield the interrupted `done`; send no child signal |
| pending CLI probe | abort the run-owned probe signal and preempt the wait; start no managed child, client, session, or prompt work; yield the interrupted `done`; send no server child signal |
| skill preparation before managed spawn | stop preparation; start no managed child, client, session, or prompt work; yield the interrupted `done`; send no child signal |
| managed readiness after child spawn | abort the run-owned readiness signal and preempt the wait even when it does not settle; start no client, session, or prompt work; yield the interrupted `done`; only afterwards send `SIGTERM` and complete [[opencode-36](#opencode-36)]'s bounded teardown |
| client, session, prompt, or stream work already active | preempt the active operation or wait; yield the interrupted `done`; only afterwards send `SIGTERM` and complete bounded teardown |

### opencode-10

When the managed server exits unexpectedly before readiness or while the
adapter awaits its SSE stream, the adapter shall select this outcome: absent a
concurrent caller abort, a non-recoverable `OPENCODE_SERVER_EXIT` error naming
code and signal followed by one error `done`; after caller abort is observed,
only [[opencode-39](#opencode-39)]'s interrupted terminal; then
[[opencode-36](#opencode-36)] cleanup in either case.

### opencode-18

When `OpenCodeAdapterConfig.eventInactivityTimeoutMs` is constructed, the
adapter shall select its relevant-event deadline through this matrix:

| Configuration | Outcome |
| --- | --- |
| omitted | 300,000 ms |
| finite number greater than zero | that value |
| zero, negative, non-finite, or non-numeric | reject configuration |

### opencode-37

While awaiting OpenCode's global SSE stream, the adapter shall carry
[[opencode-18](#opencode-18)]'s deadline as a monotonic active-wait budget
through this matrix:

| Activity | Budget effect |
| --- | --- |
| current root or run-owned descendant event | reset to the configured deadline, even though ordinary descendant conversation remains filtered by [[opencode-6](#opencode-6)] |
| unrelated tagged event or untagged global pass-through event | no reset |
| event normalization or downstream suspension at a yield | no consumption |
| buffered relevant event ready when the consumer resumes | process before recovery |
| always-ready non-relevant backlog | continue consuming the carried active-wait budget |
| delay above the host timer maximum | split into safe chunks without early expiry |

### opencode-38

When [[opencode-37](#opencode-37)]'s relevant-event deadline expires, the
adapter shall cancel the pending SSE read, bound a current-session status query
to the lesser of 10,000 ms and the configured deadline, and select this recovery
outcome:

| Status outcome | Terminal sequence |
| --- | --- |
| `idle`, including omission from OpenCode's status map | one recoverable `OPENCODE_INACTIVITY_IDLE_RECOVERED` diagnostic, then one success `done`, or error `done` when an earlier session error requires it |
| `busy`, `retry`, or another non-idle state | bounded session abort, one non-recoverable `OPENCODE_INACTIVITY_TIMEOUT` diagnostic, then one error `done` |
| status request fails or times out | bounded best-effort session abort, one non-recoverable `OPENCODE_INACTIVITY_STATUS_QUERY_FAILED` diagnostic, then one error `done` |

Each diagnostic identifies the session, last relevant event, elapsed
inactivity, configured deadline, server mode and state, queried state or query
failure, and attempted session-abort outcome.

### opencode-39

When caller abort races a pending SSE read, status query, inactivity recovery,
or ready terminal event in either server mode, the adapter shall give the
observed caller abort precedence and emit exactly one interrupted `done`.

### Resume Token

### opencode-11

When the adapter emits terminal `done`, it shall select
`DonePayload.resumeToken` through this [DR-003](../../decisions/003-role-scoped-session-management.md)
matrix:

| Terminal state | Resume token |
| --- | --- |
| backend session identifier observed | the latest observed backend identifier |
| interrupted before a backend identifier and inbound `AgentOptions.resume` is non-empty | the inbound value |
| interrupted before a backend identifier and no non-empty inbound value | omitted |
| successful, max-turn, or max-budget terminal before a backend identifier | omitted |
| non-interrupted failure before a backend identifier, including rejected stale resume | omitted so [[engine-6](../engine.md#engine-6)] clears the stale value |

### Options Mapping

### opencode-12

Per [DR-009](../../decisions/009-adapter-scoped-effort-vocabularies.md), when a
portable `AgentOptions.effort` from [[engine-39](../engine.md#engine-39)] is
provided with a `provider/model` selection, the adapter shall put on the prompt
body, for both fresh and resumed sessions, the variant this matrix selects from
the selected model's variants in the connected-provider catalog the server
reports for the run's directory, read before prompt dispatch within 10,000 ms,
because a variant the model does not advertise has no effect [[1]][[17]][[18]]:

| Selected model in the catalog | Variant |
| --- | --- |
| advertises a variant named the requested effort | that variant |
| advertises variants named by other [[engine-39](../engine.md#engine-39)] values only | the advertised ladder value nearest the requested effort in [[engine-39](../engine.md#engine-39)]'s order, the greater on a tie, per [[engine-42](../engine.md#engine-42)] |
| listed without a variant named by an [[engine-39](../engine.md#engine-39)] value | unset, because the model offers no mappable effort control |
| catalog unreadable, malformed, or late, or the model absent from it | the documented provider variant below, otherwise unset |

| `AgentOptions.effort` | Anthropic | OpenAI    | Google | Other |
| --------------------- | --------- | --------- | ------ | ----- |
| `minimal`             | `high`    | `minimal` | `low`  | unset |
| `low`                 | `high`    | `low`     | `low`  | unset |
| `medium`              | `high`    | `medium`  | `low`  | unset |
| `high`                | `high`    | `high`    | `high` | unset |
| `xhigh`               | `max`     | `xhigh`   | `high` | unset |
| `max`                 | `max`     | `xhigh`   | `high` | unset |

The documented table is the nearest documented provider variant under
[[engine-42](../engine.md#engine-42)], used only where the model's own variants
cannot be read, while an unmatched provider leaves the field unset for
`opencode.jsonc`.

### opencode-14

When effort selection does not use [[opencode-12](#opencode-12)]'s mapping, the
adapter shall apply this matrix:

| Input | Outcome |
| --- | --- |
| effort omitted | no prompt-body `variant`, preserving OpenCode and user defaults |
| valid effort with absent model or a model lacking a provider prefix | no prompt-body `variant` |
| value outside the OpenCode vocabulary, including `ultracode` or `ultra` | reject before prompting with [[engine-50](../engine.md#engine-50)]'s metadata-backed adapter and allowed-values error |

### opencode-15

When tool-list input reaches an OpenCode surface, the adapter shall enforce
[[engine-17](../engine.md#engine-17)]'s exact-identifier boundary through this
matrix:

| Input | Outcome |
| --- | --- |
| `AgentOptions.allowedTools` or `disallowedTools` explicitly present, including `[]` | reject before SDK loading or backend work |
| either field passed to the exported permission mapper | reject before returning a provider mapping |
| direct compatibility-wrapper prompt `tools` value | reject before session creation, update, subscription, or prompt |
| both option fields omitted and no direct wrapper value | send no prompt `tools` data, preserving OpenCode's native available-tool surface |

> OpenCode 1.18.33's prompt `tools` field is deprecated as an independent
> control: the provider converts its booleans into persistent session permission
> rules, replacing prior session rules [[5]].
> Because permission evaluation is last-match-wins and session rules follow agent
> rules, an enabled tool can override a native or explicitly supplied deny, and a
> prompt-scoped request can change a resumed session after that cligent call ends
> [[6]][[7]].
> The provider also canonicalizes some tool identifiers to shared permission
> names, so this surface cannot guarantee exact per-call identifiers [[6]].

### opencode-44

When `run()` handles ordinary options, the adapter shall select through this
matrix:

| Portable input | OpenCode outcome |
| --- | --- |
| prompt | one native text part with the exact string, followed by any [[opencode-58](#opencode-58)] file parts, and a fresh adapter-owned native-format `messageID`, returned only as internal wrapper provenance for question control; no caller identifier is accepted [[14]][[22]] |
| non-empty `cwd` | wrapper `cwd` and the version-specific request placement in [[opencode-41](#opencode-41)]; omit provider directory data for absent or empty `cwd` |
| any model string containing `/` | split at its first slash into native `{ providerID, modelID }`, including an empty side |
| non-empty model without `/` | pass through unchanged |
| absent or empty model | omit the native model |
| explicitly present `maxTurns`, including zero | reject before SDK loading or backend work because OpenCode 1.18.33 exposes the ceiling only through persistent agent configuration, not an exact per-run control [[5]], as settled by [DR-002](../../decisions/002-unified-event-stream-and-adapter-interface.md) |
| omitted `maxTurns` | send no turn-limit request member |
| any `maxBudgetUsd` | no OpenCode request member because this runtime has no corresponding control |
| non-empty resume | select the existing session rather than create one |
| permission, effort, or tool-list input | the outcomes in [[opencode-7](#opencode-7)], [[opencode-12](#opencode-12)], [[opencode-14](#opencode-14)], and [[opencode-15](#opencode-15)] |

### opencode-58

When a run receives per-call local attachments [[attachments-1](../attachments.md#attachments-1)], the adapter shall transport the files validated under [[attachments-2](../attachments.md#attachments-2)] through this matrix:

| Input or SDK path | Outcome |
| --- | --- |
| `image/*`, `audio/*`, `video/*`, `application/pdf`, or `text/plain` | read local bytes before backend work and append one native `{ type: 'file', mime, filename, url }` part per attachment in caller order, with the resolved MIME, basename, and `data:<mime>;base64,<bytes>` URL [[5]][[19]] |
| managed or external server, v1 or v2 SDK, asynchronous or synchronous prompt route | the same inline file parts, without requiring the server to access the caller's local paths |
| legacy direct `run` or `query` client without the native session wrapper | fail before session or prompt execution rather than silently dropping attachments |
| omitted or empty attachments | unchanged text-only prompt |
| selected provider or model cannot interpret a transported file | preserve native eligibility handling; OpenCode may substitute model-visible error text for unsupported modalities [[20]] |


### Token Accounting

### opencode-21

When terminal `done` reports authentic OpenCode usage, the adapter shall build
the public [[engine-31](../engine.md#engine-31)] shape from
[[opencode-45](#opencode-45)] through [[opencode-51](#opencode-51)] through this
matrix:

| Ledger state | Report |
| --- | --- |
| no proven prompt boundary or no authentic valid step | omit `tokens` rather than attribute across an unproved boundary or publish placeholders |
| at least one exact valid causal step, but any causal step is malformed or ambiguous, hidden-request suppression is unproved, or a causal descendant remains active | [[engine-58](../engine.md#engine-58)] `tokens.coverage: 'partial'` with the exact valid subset |
| every causal step is canonical and valid, hidden-request boundaries are proved, and every causal descendant is settled | [[engine-58](../engine.md#engine-58)] `tokens.coverage: 'complete'` |
| each valid canonical step | one [[engine-59](../engine.md#engine-59)] record with `requests: 1` per [[engine-60](../engine.md#engine-60)], inclusive input and output totals, exact details per [[engine-57](../engine.md#engine-57)], owning-message provider/model when known, and its finite non-negative cost as USD `agent-estimate` under [[engine-61](../engine.md#engine-61)] when present [[8]] |
| generic idle usage aliases | ignore because the idle event is not an authenticated accounting source |
| complete coverage and every causal step has a valid cost, including measured zero | whole-run [[engine-61](../engine.md#engine-61)] USD `agent-estimate` cost equal to the step sum |
| incomplete coverage or any causal step lacks a valid cost | omit whole-run cost independently of exact token records per [[engine-62](../engine.md#engine-62)] |

### Permission Transport

### opencode-32

When the private provider-default permission-reset sentinel reaches the
compatibility wrapper, it shall clear prior session controls through this
matrix without exposing the sentinel to the SDK:

| SDK path | Reset placement |
| --- | --- |
| legacy fresh or resumed session | an empty `permission` object on the prompt |
| v2 fresh session | an empty `PermissionRuleset` on `session.create` |
| v2 resumed session | an empty `PermissionRuleset` on `session.update` before the prompt |

### opencode-63

When the adapter receives native file output, it shall emit normalized `media` events [[engine-100](../engine.md#engine-100)] through this matrix, resolving each native URL, MIME type, and optional filename through [[media-2](../media.md#media-2)] without reading server-local paths:

| Native content | Selection |
| --- | --- |
| first completed tool snapshot with `state.attachments` | preserve the tool result, then emit its attachment files in order with the correlated `toolUseId` |
| repeated terminal snapshot | no repeated attachment event |
| assistant `file` / `file_part` with a URL | retain its extension event and emit media through the role and ordering gate from [[opencode-17](#opencode-17)] |
| repeated identical file snapshot with a native part identifier | one normalized media event until that part or its owning message is removed |
| user file or file whose message role remains unresolved at completion | no normalized media event |

### opencode-61

When a run supplies MCP servers or selects the browser preset, the adapter shall admit them only into its managed child server, preparing through [[mcp-1](../mcp.md#mcp-1)], [[mcp-2](../mcp.md#mcp-2)], and [[mcp-3](../mcp.md#mcp-3)] and selecting this matrix before session or prompt work [[21]]:

| State or entry | Outcome |
| --- | --- |
| external-server mode with a non-empty map or browser | reject before browser preparation because the registry is shared across sessions |
| unsupported permission or effort controls with admitted MCP | reject before browser preparation |
| stdio | call native `mcp.add` with the selected name and `{ type: 'local', command: [command, ...args], environment?, enabled: true }` |
| HTTP | call native `mcp.add` with `{ type: 'remote', url, headers?, oauth: false, enabled: true }` |
| selected server registration errors or its returned status is not `connected` | fail setup before session or prompt; never silently proceed with missing tools |
| injected client lacks registration support | setup failure before prompt |
| absent or empty map without browser | no MCP registration |
| native v1 or v2 registration | retain the effective directory and run cancellation signal |
| same-named native server | replace its configuration |
| unrelated native server | retain its availability |
| surviving permission ask whose native tool name matches an admitted server prefix, with every matching server prefix in the returned registry admitted | automated once response through [[opencode-20](#opencode-20)] |
| ambiguous ambient prefix or no admitted match | ordinary headless policy |
| native hard denial | retain native authority |

### opencode-65

When a live stream exposes `question.asked` or `question.v2.asked`, the adapter shall decline unsupported structured input [[approvals-6](../approvals.md#approvals-6)] according to this matrix without changing native permission policy or invoking the host approval handler:

| Case                                                                                                                                                                        | Outcome                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| native tool message is an assistant whose `parentID` equals this invocation's exact dispatched prompt ID [[opencode-44](#opencode-44)], or an explicitly owned descendant on the adapter-owned managed server | compare native request ID, session, complete questions, and tool message/call identity against the corresponding authoritative pending registry immediately before rejecting the exact request, with no fabricated answer or persistent grant |
| already owned session, but current-prompt ownership not yet proven                                                                                                                                                    | retain the observation for reconsideration after later stream metadata; shared external-server ancestry alone never authorizes rejection or a question-triggered native abort                                                                                |
| unrelated, removed, or changed pending operation                                                                                                                            | no native response; a matching typed `QuestionNotFoundError` during rejection is an already resolved request                                                                                                                                  |
| confirmed rejection                                                                                                                                                         | allow the native tool result and ordinary native settlement to establish the outcome; no synthesized successful answer                                                                                                                       |
| proved-current request with missing request ID, malformed supplied tool message/call identity, or unavailable, malformed, failed, or unconfirmed registry/rejection route                                                     | cancel native I/O, attempt bounded active-session abort, and emit `OPENCODE_QUESTION_REPLY_FAILED` followed by one error terminal, unless caller cancellation requires interruption [[opencode-9](#opencode-9)]                               |
| lookup and rejection waiting                                                                                                                                                | share one five-second provider-operation budget and the invocation's cancellation signal, with failure cleanup before terminal output                                                                                                         |

### Skills

### opencode-67

When a run supplies skills, the adapter shall deliver the prepared list [[skills-2](../skills.md#skills-2)] only into its managed child server and select this matrix before managed spawn per [DR-036](../../decisions/036-cross-agent-skill-installation.md), [[23]], [[24]], [[25]], [[26]], and [[27]]:

| State or entry | Outcome |
| --- | --- |
| external-server mode with a non-empty list | reject before browser preparation because the server's configuration and skill discovery cache are fixed outside the run |
| carrier root | a `skills` directory, materialized under [[skills-3](../skills.md#skills-3)], inside a new private (`0700`) temporary directory whose `staging` sibling holds the temporary-name writes of [[skills-3](../skills.md#skills-3)], both removed with that directory [[opencode-71](#opencode-71)] |
| child environment | the parent environment with `OPENCODE_CONFIG_CONTENT` set to the caller's `OPENCODE_CONFIG_CONTENT`, an empty value treated as absent and any other parsed as JSONC into an object, with the run's `<carrier root>/<name>` paths appended to the caller's `skills` array where it is one and otherwise to `skills.paths`, every caller entry kept ahead of the run's and otherwise unchanged, placeholders included, because the runtime substitutes variables in that text before it parses and classifies a `skills` array [[29]][[30]]; a non-empty caller value whose parse is not an object, or whose present `skills` is neither an array nor an object with an absent or array `paths`, is a setup failure before spawn naming that variable, because the run's paths would otherwise replace a caller entry; [[opencode-72](#opencode-72)] adds its arrays where it turns native discovery off |
| configured `skills.paths` in the user's or project's configuration files | replaced for the run, because inline configuration replaces arrays [[25]] |
| listed name | `<name>`; a same-named skill the server discovers elsewhere wins or loses nondeterministically [[26]], which [[opencode-69](#opencode-69)] detects |
| `skill` permission | unchanged, because [[opencode-7](#opencode-7)] emits no rule for it, so the native default allow applies [[27]] and a user `permission.skill` rule retains native authority |

### opencode-69

Where a managed run supplies skills [[opencode-67](#opencode-67)], when the server reports readiness, the adapter shall list the server's skills for the effective directory [[28]] before session creation and select this outcome:

| Listing | Outcome |
| --- | --- |
| every run skill listed with `location` `<carrier root>/<name>/SKILL.md` | continue to session creation |
| a run skill missing or listed at another location | setup failure before session or prompt work, naming each missing or displaced skill, never silently proceeding |
| client without the listing route, or listing request rejected, malformed by not being an array of entries each with a string `name` and `location`, unsettled within five seconds, or ended by the server's exit | setup failure before session or prompt work, naming the skill listing and its failure |

### opencode-71

When a run with skills [[opencode-67](#opencode-67)] ends, the adapter shall remove the carrier root, its `staging` sibling, and their temporary directory through the shared carrier removal [[skills-4](../skills.md#skills-4)]: after [[opencode-36](#opencode-36)]'s teardown completes where the server was spawned, and otherwise before its terminal or rejection leaves the adapter.

### opencode-72

When a run selects `nativeSkills: false` [[skills-10](../skills.md#skills-10)], the adapter shall select this matrix before managed spawn per [DR-037](../../decisions/037-per-run-native-skill-switch.md), [[25]], [[30]], [[31]], and [[32]]:

| State or entry | Outcome |
| --- | --- |
| external-server mode | reject before browser preparation, naming `nativeSkills`, because the server's environment, configuration, and skill discovery are fixed outside the run |
| child environment's `OPENCODE_DISABLE_EXTERNAL_SKILLS` | `1`, replacing any inherited value, which drops the `.claude/skills` and `.agents/skills` sources in the home and in every directory from the working directory to the worktree, and nothing else, and which the runtime reads as a strict boolean whose other spellings fail the server's start |
| child environment's `OPENCODE_CONFIG_CONTENT` | the value [[opencode-67](#opencode-67)] builds for a run with skills, otherwise the caller's value as [[opencode-67](#opencode-67)] parses it, or `{}` where absent or empty, holding a `skills` the runtime reads as both a path and a URL array, so that inline configuration replaces the arrays of the configuration files: an array `skills` kept, because the runtime classifies its entries into both, and otherwise an object `skills` whose `paths` and `urls` keep the caller's arrays and are empty arrays where absent |
| a caller value whose parse is not an object, or whose present `skills` is neither an array nor an object whose present `paths` and `urls` are arrays | setup failure before spawn naming that variable, as [[opencode-67](#opencode-67)] fails one |
| skill folders of every configuration directory (the global configuration directory, `OPENCODE_CONFIG_DIR`, and each `.opencode`) [[33]], `skills.paths` and `skills.urls` from the account organization, managed, or macOS managed-preferences configuration, the built-in skill, and `permission.skill` | unchanged, because no per-run lever short of redirecting configuration reaches those folders, those configuration layers merge after inline configuration [[34]], and nothing reaches the built-in |

## Internal Behavior

### opencode-33

When the compatibility wrapper delivers the mapping from
[[opencode-7](#opencode-7)], it shall select this version-specific SDK surface:

| Mapping and SDK path | Delivery |
| --- | --- |
| absent policy | no creation, update, or prompt permission member per [[opencode-13](#opencode-13)] |
| legacy path with a supplied policy | permission object on the prompt, not session creation |
| v2 fresh session with a supplied policy | equivalent wildcard-pattern `PermissionRuleset` entries on `session.create`, not the prompt |
| v2 resumed session with a supplied policy | equivalent entries on `session.update` before prompting, not the prompt |
| private reset sentinel | the empty surfaces in [[opencode-32](#opencode-32)] |

### opencode-34

Before prompting a resumed root, the compatibility wrapper shall discover its
pre-existing session tree through the version-correct `session.children` route
under one whole-traversal deadline through this matrix:

| Discovery result | Outcome |
| --- | --- |
| resumed root | include as owned and inspect its children |
| child array entry with a non-empty `id` | include as owned and recursively inspect its children |
| child array entry without a non-empty `id` | ignore |
| unavailable route, non-array result, failure, abort, or deadline expiry | fail before prompt dispatch |

### opencode-57

When session-ownership evidence reaches an active run, the adapter shall evolve
its run-owned control scope through this matrix:

| Evidence | Ownership effect |
| --- | --- |
| wrapper result | include the selected root and every non-empty identifier discovered through [[opencode-34](#opencode-34)] |
| valid task part in an owned session naming a distinct child session | include that child, even when it resumes an older session outside the root ancestry |
| ordered `session.created` or `session.updated` with a non-empty identifier and an already-owned parent | include the identified child on fresh and resumed runs |
| `session.deleted` for an owned non-root session | remove that descendant |
| unrelated or malformed ownership evidence | leave the scope unchanged |

### opencode-35

For a run that awaits SSE or a permission response, the adapter shall keep one
run-owned abort signal and lifecycle-bounded permission state through this
matrix:

| Transition | State effect |
| --- | --- |
| first owned request | retain its composite session/request key and denial correlation while one re-armed response waiter is active |
| same request repeated before native confirmation | start no second response waiter and preserve the original correlation |
| accepted response or exact reply-time disappearance awaiting observation of its matching `permission.replied` | retain the active correlation until that native confirmation [[6]], with no completed-response tombstone |
| matching `permission.replied` | use the active correlation for denial, then release that mapping so completed responses retain no state |
| inactive ask | consult OpenCode's pending-permission registry and any ensuing reply under one shared five-second provider-operation budget that excludes downstream suspension at the yielded `permission_request`; ignore an absent request and retain a present request only as active state [[6]] |
| failed registry lookup or reply, exhausted shared operation budget, or caller-aborted operation | cancel response and stream I/O, release its active key and response waiter, close the iterator during bounded terminal cleanup, and release the caller listener |
| terminal cleanup | clear every remaining active key and response waiter |

### Managed Resource Ownership

### opencode-36

After any managed terminal path, the adapter shall perform teardown in this
order: request child `SIGTERM`; independently bound iterator return, client
close, and client shutdown even when an earlier phase rejects; after a bounded
grace send `SIGKILL` if the child remains alive; and bound the final close wait.

### opencode-40

When caller abort occurs during SDK session creation or prompt dispatch, the
adapter shall propagate cancellation through supported request surfaces, bound
the race wait, capture any concurrently returned session and iterator, abort
the known session, return every eager iterator opened before dispatch, remove
the dispatch listener on every exit, and preserve a backend identifier created
before the abort as [[opencode-11](#opencode-11)]'s interrupted resume token.

### opencode-41

When a compatibility-wrapper operation carries a non-empty run working
directory, it shall place that directory through this SDK-version matrix:

| Operation | Legacy SDK | v2 SDK |
| --- | --- | --- |
| session create, get, update, children, prompt, status, or abort | top-level `query.directory`, never the request body | top-level `directory` |
| event subscription | top-level `query.directory` | top-level `directory` |
| owned managed-instance disposal | `query.directory` | `directory` |

### opencode-42

After every terminal or failed-dispatch path, the adapter shall abort and
return the active iterator, make independently bounded client close, shutdown,
and owned managed-instance disposal attempts despite earlier rejection, leave
an external server's shared instance undisposed, remove run and dispatch abort
listeners, release content and permission correlation state, and then complete
[[opencode-36](#opencode-36)] for an owned managed child.

### opencode-43

When caller interruption or non-idle inactivity occurs after a backend session
is known, the adapter shall start one bounded session-abort attempt, retain it
through post-terminal cleanup without delaying interrupted `done` beyond the
engine abort-drain window, begin managed process termination only after that
terminal, and leave an external caller-owned server running.

### Causal Accounting

### opencode-45

Before dispatching the prompt, the compatibility wrapper shall subscribe to
the live non-replaying event stream, eagerly request its first event, wait only
within a bounded connection grace, and transfer that first result plus the
remaining iterator without dropping any event published after subscription.

### opencode-46

When selecting the invocation's causal prompt boundary, the adapter shall apply
this matrix under [[opencode-6](#opencode-6)]'s single-writer constraint [[14]][[15]][[16]]:

| Evidence | Boundary outcome |
| --- | --- |
| unique root-session user message carrying the exact submitted text | its native message identifier |
| message known to be assistant, even with identical text | ineligible |
| message whose role was never observed | eligible |
| multiple matching eligible root messages | unproved rather than guessed |
| invocation created the root session, including absent or empty resume | if text proof is unavailable, first non-background root user sighting or identifier named as a root assistant's `parentID` |
| non-empty inbound resume | no ordering fallback |
| synthetic background result | never the invocation boundary |

### opencode-47

After [[opencode-46](#opencode-46)] proves a boundary, the adapter shall build
the invocation ledger through this matrix before applying
[[opencode-6](#opencode-6)]'s root-only conversation filter:

| Causal or step state | Ledger effect |
| --- | --- |
| same-session assistant whose `parentID` names a causal prompt | mark that assistant message causal [[15]] |
| valid non-reused task part on a causal assistant naming a distinct child session | mark the next ordered non-internal user prompt in that child after the task causal and repeat the parent/task propagation through descendants |
| canonical step-finish in the root or causally linked owned descendant | key by native session and part identifier |
| identical keyed repeat | count once |
| changed keyed snapshot | replace rather than add |
| removal after completion | retain the billed request |
| foreign, merely pre-existing, unscoped, or not causally linked activity | exclude |
| tagged owned step missing canonical session, part, or owning-message identity, or whose owning message belongs to another session | exclude and make exact coverage partial |
| wholly untagged step | exclude as unscoped without itself making coverage partial |

### opencode-48

Before prompt dispatch, the wrapper shall suppress OpenCode's hidden title-model
request through this matrix, making exact observed accounting partial whenever
suppression cannot be proved [[9]]:

| Root state | Action |
| --- | --- |
| fresh | create with a static non-sensitive non-default title and verify the returned title |
| resumed with a non-default title, including empty, or a parent session | preserve it |
| resumed with a recognized default title | retitle to the static value and verify the returned title |
| missing required get route, missing update route for a default title, failed or malformed required operation, or unverified changed title | continue the run with partial accounting |

### opencode-49

Before prompt dispatch, the wrapper shall query the canonical global-health
route and permit complete accounting only for a healthy response naming exact
OpenCode version `1.18.33`, while a missing route, failure, timeout, malformed or
unhealthy response, or other version leaves the run unblocked with partial
accounting [[13]].

### opencode-50

When compaction or retry evidence enters the causal ledger, the adapter shall
classify it through this matrix [[10]][[12]]:

| Evidence | Accounting effect |
| --- | --- |
| canonical automatic compaction, summary, and `metadata.compaction_continue: true` continuation | extend only from the immediate causal message boundary |
| repeated internal-prompt snapshot | preserve first canonical kind, message, and child identity plus every overflow or error signal |
| conflicting identity or evidence that later appears less severe | retain the original exact subset and make coverage partial |
| overflow replay, unmarked or unlinked internal prompt, post-activation assistant with unproved parent, or causal prompt without a linked assistant | exclude and make coverage partial |
| retry after a causal assistant or with uncorrelatable request | make coverage partial because the failed model attempt has no accounting |
| retry tied to an explicit foreign assistant | exclude without attributing it to the run |

### opencode-51

When task and background continuation evidence enters the causal ledger, the
adapter shall classify it through this matrix [[11]]:

| Evidence | Accounting effect |
| --- | --- |
| exact command-task continuation immediately after a causal task part | extend causality without inventing a model step for its programmatic assistant |
| task naming an existing `task_id` | retain exact parent records as partial and exclude later ambiguous child prompts and steps |
| repeated task-part snapshot | preserve first parent identity, enrich a missing child identity once, and treat conflicting non-empty parent or child identity as partial with only the original exact subset |
| synthetic successful background-result prompt matched to one causal child | extend causality once |
| missing child identity, unmatched or error background result, or child idle before its latest causal observation | retain exact subset as partial |
| causal descendant still active at root completion | retain exact subset as partial |


## Verification

### opencode-62

When installed v1 and v2 SDK clients register both MCP transports against a local HTTP fixture, the integration check shall verify exact native bodies, directory scope, registration failure handling, and admitted-tool classification including ambiguous ambient prefixes; external-server browser requests shall reject before SDK loading [[opencode-61](#opencode-61)].

### opencode-64

When the engine and adapter consume native screenshot attachments, repeated file and tool snapshots, and late assistant or user role records, integration checks shall verify exact media bytes and filename, unchanged textual tool result, tool correlation, one emission per settled file or tool attachment, and suppression of user and unresolved media [[opencode-63](#opencode-63)].

### opencode-59

Given local image, audio, video, PDF, text, and explicitly typed files, when the engine and adapter drive installed v1 and v2 SDK clients against a local HTTP fixture on both prompt routes, the integration checks shall assert [[opencode-58](#opencode-58)]'s ordered MIME, basename, and byte-exact data URLs, text-only omitted and empty cases, rejection before backend loading for invalid files, caller cancellation [[opencode-9](#opencode-9)], explicit refusal on legacy direct clients, and no attachment inheritance on resumed turns, with [[opencode-44](#opencode-44)]'s exact text part and absent caller message identifier.

### opencode-60

Where the credential-free real-server dependencies in [[opencode-54](#opencode-54)] are present, when the engine and managed adapter submit local image, audio, video, PDF, and text files through a native `noReply` prompt to an isolated server configured with a local-only provider, the acceptance check shall verify [[opencode-58](#opencode-58)]'s inline file parts by reading back the exact stored MIME, basename, and bytes, the native expansion of text files, one user-only message without model execution, and bounded managed cleanup [[opencode-36](#opencode-36)].

### opencode-56

When the real SDK request codec, adapter and engine process resumed-session lookup and prompt failures, the integration matrix shall assert the exception and ordinary sequences [[opencode-28](#opencode-28)], including typed HTTP 404 before prompting, untyped HTTP 404, HTTP 400/401/503, transport failure, a forged recovery code and the same typed failure after prompt dispatch.

### opencode-76

Where the adapter uses the installed SDK with a scripted OpenCode HTTP/SSE server or a refused or closed SDK connection, when a run encounters the following fixtures, the integration check shall verify its normalized failure classification:

| Fixture | Assertion |
| --- | --- |
| current root native provider failures in `properties` and `data` followed by idle, including provider auth, each allowed provider status and body code, and each allowed provider transport code | matching classification on the error and its terminal, including a provider-reported `ECONNRESET` in managed mode [[opencode-75](#opencode-75)] |
| provider limit with both valid headers, date only, delay seconds only, invalid primary with valid fallback, and invalid or absent guidance | exact header priority and absolute observation-based timestamp shared by both events, or omission [[opencode-75](#opencode-75)] |
| synchronous prompt result carrying a qualifying `info.error`, alone and with a matching or different root SSE error | ordinary idle with no added error when alone, classification on the existing failure when matched, and no borrowing from a mismatched result [[opencode-75](#opencode-75)] |
| refused or closed connection to an external `serverUrl` delivering a terminal SDK exception with an allowlisted code | `unavailable` on the error and its terminal [[opencode-75](#opencode-75)] |
| managed server failure observed first as a refused or closed SDK connection, or first as the unexpected child exit [[opencode-10](#opencode-10)] | both orderings omit `outsideFailure` on the error and its terminal [[opencode-75](#opencode-75)] |
| bare local HTTP status and headers, unmatched provider status or code, conflicting provider status and code, retryability flag, misleading prose, untyped timeout, retry status, or foreign or unscoped failure | omission of classification with existing normalization and terminal status [[opencode-75](#opencode-75)] |
| classified root error followed by an unclassified root cause before idle, or by interruption | original error stays classified and terminal omits classification [[opencode-75](#opencode-75)] |
| root retry notice with a future `next`, no provider error before the relevant-event deadline [[opencode-37](#opencode-37)], and current-session status still `retry` | bounded session abort, one `OPENCODE_INACTIVITY_TIMEOUT` error and one error-status `done` [[opencode-38](#opencode-38)], both omitting `outsideFailure` [[opencode-75](#opencode-75)] |
| proven terminal root cause followed by idle recovery | original cause's classification on the error terminal and omission on the recovery diagnostic [[opencode-75](#opencode-75)] |

### opencode-201

Given a canned wrapper result and native OpenCode SSE sequence, when the adapter
runs, the yielded stream shall match this integration matrix:

| Fixture | Assertion |
| --- | --- |
| wrapper model, cwd, and string/object-name tools, with and without a wrapper model | first event is [[opencode-24](#opencode-24)] `init` with requested model priority, `reportedModel` only from a wrapper model, wrapper cwd, normalized tools, configured mode, and known SDK tool capabilities |
| foreign identified event followed by local and untagged events | [[opencode-6](#opencode-6)] filtering and pass-through |
| text, delta, thinking, file, and image parts | exact [[opencode-5](#opencode-5)] event types and payloads |
| stateless tool part | [[opencode-16](#opencode-16)] selected identity, name, and input |
| permission ask and rejected reply | [[opencode-20](#opencode-20)] request followed by [[opencode-16](#opencode-16)] denied result with correlation intact |
| generic recoverable error | [[opencode-27](#opencode-27)] code, message, and recoverability |
| idle with `max_turns`, generic usage aliases, and `duration_ms` | [[opencode-26](#opencode-26)] max-turn terminal and duration, ignoring unauthenticated usage aliases while preserving observed tool count [[opencode-21](#opencode-21)] |
| setup or stream throws an `Error`, a non-`Error`, or after caller abort | [[opencode-24](#opencode-24)] init-first fallback without `reportedModel` and every [[opencode-28](#opencode-28)] error/interrupted terminal row |
| iterator exhausts before idle, with and without caller abort | both [[opencode-29](#opencode-29)] terminal rows |

### opencode-202

Given injected and physical runtime layouts, when availability or `run()` is
entered, the adapter shall satisfy this runtime matrix:

| Case | Assertion |
| --- | --- |
| physically absent SDK in either server mode with both tool-list fields omitted | module import succeeds [[opencode-2](#opencode-2)], `isAvailable()` is false [[opencode-3](#opencode-3)], and `run()` throws with the missing SDK identity and supported floor, with the matching installation guidance, and the loader's error message if available [[opencode-22](#opencode-22)] |
| physically absent SDK in either server mode with either tool-list field present, including `[]` | `run()` throws the explicit tool restriction error before SDK loading [[opencode-15](#opencode-15)] |
| SDK below its supported floor, outside its Node range or requiring a restart, in either mode | availability is false [[opencode-3](#opencode-3)] |
| external mode with a compatible, loadable SDK | availability is true without a CLI probe [[opencode-3](#opencode-3)] |
| managed mode with a compatible, loadable SDK | availability is true only after `opencode --version` succeeds within 5,000 ms at or above the [[opencode-3](#opencode-3)] floor |
| managed mode with unreadable CLI version | availability is true under the fail-open runtime rule |
| managed mode with missing, nonzero, timed-out, or readable below-floor CLI | availability is false [[opencode-3](#opencode-3)]; after SDK load, `run()` emits the setup error with the shared diagnostic and guidance before server spawn [[opencode-23](#opencode-23)] |

### opencode-203

Where application configurations select representative efforts for this
adapter, when the runtime constructs and invokes each corresponding `Cligent`,
the integration check shall assert [[opencode-12](#opencode-12)]'s
catalog-selected and documented-provider prompt variants and an unmatched
provider's absent effort override with ordinary model forwarding.

### opencode-52

Given ordinary `AgentOptions`, when the adapter maps them, the integration
checks shall assert [[opencode-44](#opencode-44)] through this matrix:

| Flow | Assertions |
| --- | --- |
| zero and nonzero `maxTurns` on fresh and resumed calls | rejection before SDK loading or backend work |
| omitted `maxTurns` on fresh and resumed calls over every supported SDK path | exact native prompt without a caller-supplied message identifier or turn-limit member, plus model, cwd, ignored `maxBudgetUsd`, and session selection |

### opencode-204

Given the complete [DR-005](../../decisions/005-per-adapter-permission-configuration.md)
input space, when permission mapping runs directly and through the adapter, the
checks shall assert every [[opencode-7](#opencode-7)] row: missing policy,
supplied empty and partial no-mode policies, all capability-level combinations,
capability-empty and capability-populated auto without a wildcard, bypass
rejection directly plus after SDK load but before any managed spawn or SDK
client/session/prompt work, and invalid writable-path validation before bypass
mapping.

### opencode-208

Given local, foreign, descendant, and untagged canonical events, when the
adapter consumes the multiplexed stream, it shall assert [[opencode-6](#opencode-6)]
visibility and the `opencode:file_part` / `opencode:image_part` extension rows
of [[opencode-5](#opencode-5)].

### opencode-53

Given injected managed and external server seams, when runs start, terminate,
abort, crash, or encounter stuck cleanup, the checks shall cover this lifecycle
matrix:

| Case | Assertion |
| --- | --- |
| managed startup | exact `opencode serve --hostname <host> --port <port>`, cwd, readiness wait, and discovered URL before client creation [[opencode-4](#opencode-4)], [[opencode-8](#opencode-8)] |
| external startup | no child spawn and caller URL used [[opencode-4](#opencode-4)] |
| external success, abort, or failed dispatch through either SDK version | iterator and local client cleanup preserve a same-workspace peer by never disposing the shared instance [[opencode-42](#opencode-42)] |
| ordinary managed teardown | `SIGTERM` before bounded SDK cleanup [[opencode-36](#opencode-36)] |
| caller already aborted or abort during pending SDK loading or CLI probing | no prohibited later work, one interrupted terminal, and no server child signal [[opencode-9](#opencode-9)]; caller-listener release [[opencode-42](#opencode-42)] |
| caller abort during non-settling managed readiness | run-owned signal cancellation, no client/session/prompt work, interrupted `done` before `SIGTERM`, and bounded `SIGKILL` escalation [[opencode-9](#opencode-9)], [[opencode-36](#opencode-36)] |
| caller abort during a stream wait | preempt the active wait and preserve [[opencode-9](#opencode-9)] terminal-before-signal order |
| managed child crash before or after readiness | `OPENCODE_SERVER_EXIT`, then error `done`, then cleanup [[opencode-10](#opencode-10)] |
| non-settling iterator/client cleanup | generator and managed termination remain bounded [[opencode-36](#opencode-36)] |
| child ignores `SIGTERM` | `SIGKILL` after bounded grace and bounded final close [[opencode-36](#opencode-36)] |

### opencode-212

Given backend identity aliases, inbound resumes, and terminal paths, when the
adapter emits unified events and `done`, the checks shall cover this matrix:

| Case | Assertion |
| --- | --- |
| wrapper result alias in [[opencode-25](#opencode-25)] | selected backend identifier becomes event identity and normal resume token [[opencode-11](#opencode-11)] |
| stream explicit alias | filtering uses it without treating generic message `id` as a session |
| interrupted before backend identity | non-empty inbound resume or omission according to [[opencode-11](#opencode-11)] |
| rejected resumed lineage before prompt | error `done` omits resume; a following `Cligent.run()` creates fresh rather than retrying stale state |

### opencode-218

Given every portable effort, omission, another adapter's native value, and an
arbitrary unknown string, against catalogs whose selected model advertises the
requested variant, only other ladder variants with and without ties, no ladder
variant, or no entry, and against an unreadable, malformed, or late catalog,
when the adapter maps a run, the checks shall assert
[[opencode-12](#opencode-12)]'s advertised, nearest, tie-to-greater, unset, and
documented-provider fallback rows, including GPT-6's `max` and `minimal` reaching
`max` and `low`, unmatched-provider and model-less omission, and
[[opencode-14](#opencode-14)]'s default-preserving and metadata-backed rejection
rows before prompt dispatch.

### opencode-219

Where a `Cligent` is constructed on the adapter with `CligentOptions.permissions = { mode: 'auto' }`, when `run()` is invoked first to create and then to update a temporary file in a throwaway working directory, the adapter's auto-mode permission knobs per [DR-005](../../decisions/005-per-adapter-permission-configuration.md) shall let both non-destructive writes proceed without interactive approval [[opencode-7](#opencode-7)]:

- expected file contents after both phases;
- no `permission_request`, denied result, or error, and one successful `done`
  per stream;
- filesystem state as ground truth because adapters normalize file edits
  differently;
- at most two complete fresh retries, only after explicit upstream overload,
  rate-limit, or service-unavailable failure, with every other failure and the
  third consecutive named transient fatal;
- the real installed dev-dependency SDK, never an SDK-absence skip;
- a logged self-skip outside CI, and a hard failure in CI, for missing PATH CLI
  or credentials, without one adapter's missing dependency skipping another;
- a logged self-skip, including in CI, when the host cannot initialize the
  adapter's OS sandbox.

### opencode-220

Given the adapter has been aborted, when the run yields terminal `done` with `status: 'interrupted'`, the adapter shall report the resume token each observed state requires [[opencode-11](#opencode-11)]:

| Observed before abort | `DonePayload.resumeToken` |
| --- | --- |
| a backend session identifier observed during the run | the observed backend identifier |
| no backend identifier and a non-empty `AgentOptions.resume` value | the inbound `resume` value |
| no backend identifier and no non-empty inbound `resume` value | omitted |

### opencode-222

Given absent, empty, valid, and invalid `PermissionPolicy.writablePaths`, when
permission mapping runs without another filesystem grant surface, the checks
shall assert [[opencode-31](#opencode-31)]'s omission, canonical ambient report,
unchanged OpenCode rules, and validation-rejection rows.

### opencode-227

Given fresh and resumed calls over every supported SDK path, when permission
and tool controls vary, the checks shall assert this delivery matrix:

| Input | Assertion |
| --- | --- |
| absent policy | no permission data in create, update, or prompt [[opencode-13](#opencode-13)], [[opencode-33](#opencode-33)] |
| explicit empty policy | `ask` controls for edit, bash, and webfetch, routed through [[opencode-33](#opencode-33)] |
| private reset sentinel | the empty legacy and v2 reset surfaces in [[opencode-32](#opencode-32)] |
| both tool-list fields absent | no prompt tool data [[opencode-15](#opencode-15)] |

### opencode-228

Where the exact OpenCode CLI conformance target is installed, when its
`serve --help` output is inspected, the managed-server help shall expose
`--hostname` and `--port` [[opencode-8](#opencode-8)].

### opencode-229

Given each explicitly present tool-list field, including empty arrays and a list
beside a portable deny, when every public mapping surface is invoked, the
checks shall assert [[opencode-15](#opencode-15)]'s adapter pre-loader, direct
mapper, and wrapper pre-operation rejection rows plus a diagnostic explaining
OpenCode 1.18.33's persistent permission-rule replacement and lack of exact
per-call tool availability.

### opencode-231

Given canonical, compatibility, malformed, repeated, interleaved, and
permission-denied tool inputs, when the adapter normalizes them, the checks
shall exhaust [[opencode-16](#opencode-16)]'s identifier, name, input,
description, lifecycle, output, duration, de-duplication, count,
pre-terminal-denial, and post-terminal-denial matrix, including distinct `part.id` and
`part.callID` plus terminal snapshots with no predecessor.

### opencode-232

Where OpenCode acceptance dependencies are present per [[opencode-219](#opencode-219)]'s gating,
when a real managed-mode OpenCode run with auto-approved permissions is
prompted to create a file through its tools and the file exists with the
expected content afterwards, the collected stream shall satisfy this real-wire
contract [[opencode-5](#opencode-5)], [[opencode-16](#opencode-16)]:

- unique `tool_use.toolUseId` values, at least one non-empty use input, exactly
  one terminal result per announced identifier, and no result for any other
  identifier;
- no permission request or denied result, and one successful `done` whose tool
  count equals the use count;
- the retry markers and attempt bound from [[opencode-219](#opencode-219)], with
  every retry using a fresh directory even if an earlier failed attempt wrote
  the file;
- no transient classification after successful `done` or after an invariant
  violation, even beside matching capacity text;
- an errored result or a use stranded by a truncated attempt remains eligible
  for a named transient retry.

> This is [[opencode-231](#opencode-231)]'s real-release counterpart because only
> the live SDK can expose a changed `ToolPart` wire shape.

### opencode-234

Given canonical and legacy content whose role metadata precedes, follows, never
reaches, or is removed from interleaved parts, when normalization runs, the
checks shall exhaust [[opencode-17](#opencode-17)]'s assistant/user selection,
byte-equal assistant reply, ordering gate, unresolved-terminal flush, legacy
unidentified content, removal release, retained-payload cleanup, and
foreign-session isolation rows, with event types from [[opencode-5](#opencode-5)]
and filtering from [[opencode-6](#opencode-6)].

### opencode-235

Given valid and invalid deadlines, canned streams, controllable clocks,
pending operations, and injected managed/external resources, when liveness or
caller abort is exercised, the checks shall exhaust this matrix:

| Concern | Assertions |
| --- | --- |
| timeout configuration | [[opencode-18](#opencode-18)] default, positive override, and invalid values |
| active-wait clock | every reset, no-reset, pause, buffered-event, backlog, monotonic, and host-delay-chunk row in [[opencode-37](#opencode-37)] |
| status recovery | idle, omitted-map idle, busy, retry, other non-idle, failed query, non-settling query, bounded abort, diagnostic members, and terminal counts in [[opencode-38](#opencode-38)] |
| race precedence | pending read, query, recovery, ready idle, and ready rejection races each produce only [[opencode-39](#opencode-39)]'s interrupted terminal |
| dispatch abort/failure | cancellation, known-session abort, raced-result ownership, iterator return, listener cleanup, and resume continuity from [[opencode-40](#opencode-40)] |
| directory scoping | every legacy and v2 request row of [[opencode-41](#opencode-41)] |
| post-terminal cleanup | signal-honoring and ignoring iterators, independently failed phases, bounded client/disposal waits, and managed escalation; v1/v2 external success, abort, and dispatch failure retain local close/shutdown without disposing the shared instance under [[opencode-42](#opencode-42)] |
| active-session interruption | pre-terminal abort start, bounded retained attempt, backend resume, managed-after-terminal ordering, and external-server preservation in [[opencode-43](#opencode-43)] |

### opencode-54

Where the OpenCode CLI and SDK are available, when a credential-free real
managed server creates an idle session whose terminal SSE event is withheld,
the short-deadline acceptance probe shall recover through the real
`session.status` endpoint, emit [[opencode-38](#opencode-38)]'s idle diagnostic
and terminal, dispose the SDK client, and observe the managed server process
exit without a multi-minute wait.

### opencode-236

Given canonical v1 sibling, v2 typed, v2 generic, malformed, repeated,
interleaved, removed, and incident-scale delta streams across assistant text,
assistant reasoning, and user text, when normalization runs, the checks shall
exhaust [[opencode-19](#opencode-19)]'s classifier, correlation, pending,
suppression, de-duplication, order, removal, state-release, and bounded-drain
rows together with [[opencode-17](#opencode-17)] role gating and
[[opencode-5](#opencode-5)] event types.

### opencode-237

Given fresh, resumed, root, descendant, unrelated, repeated, malformed,
failed, timed-out, and aborted permission fixtures over both SDK paths and
server modes, when the adapter maps and resolves them, the checks shall exhaust
this matrix:

| Concern | Assertions |
| --- | --- |
| auto mapping and delivery | no wildcard, present capabilities including denies, omitted capabilities preserved, and version-correct create/update/prompt placement [[opencode-7](#opencode-7)], [[opencode-33](#opencode-33)] |
| successful root/descendant v1 and v2 asks, including unknown names | 257 sequential native request lifecycles, each repeated before confirmation, one post-confirmation stale replay absent from the provider registry, one identity genuinely pending again, and one reply-time provider disappearance followed by native denial receive exactly their selected response or suppression, preserve each lifecycle's tool name and call identity through denial correlation, release each confirmed mapping, report zero retained completed-response entries throughout, and clear one unconfirmed mapping at terminal; exact auto extension, or observable request plus reject outside auto [[opencode-20](#opencode-20)], [[opencode-35](#opencode-35)] |
| resumed lineage discovery | recursive whole-deadline traversal, invalid-entry tolerance, and failure-before-prompt [[opencode-34](#opencode-34)] |
| run ownership evolution | wrapper seeding, task-part child adoption, fresh and resumed lifecycle addition, owned-descendant deletion, unrelated/malformed preservation, child-route identity, and filtered child conversation [[opencode-56](#opencode-56)], [[opencode-6](#opencode-6)] |
| unrelated or repeated events | no foreign response and no duplicate response |
| missing identifier | exact invalid-request error, one error terminal, and no automated-decision extension [[opencode-20](#opencode-20)] |
| unavailable, failed, SDK-error, or timed-out registry / reply route | exact permission-reply error, one shared five-second provider-operation budget across both operations, delayed default-mode consumption excluded, already-settled-operation precedence at zero remaining budget, one error terminal, no automated-decision extension, and request and response-wait state released before the error [[opencode-20](#opencode-20)], [[opencode-35](#opencode-35)] |
| pending v1/v2 response or SSE transport under timeout/caller abort | one run-owned signal cancels native I/O, closes iterator/client, releases request and response-wait state, and preserves [[opencode-35](#opencode-35)] terminal ordering with [[opencode-9](#opencode-9)] |
| host approvals against the real compatibility wrapper | no native reply before a choice, once-only approval or rejection, unchanged native automation and explicit denials, cancelled/erroring handlers, waiting beyond five seconds without consuming the provider budget, and removal or mutation of any pending operation field before the choice yielding no stale native reply [[opencode-20](#opencode-20)] |

### opencode-55

Where [[opencode-219](#opencode-219)]'s real OpenCode condition holds, when a
managed auto-mode run writes and verifies a unique absolute `/tmp` file through
an exact shell command under `shellExecute: 'ask'`, the acceptance leg shall
observe a `bash` use and at least one successful automated `once` audit event,
no outer timeout, permission request, denied result, or error, and exactly one
success `done` [[opencode-5](#opencode-5)], [[opencode-20](#opencode-20)].

### opencode-240

Given authentic zero, nonzero, partial, malformed, ambiguous, and absent OpenCode
accounting, when a caller reads terminal usage, the checks shall exhaust this
causal report matrix while preserving independently observed `toolUses`
[[opencode-21](#opencode-21)]:

| Concern | Assertions |
| --- | --- |
| stream establishment | before-prompt subscription, bounded handshake wait, first-event preservation, and cleanup transfer [[opencode-45](#opencode-45)] |
| prompt boundary | native-format adapter-owned message identifier and separate control provenance plus every accounting proof, exclusion, ambiguity, fresh fallback, resumed no-fallback, background, and concurrent-prompt row in [[opencode-44](#opencode-44)] and [[opencode-46](#opencode-46)] |
| step ledger | assistant-`parentID` and task-child causal propagation, causal descendant inclusion without child conversation, foreign/pre-existing/unscoped exclusion, key de-duplication/replacement, removal retention, identity failure, and settled coverage [[opencode-47](#opencode-47)] |
| title suppression | fresh, default resumed, meaningful resumed, parent, and every unproved-suppression row in [[opencode-48](#opencode-48)] |
| health gate | healthy exact version plus every partial-without-blocking row in [[opencode-49](#opencode-49)] |
| compaction and retry | canonical continuation, overflow, unlinked/unknown prompt, repeated/conflicting identity, missing assistant, causal/uncorrelated retry, and foreign retry rows in [[opencode-50](#opencode-50)] |
| task/background continuation | command continuation, reused task, repeated/conflicting task identity, one-to-one background success, missing/unmatched/error result, idle ordering, malformed identity, and active-child rows in [[opencode-51](#opencode-51)] |
| public token report | inclusive totals, exact cache/reasoning subsets, complete/partial/omitted coverage, exact records, no removed flat or availability fields, and generic-idle alias rejection [[opencode-21](#opencode-21)] |
| cost | finite non-negative USD `agent-estimate` records, measured-zero retention, missing-cost omission, and whole-run cost only for complete all-cost coverage |

### opencode-66

When an adapter invocation encounters native structured questions through installed SDK HTTP codecs and a credential-free native OpenCode tool loop, integration checks shall verify the refusal matrix [[opencode-65](#opencode-65)]:

| Case                                                                                 | Assertion                                                                                                                     |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| current fresh and resumed root asks, and explicitly owned managed descendants                          | exact native rejection, no fabricated answers or host approval callbacks, unchanged permission rules, bounded native settlement, and ordinary follow-up continuation |
| consecutive native external-server turns | no remote instance disposal between working calls or during final cleanup [[opencode-42](#opencode-42)] |
| late ownership metadata                                                              | retained question reconsidered after causal evidence arrives                                                                  |
| foreign identical prompt before the current prompt, external descendants, unproved, disappeared, changed, replayed, or already answered ask          | no unrelated rejection or question-triggered abort; only matching typed question-not-found is benign                          |
| legacy and v2 event/registry routes                                                  | exact SDK request path, scope, request identity, and response interpretation                                                  |
| missing or malformed route, failed lookup/rejection, timeout, or caller cancellation | bounded failure or interruption, native I/O cancellation, one terminal, and no claim of successful rejection                  |

### opencode-68

When the installed SDK and a recording `opencode serve` fixture, which closes 50 ms after `SIGTERM`, receive skill fixtures, the integration check shall verify this case matrix:

| Case | Assertions |
| --- | --- |
| managed run with the caller `OPENCODE_CONFIG_CONTENT` absent or empty | exact merged environment, carrier layout, and no generated `skill` permission rule [[opencode-67](#opencode-67)]; listing for the run directory before session creation [[opencode-69](#opencode-69)]; carrier present when the server closes and gone once the stream completes [[opencode-71](#opencode-71)] |
| caller value in JSONC object form with `skills.paths`, with a `skills` object holding only `urls`, in array form holding a `{env:…}` placeholder that resolves to an HTTPS URL, and without `skills` | the exact merged value, every caller entry ahead of the run's paths and the placeholder untouched [[opencode-67](#opencode-67)] |
| caller value that is not an object, does not parse, holds a comma after no value (`{,}`, `{"skills":[,]}`), or whose `skills` is a string, `null`, or an object with a string `paths` | setup failure naming the variable, with no child or server request [[opencode-67](#opencode-67)], and no carrier when the error and terminal arrive [[opencode-71](#opencode-71)] |
| listing that displaces a skill, omits one, rejects, returns a non-array or an entry without `location`, stays unsettled past five seconds, or ends with the server's exit, and a client without the listing route | one error naming the listing failure and no session or prompt request [[opencode-69](#opencode-69)]; carrier present when the server closes and gone once the stream completes [[opencode-71](#opencode-71)] |
| external mode with a non-empty list | rejection before SDK loading, browser preparation, and any server request [[opencode-67](#opencode-67)] |
| managed run with an invalid skill and `browser: true` | rejection naming the skill before SDK loading, browser preparation, and spawn [[opencode-67](#opencode-67)] |
| caller abort once the first file of a many-file skill lands | no further copy, the second skill never copied, no child, client, session, or prompt work, no child signal, and one interrupted `done` [[opencode-9](#opencode-9)], with no carrier when it arrives [[opencode-71](#opencode-71)] |
| spawn failure | no carrier when the error and terminal arrive [[opencode-71](#opencode-71)] |
| unremovable carrier after a spawn failure, after a spawn failure under caller abort, and after a spawned successful run's teardown | one error ending with a `SKILL_CARRIER_CLEANUP_FAILED` note naming the carrier root; an interrupted `done` and no note; an unchanged success terminal and no error [[opencode-71](#opencode-71)] |

### opencode-73

When the installed SDK and a recording `opencode serve` fixture [[opencode-68](#opencode-68)] receive managed runs selecting `nativeSkills` `false` and omitted, with and without run skills, under a caller `OPENCODE_CONFIG_CONTENT` absent, holding an object `skills` with `paths`, holding an array `skills`, malformed, and holding a non-array `skills.urls`, beside an inherited `OPENCODE_DISABLE_EXTERNAL_SKILLS=TRUE`, the integration check shall verify the spawned environment's flag and inline `skills` arrays with the caller's entries ahead of the run's, the external-mode rejection before browser preparation, the malformed value's setup failure before spawn, and an omitted run's unchanged environment [[opencode-72](#opencode-72)].

### opencode-74

Where the installed OpenCode CLI is on the path, when a managed run selecting `nativeSkills: false` with a run skill, in a working directory holding `.agents/skills`, `.claude/skills`, and `.opencode/skills` skills under a throwaway home whose configuration lists a skill path, reaches its spawn, the acceptance check shall start the CLI's server with the recorded environment and working directory and verify that its skill list holds the run skill, the `.opencode/skills` skill, and the built-in skill, and no `.agents/skills`, `.claude/skills`, or configured-path skill [[opencode-72](#opencode-72)].

### opencode-70

Where [[opencode-219](#opencode-219)]'s credential, retry, and skip preconditions hold in managed mode, when a run supplies a fixture skill whose body directs a unique token reply and the prompt names the skill, the acceptance check shall verify against the real server that its skill list carries the skill at the carrier location [[opencode-69](#opencode-69)], that the reply carries the token [[opencode-67](#opencode-67)], and that the carrier root is gone once the adapter's own event stream completes [[opencode-71](#opencode-71)].

## References

[1]: https://opencode.ai/docs/models/ 'OpenCode model configuration'
[2]: https://opencode.ai/docs/server/ 'OpenCode server'
[5]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/prompt.ts 'OpenCode 1.18.33 prompt input, agent step limit, and tool-permission replacement'
[6]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/permission/index.ts 'OpenCode 1.18.33 permission lifecycle and evaluation'
[7]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/tools.ts 'OpenCode 1.18.33 agent/session permission merge'
[8]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/session.ts#L338-L405 'OpenCode 1.18.33 usage cost calculation'
[9]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/prompt.ts#L193-L253 'OpenCode 1.18.33 title inference'
[10]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/compaction.ts#L319-L556 'OpenCode 1.18.33 compaction and continuation flow'
[11]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/tool/task.ts#L136-L358 'OpenCode 1.18.33 foreground and background task continuations'
[12]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/processor.ts#L644-L695 'OpenCode 1.18.33 retry accounting boundary'
[13]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/sdk/js/src/v2/gen/types.gen.ts#L7229-L7255 'OpenCode 1.18.33 global-health version response'
[14]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/prompt.ts#L656-L670 'OpenCode 1.18.33 user message created with role "user" and an identifier minted by MessageID.ascending() when the caller supplies none'
[15]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/prompt.ts#L1186-L1201 'OpenCode 1.18.33 assistant message created with parentID set to the last user message id'
[16]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/tool/task.ts#L227-L254 'OpenCode 1.18.33 background task result injected into the parent session'
[17]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/provider/provider.ts#L1364-L1370 'OpenCode 1.18.33 per-model variants from the model catalog'
[18]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/llm/request.ts#L80-L83 'OpenCode 1.18.33 prompt variant lookup, where an unadvertised name has no effect'
[19]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/sdk/js/src/v2/gen/types.gen.ts 'OpenCode 1.18.33 native file-part and prompt types'
[20]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/provider/transform.ts#L385-L417 'OpenCode 1.18.33 model-specific media eligibility handling'

[21]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/mcp/index.ts "OpenCode 1.18.33 dynamic MCP registration and connection status"

[22]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/id/id.ts 'OpenCode 1.18.33 native ascending identifiers'
[23]: https://opencode.ai/docs/skills/ 'OpenCode Agent Skills and the skill permission'
[24]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/skill/index.ts#L211 'OpenCode 1.18.33 configured skill paths and duplicate-name loading'
[25]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/config/config.ts#L40-L52 'OpenCode 1.18.33 array-replacing configuration merge, OPENCODE_CONFIG_CONTENT included'
[26]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/skill/index.ts#L105-L139 'OpenCode 1.18.33 concurrent skill loading and duplicate names'
[27]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/agent/agent.ts 'OpenCode 1.18.33 default agent permission ruleset'
[28]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/sdk/js/src/v2/gen/sdk.gen.ts 'OpenCode 1.18.33 SDK app.skills listing'
[29]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/config/config.ts#L227-L257 'OpenCode 1.18.33 variable substitution before configuration parsing'
[30]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/config/v2-compat.ts#L154-L162 'OpenCode 1.18.33 skills array classification by URL scheme'
[31]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/skill/index.ts#L173-L233 "OpenCode 1.18.33 skill sources, the .claude and .agents scan gated by disableExternalSkills"
[32]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/effect/runtime-flags.ts#L21-L30 "OpenCode 1.18.33 OPENCODE_DISABLE_EXTERNAL_SKILLS read as a strict boolean"
[33]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/config/paths.ts#L23-L41 "OpenCode 1.18.33 configuration directories: the global one, each .opencode to the worktree and in the home, and OPENCODE_CONFIG_DIR"
[34]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/config/config.ts#L482-L548 "OpenCode 1.18.33 organization, managed, and macOS managed-preferences configuration merged after OPENCODE_CONFIG_CONTENT"
[35]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/session/message-v2.ts#L578-L703 "OpenCode 1.18.33 serialized native provider and transport errors"
[36]: https://github.com/anomalyco/opencode/blob/v1.18.33/packages/opencode/src/provider/error.ts#L95-L179 "OpenCode 1.18.33 structured provider response errors"
[37]: https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3 "HTTP Retry-After"
