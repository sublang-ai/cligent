<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-051: Call-Scoped Captain Cancellation

## Status

Accepted (2026-12-05).
Amends [DR-004](004-tmux-play-captain-architecture.md).

## Context

- tmux-play gives a Captain one cancellation, the turn's: `callCaptain` and `callPlayer` take no signal, and every admitted call runs under the turn's own.
- Aborting the turn ends every admitted call, every later call in it settles as aborted without a backend run, the turn ends with `turn_aborted`, and a managed session releases none of its replies.
- A host that must bound one Captain call and still report in the same turn has no way to do it:
  - it can stop waiting for the call, but the backend run goes on, keeps the turn open through the join of admitted calls, and holds the queue of a host that serializes its Captain calls;
  - it can abort the turn, and lose the report the bound was meant to protect.
- Playbook's recovery preparation takes the second way today: at its deadline the host aborts the turn, and the Boss reads `[turn aborted]` where a failure report was due.
- Playbook bounds a read-only investigation of a stopped run, which Boss asks for, by a deadline in the same way [[1]].
- `Cligent.run()` already takes a per-run abort signal; tmux-play always passes the turn's.
- Considered and declined:
  - a deadline option on the call: the host owns the clock and its reasons, and a signal composes with both;
  - the same option on `callPlayer`: what cancelling one player's call alone means for its repository effects and its session belongs to the host's workflow, and no host has proposed it;
  - a session method that cancels a call by an identifier: the caller of an admitted call is given no identifier for it, and a hidden or tool-free call has none;
  - a status of its own for a call cancelled this way: the result already says whether the run was interrupted or had completed.

## Decision

- This extends the Captain call options of [DR-004](004-tmux-play-captain-architecture.md), whose runs stay bound to the turn's signal: `CallCaptainOptions` gains an optional `signal`, an `AbortSignal` for that one call.
- The call runs under both signals: it is cancelled when its own signal or the turn's aborts.
- Cancelling a call by its own signal affects that call alone:
  - every other admitted call goes on, and the turn stays open and usable for further calls and for its reply;
  - the runtime emits no `turn_aborted`, and a hidden call still produces no Boss-pane output.
- The call's result is decided by its run's terminal event, as it is under the turn's signal today:
  - a run that the cancellation interrupted settles with status `aborted`, in the result shape and with the records of any aborted Captain call, under its own visibility;
  - a run that had already completed when the cancellation took effect settles with its terminal event's own status and result, `ok` included, and events the engine's drain suppressed are not restored;
  - a call whose run ends without a terminal event settles as it does today, `aborted` where either signal had aborted and `error` otherwise.
- The result is final when the call settles: `captain_finished` carries that same result, and the caller reads its status, not its own signal, to learn whether the call completed.
- The call's promise settles only once its `Cligent.run()` has ended, the engine's bounded abort drain included, and its records have been emitted, so a host that serializes its Captain calls releases its queue only then.
- The engine's drain bound is unchanged: a backend that has not answered the abort within it is told to stop and is not awaited.
- The Captain's backend session after such a call is treated as after any aborted call.
- Boss cancellation is unchanged: aborting the turn cancels every admitted call, whatever its own signal, and the turn ends with `turn_aborted`.
- A call that both signals reach is cancelled once.
- A call made with a signal that has already aborted settles as an aborted call without a backend run.
- A `signal` that is not an `AbortSignal` is rejected before the prompt record.

## Consequences

- A host can bound one Captain call and report in the same turn.
- The join of admitted calls, the turn's fence, and the order of its records are unchanged.
- The field is additive, so the change ships in a MINOR release, and a host that relies on it requires that release.
- Player calls keep turn-wide cancellation.
- Nothing in Cligent depends on the host that asked for this.
- The contract is [[tmux-play-231](../packages/tmux-play.md#tmux-play-231)], beside the option's row in [[tmux-play-16](../packages/tmux-play.md#tmux-play-16)].

## References

[1]: https://github.com/sublang-ai/playbook/blob/main/specs/decisions/112-the-captain-troubleshoots-a-stopped-run.md "Playbook DR-112: The Captain troubleshoots a stopped run"
