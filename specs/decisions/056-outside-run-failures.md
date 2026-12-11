<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-056: Outside Run Failures

## Status

Accepted (2026-12-10); revised (2026-12-10).
Amends [DR-002](002-unified-event-stream-and-adapter-interface.md).

## Context

A Codex run repeatedly reported reconnects during a network outage with `recoverable: false` and no identified cause.
A Claude Code weekly limit surfaced its reset time to the host only in diagnostic text.
Hosts need to distinguish a usage limit, an unavailable connection or service, and a credential failure when deciding whether and when to resume work.
An open diagnostic code or a recoverability flag cannot express both the cause and a provider-reported time.

## Decision

Add one optional `outsideFailure` member to an error event for its own failure and to an error terminal for the failure that ended the run [[engine-147](../packages/engine.md#engine-147)].
The three kinds are `rate_limit`, `unavailable`, and `authentication`.
Only `rate_limit` can carry a reported reset or retry instant as `retryAtMs` in Unix epoch milliseconds.
Omission means the adapter has no established outside cause for that failure.
The engine preserves the producer's observation [[engine-148](../packages/engine.md#engine-148)], and Captain and player results take it from the terminal [[tmux-play-33](../packages/tmux-play.md#tmux-play-33)].

Each adapter needs a structured runtime signal attributable to the failure.
Claude Code can report a rejected subscription window's reset alongside a confirmed limit [[claude-code-97](../packages/adapters/claude-code.md#claude-code-97)].
OpenCode can classify a provider error in either server mode and a failed connection to a caller-supplied server in external mode [[opencode-75](../packages/adapters/opencode.md#opencode-75)].
Codex's supported exec stream reduces even the native error on a failed turn to a diagnostic string [[1]].
Matching familiar wording would give a provider-supplied message the authority of a typed cause, so message-only Codex failures remain unclassified [[codex-91](../packages/adapters/codex.md#codex-91)].

## Consequences

A host can wait for a stated limit, choose its own delay for an unavailable service, or request credential repair.
OpenCode may still be retrying a provider rate limit when the adapter's inactivity deadline expires.
If the status check finds the session still in `retry`, the adapter aborts the session and reports `OPENCODE_INACTIVITY_TIMEOUT` [[opencode-38](../packages/adapters/opencode.md#opencode-38)] with no outside classification or retry time on the error or terminal [[opencode-75](../packages/adapters/opencode.md#opencode-75)].
Reporting is unconditional and adds no configuration option.
The host owns any subsequent attempt [[engine-149](../packages/engine.md#engine-149)].
Work may already have taken effect before the failure.
Definite pre-execution session rejection retains its separate proof requirement under [DR-022](022-definite-session-rejection.md).

## References

[1]: https://github.com/openai/codex/blob/rust-v0.159.1/codex-rs/exec/src/event_processor_with_jsonl_output.rs#L538-L556 "Codex 0.159.1 failed-turn JSONL serialization"
