// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { AgentEvent } from '../types.js';

/** Wake the event consumer even while a native iterator waits for permission. */
export class ApprovalEventStream {
  private readonly events: AgentEvent[] = [];
  private stopped = false;
  private wake: (() => void) | undefined;
  readonly emit = (event: AgentEvent): void => {
    this.events.push(event);
    this.wake?.();
    this.wake = undefined;
  };

  drain(): AgentEvent[] {
    return this.events.splice(0);
  }

  // The query owner initiates closure directly. Iterator.return() can queue
  // behind a stalled read, so also wake the consumer independently.
  stop(): void {
    this.stopped = true;
    this.wake?.();
    this.wake = undefined;
  }

  async *merge<T>(
    iterator: AsyncIterator<T>,
  ): AsyncGenerator<{ event: AgentEvent } | { message: T }> {
    const read = () =>
      iterator.next().then(
        (result) => ({ kind: 'message' as const, result }),
        (error: unknown) => ({ kind: 'error' as const, error }),
      );
    let next: ReturnType<typeof read> | undefined;
    while (!this.stopped) {
      next ??= read();
      while (this.events.length) yield { event: this.events.shift()! };
      if (this.stopped) return;
      const ready = await Promise.race([
        next,
        new Promise<{ kind: 'event' }>((resolve) => {
          this.wake = () => resolve({ kind: 'event' });
        }),
      ]);
      this.wake = undefined;
      if (this.stopped) return;
      if (ready.kind === 'event') continue;
      if (ready.kind === 'error') throw ready.error;
      if (ready.result.done) return;
      // Native settlement and callback events can resolve in the same tick.
      while (this.events.length) yield { event: this.events.shift()! };
      if (this.stopped) return;
      yield { message: ready.result.value };
      next = undefined;
    }
  }
}
