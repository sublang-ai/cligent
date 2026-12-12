// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, it, expect } from 'vitest';
import { Cligent } from '../cligent.js';
import { AdapterRegistry, runAgent, runParallel } from '../index.js';
import { createEvent } from '../events.js';
import type {
  AgentAdapter,
  AgentEvent,
  AgentOptions,
  CligentEvent,
  DonePayload,
  OutsideFailure,
} from '../types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockAdapter(
  agent: string,
  events: AgentEvent[],
  opts?: { throwAfter?: number; throwError?: Error },
): AgentAdapter {
  return {
    agent,
    async *run(
      _prompt: string,
      _options?: AgentOptions,
    ): AsyncGenerator<AgentEvent, void, void> {
      for (let i = 0; i < events.length; i++) {
        if (opts?.throwAfter !== undefined && i === opts.throwAfter) {
          throw opts.throwError ?? new Error('adapter exploded');
        }
        yield events[i];
      }
      if (
        opts?.throwAfter !== undefined &&
        opts.throwAfter >= events.length
      ) {
        throw opts.throwError ?? new Error('adapter exploded');
      }
    },
    async isAvailable() {
      return true;
    },
  };
}

function createCapturingAdapter(
  agent: string,
  events: AgentEvent[],
): { adapter: AgentAdapter; captured: () => AgentOptions | undefined } {
  let capturedOptions: AgentOptions | undefined;
  const adapter: AgentAdapter = {
    agent,
    async *run(
      _prompt: string,
      options?: AgentOptions,
    ): AsyncGenerator<AgentEvent, void, void> {
      capturedOptions = options;
      for (const event of events) {
        yield event;
      }
    },
    async isAvailable() {
      return true;
    },
  };
  return { adapter, captured: () => capturedOptions };
}

async function collectEvents(
  gen: AsyncGenerator<CligentEvent, void, void>,
): Promise<CligentEvent[]> {
  const result: CligentEvent[] = [];
  for await (const event of gen) {
    result.push(event);
  }
  return result;
}

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function textEvent(agent: string, content: string, sid = 'test-sid'): AgentEvent {
  return createEvent('text', agent, { content }, sid);
}

function doneEvent(
  agent: string,
  status: DonePayload['status'] = 'success',
  sid = 'test-sid',
  extra?: Partial<DonePayload>,
): AgentEvent {
  return createEvent(
    'done',
    agent,
    {
      status,
      usage: {
        toolUses: 1,
        tokens: {
          coverage: 'complete',
          totals: { input: { total: 10 }, output: { total: 20 } },
        },
      },
      durationMs: 100,
      ...extra,
    },
    sid,
  );
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

describe('Cligent lifecycle', () => {
  // engine-101: Role injection
  it('injects role into every event when role is set', async () => {
    const adapter = createMockAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
      doneEvent('claude-code'),
    ]);
    const agent = new Cligent(adapter, { role: 'coder' });
    const events = await collectEvents(agent.run('hi'));

    expect(events).toHaveLength(2);
    for (const e of events) {
      expect(e.role).toBe('coder');
    }
  });

  it('omits role when not set', async () => {
    const adapter = createMockAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
      doneEvent('claude-code'),
    ]);
    const agent = new Cligent(adapter);
    const events = await collectEvents(agent.run('hi'));

    expect(events).toHaveLength(2);
    for (const e of events) {
      expect(e.role).toBeUndefined();
    }
  });

  // engine-102: Single-flight
  it('throws when run() is called while already active', async () => {
    const adapter: AgentAdapter = {
      agent: 'claude-code',
      async *run(): AsyncGenerator<AgentEvent, void, void> {
        yield textEvent('claude-code', 'start');
        await new Promise(() => {}); // stall forever
      },
      async isAvailable() {
        return true;
      },
    };
    const agent = new Cligent(adapter);
    const gen = agent.run('first');
    await gen.next(); // start consuming

    // async generator body runs on .next(), so we need to start the second
    // generator and trigger its body to observe the throw
    const gen2 = agent.run('second');
    await expect(gen2.next()).rejects.toThrow(
      'Cligent.run() is already active on this instance',
    );

    // Cleanup
    await gen.return(undefined as never);
  });

  it('allows run() after previous run completes', async () => {
    const adapter = createMockAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
      doneEvent('claude-code'),
    ]);
    const agent = new Cligent(adapter);

    const events1 = await collectEvents(agent.run('first'));
    expect(events1).toHaveLength(2);

    const events2 = await collectEvents(agent.run('second'));
    expect(events2).toHaveLength(2);
  });

  // engine-103: Option merging
  it('merges options: per-call overrides scalars, deep-merges permissions', async () => {
    const { adapter, captured } = createCapturingAdapter('claude-code', [
      textEvent('claude-code', 'hi'),
      doneEvent('claude-code'),
    ]);

    const agent = new Cligent(adapter, {
      cwd: '/default',
      model: 'default-model',
      permissions: {
        fileWrite: 'allow',
        shellExecute: 'ask',
        writablePaths: ['.git'],
      },
      maxTurns: 5,
      effort: 'high',
      ultracode: true,
      allowedTools: ['tool-a'],
    });

    await collectEvents(
      agent.run('hi', {
        model: 'override-model',
        permissions: { shellExecute: 'allow' },
        effort: 'ultracode',
        ultracode: false,
        allowedTools: ['tool-b'],
      }),
    );

    const opts = captured()!;
    expect(opts.cwd).toBe('/default');
    expect(opts.model).toBe('override-model');
    expect(opts.permissions).toEqual({
      fileWrite: 'allow',
      shellExecute: 'allow',
      writablePaths: ['.git'],
    });
    expect(opts.maxTurns).toBe(5);
    expect(opts.effort).toBe('ultracode');
    expect(opts.ultracode).toBe(false);
    expect(opts.allowedTools).toEqual(['tool-b']);
  });

  it('treats both fast-mode booleans as provided scalar overrides', async () => {
    const captured: Array<boolean | undefined> = [];
    const adapter: AgentAdapter<'quick', boolean> = {
      agent: 'custom-fast-mode',
      async *run(_prompt, options) {
        captured.push(options?.fastMode);
        yield doneEvent('custom-fast-mode');
      },
      async isAvailable() {
        return true;
      },
    };

    const defaultOn = new Cligent(adapter, { fastMode: true });
    await collectEvents(defaultOn.run('off', { fastMode: false }));
    const defaultOff = new Cligent(adapter, { fastMode: false });
    await collectEvents(defaultOff.run('on', { fastMode: true }));
    const omitted = new Cligent(adapter);
    await collectEvents(omitted.run('default'));

    expect(captured).toEqual([false, true, undefined]);
  });

  // engine-103 / engine-3: nativeSkills is a scalar shared by both option
  // types, so a per-call `true` or `false` replaces the instance default.
  it('selects the per-call nativeSkills over the instance default in both directions', async () => {
    const captured: Array<boolean | undefined> = [];
    const adapter: AgentAdapter = {
      agent: 'custom-native-skills',
      async *run(_prompt, options) {
        captured.push(options?.nativeSkills);
        yield doneEvent('custom-native-skills');
      },
      async isAvailable() {
        return true;
      },
    };

    const defaultOn = new Cligent(adapter, { nativeSkills: true });
    await collectEvents(defaultOn.run('off', { nativeSkills: false }));
    const defaultOff = new Cligent(adapter, { nativeSkills: false });
    await collectEvents(defaultOff.run('on', { nativeSkills: true }));
    await collectEvents(defaultOff.run('kept', { model: 'other' }));
    const omitted = new Cligent(adapter);
    await collectEvents(omitted.run('default'));

    expect(captured).toEqual([false, true, false, undefined]);
  });

  // engine-3 / engine-96: subagentModel is a scalar shared by both option
  // types — the per-call value when provided, otherwise the instance default.
  it('selects the per-call subagent model over the instance default', async () => {
    const captured: Array<string | undefined> = [];
    const adapter: AgentAdapter<'quick', never, string> = {
      agent: 'custom-subagent-model',
      async *run(_prompt, options) {
        captured.push(options?.subagentModel);
        yield doneEvent('custom-subagent-model');
      },
      async isAvailable() {
        return true;
      },
    };

    const withDefault = new Cligent(adapter, {
      subagentModel: 'default-subagent',
    });
    await collectEvents(
      withDefault.run('override', { subagentModel: 'per-call-subagent' }),
    );
    await collectEvents(withDefault.run('inherit'));
    await collectEvents(withDefault.run('explicit-undefined', {}));
    const withoutDefault = new Cligent(adapter);
    await collectEvents(
      withoutDefault.run('per-call', { subagentModel: 'per-call-subagent' }),
    );
    await collectEvents(withoutDefault.run('omitted'));

    expect(captured).toEqual([
      'per-call-subagent',
      'default-subagent',
      'default-subagent',
      'per-call-subagent',
      undefined,
    ]);
  });

  it('replaces writablePaths when per-call permissions provide the array', async () => {
    const { adapter, captured } = createCapturingAdapter('claude-code', [
      doneEvent('claude-code'),
    ]);
    const agent = new Cligent(adapter, {
      permissions: {
        mode: 'auto',
        writablePaths: ['.git'],
      },
    });

    await collectEvents(
      agent.run('hi', {
        permissions: {
          writablePaths: ['dist'],
        },
      }),
    );

    expect(captured()!.permissions).toEqual({
      mode: 'auto',
      writablePaths: ['dist'],
    });
  });

  it('role always comes from defaults, not overrides', async () => {
    const adapter = createMockAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
      doneEvent('claude-code'),
    ]);
    const agent = new Cligent(adapter, { role: 'coder' });

    const events = await collectEvents(
      agent.run('hi', { role: 'reviewer' } as never),
    );

    // Role comes from constructor defaults
    for (const e of events) {
      expect(e.role).toBe('coder');
    }
  });
});

// ---------------------------------------------------------------------------
// Session continuity
// ---------------------------------------------------------------------------

describe('Cligent session continuity', () => {
  // engine-104: resumeToken capture and auto-inject
  it('captures resumeToken from done and auto-injects on next run', async () => {
    const SID_NEW = 'new-session-from-backend';
    const { adapter, captured } = createCapturingAdapter('claude-code', [
      textEvent('claude-code', 'hello', SID_NEW),
      doneEvent('claude-code', 'success', SID_NEW, {
        resumeToken: 'token-abc',
      }),
    ]);

    const agent = new Cligent(adapter);

    // First run: adapter provides resumeToken
    await collectEvents(agent.run('first'));
    expect(agent.resumeToken).toBe('token-abc');

    // Second run: should auto-inject resume
    await collectEvents(agent.run('second'));
    const opts = captured()!;
    expect(opts.resume).toBe('token-abc');
  });

  it('explicit resume string overrides stored token', async () => {
    const { adapter, captured } = createCapturingAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
      doneEvent('claude-code', 'success', 'test-sid', {
        resumeToken: 'stored-token',
      }),
    ]);

    const agent = new Cligent(adapter);
    await collectEvents(agent.run('first'));

    // Override with explicit token
    await collectEvents(agent.run('second', { resume: 'explicit-token' }));
    const opts = captured()!;
    expect(opts.resume).toBe('explicit-token');
  });

  it('resume: false forces fresh session', async () => {
    const { adapter, captured } = createCapturingAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
      doneEvent('claude-code', 'success', 'test-sid', {
        resumeToken: 'stored-token',
      }),
    ]);

    const agent = new Cligent(adapter);
    await collectEvents(agent.run('first'));

    await collectEvents(agent.run('second', { resume: false }));
    const opts = captured()!;
    expect(opts.resume).toBeUndefined();
  });

  // engine-105: no token, no auto-inject
  it('no resume injected when adapter omits resumeToken', async () => {
    const { adapter, captured } = createCapturingAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
      doneEvent('claude-code'),
    ]);

    const agent = new Cligent(adapter);

    await collectEvents(agent.run('first'));
    expect(agent.resumeToken).toBeUndefined();

    await collectEvents(agent.run('second'));
    const opts = captured()!;
    expect(opts.resume).toBeUndefined();
  });

  // Stale-token regression: stored token cleared when adapter omits resumeToken
  it('clears stored resumeToken when adapter omits it on subsequent run', async () => {
    let callCount = 0;
    const adapter: AgentAdapter = {
      agent: 'claude-code',
      async *run(
        _prompt: string,
        options?: AgentOptions,
      ): AsyncGenerator<AgentEvent, void, void> {
        callCount++;
        if (callCount === 1) {
          // First call: emit done with resumeToken
          yield textEvent('claude-code', 'hello');
          yield doneEvent('claude-code', 'success', 'test-sid', {
            resumeToken: 'tok-A',
          });
        } else if (callCount === 2) {
          // Second call: emit done without resumeToken
          yield textEvent('claude-code', 'hello');
          yield doneEvent('claude-code', 'success', 'test-sid');
        } else {
          // Third call: capture what was injected
          lastOpts = options;
          yield textEvent('claude-code', 'hello');
          yield doneEvent('claude-code', 'success', 'test-sid');
        }
      },
      async isAvailable() {
        return true;
      },
    };
    let lastOpts: AgentOptions | undefined;

    const agent = new Cligent(adapter);

    // Run 1: adapter provides resumeToken
    await collectEvents(agent.run('first'));
    expect(agent.resumeToken).toBe('tok-A');

    // Run 2: adapter omits resumeToken → clears stored token (engine-6)
    await collectEvents(agent.run('second'));
    expect(agent.resumeToken).toBeUndefined();

    // Run 3: no stale token injected
    await collectEvents(agent.run('third'));
    expect(lastOpts?.resume).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Protocol hardening
// ---------------------------------------------------------------------------

describe('Cligent protocol hardening', () => {
  // engine-106: event ordering
  it('yields events in order with exactly one done', async () => {
    const adapter = createMockAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
      textEvent('claude-code', 'world'),
      doneEvent('claude-code'),
    ]);
    const agent = new Cligent(adapter);
    const events = await collectEvents(agent.run('hi'));

    expect(events).toHaveLength(3);
    expect(events[0].type).toBe('text');
    expect(events[1].type).toBe('text');
    expect(events[2].type).toBe('done');
  });

  // engine-107 / engine-66 / engine-67: abort
  it('yields done(interrupted) on abort', async () => {
    const controller = new AbortController();
    const adapter: AgentAdapter = {
      agent: 'claude-code',
      async *run(): AsyncGenerator<AgentEvent, void, void> {
        yield textEvent('claude-code', 'start');
        await new Promise(() => {}); // stall
      },
      async isAvailable() {
        return true;
      },
    };
    const agent = new Cligent(adapter);
    const gen = agent.run('hi', { abortSignal: controller.signal });
    const events: CligentEvent[] = [];

    const first = await gen.next();
    if (!first.done) events.push(first.value);
    controller.abort();
    const rest = await gen.next();
    if (!rest.done) events.push(rest.value);
    for await (const e of gen) events.push(e);

    expect(events.length).toBeGreaterThanOrEqual(2);
    const last = events[events.length - 1];
    expect(last.type).toBe('done');
    expect((last.payload as DonePayload).status).toBe('interrupted');
  });

  it('uses adapter interrupted done after abort and captures its resumeToken', async () => {
    const controller = new AbortController();
    const abortSeen = deferred();
    const resumes: (string | undefined)[] = [];
    let calls = 0;
    const adapter: AgentAdapter = {
      agent: 'claude-code',
      async *run(
        _prompt: string,
        options?: AgentOptions,
      ): AsyncGenerator<AgentEvent, void, void> {
        resumes.push(options?.resume);
        calls += 1;
        if (calls === 1) {
          yield textEvent('claude-code', 'start', 'backend-session-A');
          if (!options?.abortSignal?.aborted) {
            options?.abortSignal?.addEventListener(
              'abort',
              () => abortSeen.resolve(undefined),
              { once: true },
            );
            await abortSeen.promise;
          }
          yield createEvent(
            'text_delta',
            'claude-code',
            { delta: 'flush-after-abort' },
            'backend-session-A',
          );
          yield doneEvent(
            'claude-code',
            'interrupted',
            'backend-session-A',
            { resumeToken: 'backend-session-A' },
          );
          return;
        }
        yield doneEvent('claude-code', 'success', 'backend-session-B', {
          resumeToken: 'backend-session-B',
        });
      },
      async isAvailable() {
        return true;
      },
    };
    const agent = new Cligent(adapter);
    const gen = agent.run('first', { abortSignal: controller.signal });
    const events: CligentEvent[] = [];

    const first = await gen.next();
    if (!first.done) events.push(first.value);
    controller.abort();
    for await (const event of gen) {
      events.push(event);
    }

    const done = events[events.length - 1];
    expect(done.type).toBe('done');
    expect((done.payload as DonePayload).status).toBe('interrupted');
    expect((done.payload as DonePayload).resumeToken).toBe('backend-session-A');
    expect(
      events.some(
        (event) =>
          event.type === 'text_delta' &&
          (event.payload as { delta: string }).delta === 'flush-after-abort',
      ),
    ).toBe(false);
    expect(agent.resumeToken).toBe('backend-session-A');

    await collectEvents(agent.run('second'));
    expect(resumes).toEqual([undefined, 'backend-session-A']);
  });

  it('keeps the prior resume token when abort synthesis is needed', async () => {
    const controller = new AbortController();
    const resumes: (string | undefined)[] = [];
    let calls = 0;
    const adapter: AgentAdapter = {
      agent: 'claude-code',
      async *run(
        _prompt: string,
        options?: AgentOptions,
      ): AsyncGenerator<AgentEvent, void, void> {
        resumes.push(options?.resume);
        calls += 1;
        if (calls === 1) {
          yield doneEvent('claude-code', 'success', 'test-sid', {
            resumeToken: 'tok-A',
          });
          return;
        }
        if (calls === 2) {
          yield textEvent('claude-code', 'start');
          await new Promise(() => {});
          return;
        }
        yield doneEvent('claude-code', 'success');
      },
      async isAvailable() {
        return true;
      },
    };
    const agent = new Cligent(adapter);
    await collectEvents(agent.run('seed'));

    const gen = agent.run('abort', { abortSignal: controller.signal });
    const first = await gen.next();
    expect(first.done).toBe(false);
    controller.abort();
    const events: CligentEvent[] = [];
    for await (const event of gen) {
      events.push(event);
    }

    const done = events[events.length - 1];
    expect(done.type).toBe('done');
    expect((done.payload as DonePayload).status).toBe('interrupted');
    expect((done.payload as DonePayload).resumeToken).toBe('tok-A');
    expect(agent.resumeToken).toBe('tok-A');

    await collectEvents(agent.run('after abort'));
    expect(resumes).toEqual([undefined, 'tok-A', 'tok-A']);
  });

  it('pre-aborted signal yields done(interrupted) without calling adapter', async () => {
    let adapterRan = false;
    const adapter: AgentAdapter = {
      agent: 'claude-code',
      run(): AsyncGenerator<AgentEvent, void, void> {
        adapterRan = true;
        return (async function* () {
          yield textEvent('claude-code', 'hi');
          yield doneEvent('claude-code');
        })();
      },
      async isAvailable() {
        return true;
      },
    };

    const controller = new AbortController();
    controller.abort();

    const agent = new Cligent(adapter);
    const events = await collectEvents(
      agent.run('hi', { abortSignal: controller.signal }),
    );

    expect(adapterRan).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('done');
    expect((events[0].payload as DonePayload).status).toBe('interrupted');
  });

  // engine-108: adapter throw
  it('yields error + done on adapter throw', async () => {
    const adapter = createMockAdapter(
      'claude-code',
      [textEvent('claude-code', 'hello')],
      { throwAfter: 1, throwError: new Error('boom') },
    );
    const agent = new Cligent(adapter);
    const events = await collectEvents(agent.run('hi'));

    expect(events).toHaveLength(3);
    expect(events[0].type).toBe('text');
    expect(events[1].type).toBe('error');
    expect((events[1].payload as { code: string }).code).toBe('ADAPTER_ERROR');
    expect(events[2].type).toBe('done');
    expect((events[2].payload as DonePayload).status).toBe('error');
  });

  it('synthesized done omits token placeholders', async () => {
    const adapter = createMockAdapter('claude-code', [], {
      throwAfter: 0,
      throwError: new Error('fail'),
    });
    const agent = new Cligent(adapter);
    const events = await collectEvents(agent.run('hi'));

    const done = events.find((e) => e.type === 'done')!;
    const payload = done.payload as DonePayload;
    expect(payload.usage.tokens).toBeUndefined();
    expect(payload.usage.cost).toBeUndefined();
    expect(payload.usage.toolUses).toBe(0);
    expect(payload.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('keeps observed tool uses when done must be synthesized', async () => {
    const adapter = createMockAdapter(
      'claude-code',
      [
        createEvent(
          'tool_use',
          'claude-code',
          {
            toolName: 'Bash',
            toolUseId: 'observed-before-exhaustion',
            input: { command: 'true' },
          },
          'tool-session',
        ),
      ],
    );
    const agent = new Cligent(adapter);

    const events = await collectEvents(agent.run('hi'));
    const done = events.find((event) => event.type === 'done')!;
    expect((done.payload as DonePayload).usage).toEqual({
      toolUses: 1,
    });
  });

  // engine-109: missing done
  it('synthesizes MISSING_DONE on exhaustion without done', async () => {
    const adapter = createMockAdapter('claude-code', [
      textEvent('claude-code', 'hello'),
    ]);
    const agent = new Cligent(adapter);
    const events = await collectEvents(agent.run('hi'));

    expect(events).toHaveLength(3);
    expect(events[1].type).toBe('error');
    expect((events[1].payload as { code: string }).code).toBe('MISSING_DONE');
    expect(events[2].type).toBe('done');
    expect((events[2].payload as DonePayload).status).toBe('error');
  });

  // engine-110: done-cardinality race
  it('yields exactly one done when abort races adapter done', async () => {
    const controller = new AbortController();
    const adapter: AgentAdapter = {
      agent: 'claude-code',
      async *run(): AsyncGenerator<AgentEvent, void, void> {
        yield doneEvent('claude-code');
      },
      async isAvailable() {
        return true;
      },
    };

    controller.abort();
    const agent = new Cligent(adapter);
    const events = await collectEvents(
      agent.run('hi', { abortSignal: controller.signal }),
    );
    const doneEvents = events.filter((e) => e.type === 'done');
    expect(doneEvents).toHaveLength(1);
  });

  it('suppresses post-done events', async () => {
    const adapter: AgentAdapter = {
      agent: 'claude-code',
      async *run(): AsyncGenerator<AgentEvent, void, void> {
        yield textEvent('claude-code', 'before');
        yield doneEvent('claude-code');
        yield textEvent('claude-code', 'after-done');
      },
      async isAvailable() {
        return true;
      },
    };
    const agent = new Cligent(adapter);
    const events = await collectEvents(agent.run('hi'));

    expect(events).toHaveLength(2);
    expect(events[0].type).toBe('text');
    expect(events[1].type).toBe('done');
  });

  it('running flag resets after error', async () => {
    const adapter = createMockAdapter('claude-code', [], {
      throwAfter: 0,
      throwError: new Error('fail'),
    });
    const agent = new Cligent(adapter);

    await collectEvents(agent.run('first'));
    // Should not throw — running flag was reset
    const events = await collectEvents(agent.run('second'));
    expect(events.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Parallel
// ---------------------------------------------------------------------------

describe('Cligent.parallel', () => {
  // engine-111: interleaving
  it('interleaves events from multiple agents', async () => {
    const a1 = createMockAdapter('claude-code', [
      textEvent('claude-code', 'a1'),
      doneEvent('claude-code'),
    ]);
    const a2 = createMockAdapter('codex', [
      textEvent('codex', 'a2'),
      doneEvent('codex'),
    ]);

    const agent1 = new Cligent(a1, { role: 'coder' });
    const agent2 = new Cligent(a2, { role: 'reviewer' });

    const events = await collectEvents(
      Cligent.parallel([
        { agent: agent1, prompt: 'hi' },
        { agent: agent2, prompt: 'hi' },
      ]),
    );

    const types = events.map((e) => e.type);
    expect(events).toHaveLength(4);
    expect(types.filter((t) => t === 'done')).toHaveLength(2);
    expect(types.filter((t) => t === 'text')).toHaveLength(2);
    for (const [agent, role] of [
      ['claude-code', 'coder'],
      ['codex', 'reviewer'],
    ] as const) {
      const sourceEvents = events.filter((event) => event.agent === agent);
      expect(sourceEvents).toHaveLength(2);
      expect(
        sourceEvents.filter((event) => event.type === 'done'),
      ).toHaveLength(1);
      for (const event of sourceEvents) {
        expect(event.agent).toBe(agent);
        expect(event.role).toBe(role);
      }
    }
  });

  it('omits role from every event for role-less parallel agents', async () => {
    const agent1 = new Cligent(
      createMockAdapter('claude-code', [
        textEvent('claude-code', 'a1'),
        doneEvent('claude-code'),
      ]),
    );
    const agent2 = new Cligent(
      createMockAdapter('codex', [
        textEvent('codex', 'a2'),
        doneEvent('codex'),
      ]),
    );

    const events = await collectEvents(
      Cligent.parallel([
        { agent: agent1, prompt: 'hi' },
        { agent: agent2, prompt: 'hi' },
      ]),
    );

    expect(events).toHaveLength(4);
    expect(events.filter((event) => event.type === 'done')).toHaveLength(2);
    for (const agent of ['claude-code', 'codex']) {
      const sourceEvents = events.filter((event) => event.agent === agent);
      expect(sourceEvents).toHaveLength(2);
      expect(
        sourceEvents.filter((event) => event.type === 'done'),
      ).toHaveLength(1);
      for (const event of sourceEvents) {
        expect(event.agent).toBe(agent);
        expect(event).not.toHaveProperty('role');
      }
    }
  });

  // engine-112: error isolation
  it('isolates errors: one fails, other continues', async () => {
    const failing = createMockAdapter(
      'claude-code',
      [textEvent('claude-code', 'before-error')],
      { throwAfter: 1, throwError: new Error('fail') },
    );
    const healthy = createMockAdapter('codex', [
      textEvent('codex', 'ok'),
      doneEvent('codex'),
    ]);

    const agent1 = new Cligent(failing);
    const agent2 = new Cligent(healthy);

    const events = await collectEvents(
      Cligent.parallel([
        { agent: agent1, prompt: 'hi' },
        { agent: agent2, prompt: 'hi' },
      ]),
    );

    // Healthy completes
    expect(events.some((e) => e.agent === 'codex' && e.type === 'done')).toBe(true);
    // Failing gets error + done
    const failEvents = events.filter((e) => e.agent === 'claude-code');
    expect(failEvents.some((e) => e.type === 'error')).toBe(true);
    expect(
      failEvents.some(
        (e) =>
          e.type === 'done' &&
          (e.payload as DonePayload).status === 'error',
      ),
    ).toBe(true);
  });

  // engine-113: missing-done isolation
  it('missing-done on one agent does not affect others', async () => {
    const noDone = createMockAdapter('claude-code', [
      textEvent('claude-code', 'hi'),
    ]);
    const healthy = createMockAdapter('codex', [
      textEvent('codex', 'ok'),
      doneEvent('codex'),
    ]);

    const agent1 = new Cligent(noDone);
    const agent2 = new Cligent(healthy);

    const events = await collectEvents(
      Cligent.parallel([
        { agent: agent1, prompt: 'hi' },
        { agent: agent2, prompt: 'hi' },
      ]),
    );

    const ccEvents = events.filter((e) => e.agent === 'claude-code');
    expect(
      ccEvents.some(
        (e) =>
          e.type === 'error' &&
          (e.payload as { code: string }).code === 'MISSING_DONE',
      ),
    ).toBe(true);

    const codexEvents = events.filter((e) => e.agent === 'codex');
    expect(
      codexEvents.some(
        (e) =>
          e.type === 'done' &&
          (e.payload as DonePayload).status === 'success',
      ),
    ).toBe(true);
  });

  // engine-114: per-task and shared abort
  it('per-task abort only affects that task', async () => {
    const controller = new AbortController();
    const stalling: AgentAdapter = {
      agent: 'claude-code',
      async *run(): AsyncGenerator<AgentEvent, void, void> {
        yield textEvent('claude-code', 'start');
        await new Promise(() => {}); // stall
      },
      async isAvailable() {
        return true;
      },
    };
    const healthy = createMockAdapter('codex', [
      textEvent('codex', 'ok'),
      doneEvent('codex'),
    ]);

    const agent1 = new Cligent(stalling);
    const agent2 = new Cligent(healthy);

    setTimeout(() => controller.abort(), 10);

    const events = await collectEvents(
      Cligent.parallel([
        { agent: agent1, prompt: 'hi', overrides: { abortSignal: controller.signal } },
        { agent: agent2, prompt: 'hi' },
      ]),
    );

    // claude-code got interrupted
    expect(
      events.some(
        (e) =>
          e.agent === 'claude-code' &&
          e.type === 'done' &&
          (e.payload as DonePayload).status === 'interrupted',
      ),
    ).toBe(true);

    // codex still completed
    expect(
      events.some(
        (e) =>
          e.agent === 'codex' &&
          e.type === 'done' &&
          (e.payload as DonePayload).status === 'success',
      ),
    ).toBe(true);
  });

  it('shared abort cancels all tasks', async () => {
    const controller = new AbortController();
    const stalling1: AgentAdapter = {
      agent: 'claude-code',
      async *run(): AsyncGenerator<AgentEvent, void, void> {
        yield textEvent('claude-code', 'start');
        await new Promise(() => {});
      },
      async isAvailable() {
        return true;
      },
    };
    const stalling2: AgentAdapter = {
      agent: 'codex',
      async *run(): AsyncGenerator<AgentEvent, void, void> {
        yield textEvent('codex', 'start');
        await new Promise(() => {});
      },
      async isAvailable() {
        return true;
      },
    };

    const agent1 = new Cligent(stalling1);
    const agent2 = new Cligent(stalling2);

    setTimeout(() => controller.abort(), 10);

    const events = await collectEvents(
      Cligent.parallel([
        { agent: agent1, prompt: 'hi', overrides: { abortSignal: controller.signal } },
        { agent: agent2, prompt: 'hi', overrides: { abortSignal: controller.signal } },
      ]),
    );

    const doneEvents = events.filter((e) => e.type === 'done');
    expect(doneEvents.length).toBeGreaterThanOrEqual(2);
    for (const d of doneEvents) {
      expect((d.payload as DonePayload).status).toBe('interrupted');
    }
  });

  it('empty tasks yields nothing', async () => {
    const events = await collectEvents(Cligent.parallel([]));
    expect(events).toHaveLength(0);
  });
});

describe.each(['Cligent', 'low-level'])(
  '%s outside failures (engine-150)',
  (api) => {
    const retryAtMs = Date.now() + 86_400_000;
    const timedLimit = Object.freeze({
      kind: 'rate_limit',
      retryAtMs,
    } as const);
    const limit = Object.freeze({ kind: 'rate_limit' } as const);
    const unavailable = Object.freeze({ kind: 'unavailable' } as const);
    const authentication = Object.freeze({ kind: 'authentication' } as const);
    const diagnostic = { code: 'PROVIDER_ERROR', message: 'HTTP 429' };

    it.each([
      {
        name: 'limit with future retry',
        outsideFailure: timedLimit,
        recoverable: false,
      },
      {
        name: 'limit without timing',
        outsideFailure: limit,
        recoverable: true,
      },
      { name: 'unavailable', outsideFailure: unavailable, recoverable: true },
      {
        name: 'authentication',
        outsideFailure: authentication,
        recoverable: false,
      },
      {
        name: 'ordinary failure',
        outsideFailure: undefined,
        recoverable: false,
      },
    ])(
      'forwards $name in a single invocation',
      async ({ outsideFailure, recoverable }) => {
        const failure = outsideFailure ? { outsideFailure } : {};
        const error = { ...diagnostic, recoverable, ...failure };
        const terminal = {
          status: 'error' as const,
          resumeToken: 'continued',
          ...failure,
        };
        const calls: Array<string | undefined> = [];
        const adapter: AgentAdapter = {
          agent: 'test-agent',
          async isAvailable() {
            return true;
          },
          async *run(_prompt, options) {
            calls.push(options?.resume);
            yield createEvent('error', 'test-agent', error, 'saved');
            yield doneEvent('test-agent', 'error', 'saved', terminal);
          },
        };
        const agent = new Cligent(adapter);
        const registry = new AdapterRegistry();
        registry.register(adapter);
        const options = { resume: 'saved' };
        const events = await collectEvents(
          api === 'Cligent'
            ? agent.run('continue', options)
            : runAgent(adapter.agent, 'continue', options, registry),
        );
        expect(events.map(({ type }) => type)).toEqual(['error', 'done']);
        expect(events[0].payload).toStrictEqual(error);
        expect(events[1].payload).toStrictEqual({
          ...terminal,
          usage: {
            toolUses: 1,
            tokens: {
              coverage: 'complete',
              totals: { input: { total: 10 }, output: { total: 20 } },
            },
          },
          durationMs: 100,
        });
        if (api === 'Cligent') expect(agent.resumeToken).toBe('continued');
        expect(calls).toEqual(['saved']);
        expect(Date.now()).toBeLessThan(retryAtMs);
      },
    );

    it('keeps observations local to each event and each overlapping invocation', async () => {
      const runs: Array<{
        role: string;
        outsideFailure: OutsideFailure;
        status?: DonePayload['status'];
        terminalFailure?: OutsideFailure;
        synthesis?: 'ADAPTER_ERROR' | 'MISSING_DONE';
      }> = [
        {
          role: 'limited',
          outsideFailure: timedLimit,
          status: 'error',
          terminalFailure: timedLimit,
        },
        {
          role: 'recovered',
          outsideFailure: authentication,
          status: 'success',
        },
        { role: 'unrelated', outsideFailure: unavailable, status: 'error' },
        { role: 'throwing', outsideFailure: limit, synthesis: 'ADAPTER_ERROR' },
        {
          role: 'exhausted',
          outsideFailure: authentication,
          synthesis: 'MISSING_DONE',
        },
      ];
      const calls: string[] = [];
      const allErrorsObserved = deferred();
      const tasks = runs.map(
        ({ role, outsideFailure, status, terminalFailure, synthesis }) => ({
          prompt: role,
          adapter: {
            agent: 'test-agent',
            async isAvailable() {
              return true;
            },
            async *run(prompt: string) {
              calls.push(prompt);
              yield createEvent(
                'error',
                'test-agent',
                {
                  ...diagnostic,
                  recoverable: true,
                  outsideFailure,
                },
                role,
              );
              await allErrorsObserved.promise;
              if (synthesis === 'ADAPTER_ERROR')
                throw new Error('adapter exploded');
              if (status) {
                yield doneEvent('test-agent', status, role, {
                  resumeToken: role,
                  ...(terminalFailure
                    ? { outsideFailure: terminalFailure }
                    : {}),
                });
              }
            },
          } satisfies AgentAdapter,
        }),
      );
      const events: CligentEvent[] = [];
      const stream =
        api === 'Cligent'
          ? Cligent.parallel(
              tasks.map(({ adapter, prompt }) => ({
                agent: new Cligent(adapter, { role: prompt }),
                prompt,
              })),
            )
          : runParallel(tasks);
      for await (const event of stream) {
        events.push(event);
        if (events.length === runs.length) allErrorsObserved.resolve();
      }

      expect(events.slice(0, runs.length).map(({ type }) => type)).toEqual(
        runs.map(() => 'error'),
      );
      expect(calls.sort()).toEqual(runs.map(({ role }) => role).sort());
      for (const {
        role,
        outsideFailure,
        status,
        terminalFailure,
        synthesis,
      } of runs) {
        const [error, ...remaining] = events.filter(
          (event) =>
            (api === 'Cligent' ? event.role : event.sessionId) === role,
        );
        expect(error).toMatchObject({ type: 'error', sessionId: role });
        expect(error.payload).toStrictEqual({
          ...diagnostic,
          recoverable: true,
          outsideFailure,
        });
        const done = remaining.at(-1);
        expect(remaining.map(({ type }) => type)).toEqual(
          synthesis ? ['error', 'done'] : ['done'],
        );
        expect(done?.payload).toMatchObject({ status: status ?? 'error' });
        if (terminalFailure)
          expect(done?.payload).toHaveProperty(
            'outsideFailure',
            terminalFailure,
          );
        else expect(done?.payload).not.toHaveProperty('outsideFailure');
        if (synthesis) {
          expect(remaining[0].payload).toMatchObject({
            code: synthesis,
            recoverable: false,
          });
          expect(remaining[0].payload).not.toHaveProperty('outsideFailure');
          expect(done?.payload).not.toHaveProperty('resumeToken');
        } else {
          expect(done?.payload).toHaveProperty('resumeToken', role);
        }
      }
    });
  },
);

// engine-85: abandoning consumption after the error cannot retain a bad token.
it('clears a rejected automatic token before handing the error to the caller', async () => {
  let calls = 0;
  const received: Array<string | undefined> = [];
  const agent = new Cligent({
    agent: 'test-agent',
    async isAvailable() { return true; },
    async *run(_prompt, options) {
      received.push(options?.resume);
      calls++;
      if (calls === 1) {
        yield doneEvent('test-agent', 'success', 'saved', { resumeToken: 'saved' });
      } else if (calls === 2) {
        yield createEvent('error', 'test-agent', { code: 'SESSION_RESUME_REJECTED', message: 'missing', recoverable: true }, 'saved');
        yield doneEvent('test-agent', 'error', 'saved');
      } else {
        yield doneEvent('test-agent');
      }
    },
  });
  await collectEvents(agent.run('seed'));
  const rejected = agent.run('resume');
  expect((await rejected.next()).value?.type).toBe('error');
  expect(agent.resumeToken).toBeUndefined();
  await rejected.return(undefined);
  await collectEvents(agent.run('fresh'));
  expect(received).toEqual([undefined, 'saved', undefined]);
  expect(calls).toBe(3);
});

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

describe('Cligent skills forwarding', () => {
  function createSkillsRecorder(agent = 'custom-skills'): {
    adapter: AgentAdapter;
    received: unknown[];
  } {
    const received: unknown[] = [];
    const adapter: AgentAdapter = {
      agent,
      async *run(_prompt, options) {
        received.push(options?.skills);
        yield doneEvent(agent);
      },
      async isAvailable() {
        return true;
      },
    };
    return { adapter, received };
  }

  // engine-131 / engine-103: the instance list reaches the adapter unchanged
  // [engine-124], and a per-call list replaces it, including an empty one
  // [engine-3].
  it('forwards the instance list unchanged and replaces it with any per-call list', async () => {
    const defaults = Object.freeze(['skills/review', 'skills/lint/SKILL.md']);
    const perCall = Object.freeze(['skills/release']);
    const empty: readonly string[] = Object.freeze([]);
    const { adapter, received } = createSkillsRecorder();

    const agent = new Cligent(adapter, { skills: defaults });
    await collectEvents(agent.run('default'));
    await collectEvents(agent.run('replace', { skills: perCall }));
    await collectEvents(agent.run('empty', { skills: empty }));
    await collectEvents(agent.run('undefined', { skills: undefined }));
    await collectEvents(agent.run('other override', { model: 'other' }));
    const bare = new Cligent(adapter);
    await collectEvents(bare.run('omitted'));
    await collectEvents(bare.run('per-call', { skills: perCall }));

    expect(received).toHaveLength(7);
    expect(received[0]).toBe(defaults);
    expect(received[1]).toBe(perCall);
    expect(received[2]).toBe(empty);
    expect(received[3]).toBe(defaults);
    expect(received[4]).toBe(defaults);
    expect(received[5]).toBeUndefined();
    expect(received[6]).toBe(perCall);
    expect(defaults).toEqual(['skills/review', 'skills/lint/SKILL.md']);
  });

  // engine-130: a custom adapter admits its own skills value.
  it('passes any dynamic skills value to a custom adapter unchanged', async () => {
    const values: unknown[] = [
      'skills/review',
      [{ path: 'skills/review' }],
      [42, null],
      { review: 'skills/review' },
      null,
    ];
    const { adapter, received } = createSkillsRecorder();
    for (const value of values) {
      await collectEvents(
        new Cligent(adapter, { skills: value as never }).run('default'),
      );
      await collectEvents(
        new Cligent(adapter).run('per-call', { skills: value as never }),
      );
    }
    expect(received).toHaveLength(values.length * 2);
    values.forEach((value, index) => {
      expect(received[index * 2]).toBe(value);
      expect(received[index * 2 + 1]).toBe(value);
    });
  });

  // engine-133: constructor placement [engine-1] and per-run values reach a
  // custom adapter unchanged [engine-124], which admits its own value
  // [engine-132], malformed ones included.
  it('passes every nativeSkills value to a custom adapter unchanged', async () => {
    const received: unknown[] = [];
    const adapter: AgentAdapter = {
      agent: 'custom-native',
      async *run(_prompt, options) {
        received.push(options?.nativeSkills);
        yield doneEvent('custom-native');
      },
      async isAvailable() {
        return true;
      },
    };
    const values: unknown[] = [false, true, undefined, 'false', 0, {}];
    for (const value of values) {
      await collectEvents(
        new Cligent(adapter, { nativeSkills: value as never }).run('default'),
      );
      await collectEvents(
        new Cligent(adapter).run('per-call', { nativeSkills: value as never }),
      );
    }
    expect(received).toHaveLength(values.length * 2);
    values.forEach((value, index) => {
      expect(received[index * 2]).toBe(value);
      expect(received[index * 2 + 1]).toBe(value);
    });

    const parallel: unknown[] = [];
    const recorder = (agent: string): AgentAdapter => ({
      agent,
      async *run(_prompt, options) {
        parallel.push([agent, options?.nativeSkills]);
        yield doneEvent(agent);
      },
      async isAvailable() {
        return true;
      },
    });
    await collectEvents(
      Cligent.parallel([
        {
          agent: new Cligent(recorder('custom-off'), { nativeSkills: false }),
          prompt: 'a',
        },
        {
          agent: new Cligent(recorder('custom-on'), { nativeSkills: false }),
          prompt: 'b',
          overrides: { nativeSkills: true },
        },
        { agent: new Cligent(recorder('custom-omitted')), prompt: 'c' },
      ]),
    );
    expect(parallel).toEqual(
      expect.arrayContaining([
        ['custom-off', false],
        ['custom-on', true],
        ['custom-omitted', undefined],
      ]),
    );
    expect(parallel).toHaveLength(3);
  });

  it('forwards independent lists through Cligent.parallel', async () => {
    const first = Object.freeze(['skills/review']);
    const empty: readonly string[] = Object.freeze([]);
    const a = createSkillsRecorder('custom-a');
    const b = createSkillsRecorder('custom-b');
    const c = createSkillsRecorder('custom-c');

    await collectEvents(
      Cligent.parallel([
        { agent: new Cligent(a.adapter, { skills: first }), prompt: 'a' },
        {
          agent: new Cligent(b.adapter, { skills: first }),
          prompt: 'b',
          overrides: { skills: empty },
        },
        { agent: new Cligent(c.adapter), prompt: 'c' },
      ]),
    );

    expect(a.received).toHaveLength(1);
    expect(a.received[0]).toBe(first);
    expect(b.received).toHaveLength(1);
    expect(b.received[0]).toBe(empty);
    expect(c.received).toEqual([undefined]);
  });
});
