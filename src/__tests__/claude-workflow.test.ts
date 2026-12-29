// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import { Cligent } from '../cligent.js';
import type { AgentEvent, RunOptions } from '../types.js';

const minute = 60_000;
const hour = 60 * minute;
const session = '3f0c2a57-8d4b-4e61-9a2f-5b7c1d9e0a84';
type Frame = Record<string, unknown>;
const tool = (
  id: string,
  name = 'Workflow',
  parent: string | null = null,
  input = {},
) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: {
    role: 'assistant',
    content: [{ type: 'tool_use', name, id, input }],
  },
});
const start = (id: string, task_type = 'local_workflow', run_id = id) => ({
  type: 'system',
  subtype: 'task_started',
  task_type,
  task_id: 'task-' + id,
  tool_use_id: id,
  run_id,
});
const notice = (id: string, status = 'stopped') => ({
  type: 'system',
  subtype: 'task_notification',
  task_id: 'task-' + id,
  run_id: id,
  status,
});
const origin = (runId: string) => ({ kind: 'task-notification', runId });
const replay = (id: string) => ({
  type: 'user',
  isReplay: true,
  parent_tool_use_id: null,
  origin: origin(id),
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content: 'report' }],
  },
});
const result = (text: string, fields: Frame = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: text,
  num_turns: 1,
  duration_ms: 17,
  duration_api_ms: 10,
  total_cost_usd: 0.25,
  usage: { input_tokens: 1, output_tokens: 1 },
  modelUsage: {
    fixture: {
      inputTokens: 10,
      cacheReadInputTokens: 2,
      cacheCreationInputTokens: 3,
      outputTokens: 8,
    },
  },
  ...fields,
});
const answer = result('answer');
const interim = result('working', {
  modelUsage: { fixture: { ...answer.modelUsage.fixture, inputTokens: 1 } },
});
const ack = result('', { num_turns: 0 });
const launch = [tool('a'), start('a')];
const ask = {
  type: 'control_request',
  request_id: 'ask',
  request: {
    subtype: 'can_use_tool',
    tool_name: 'Bash',
    tool_use_id: 'shell',
    input: { command: 'echo test' },
  },
};

// The pinned SDK owns the query, including control requests and stdin.
// Keep the process alive after kill so waiting for exit cannot pass unnoticed.
class Cli extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  exitCode: number | null = null;
  killed = false;
  input: Frame[] = [];

  constructor() {
    super();
    createInterface({ input: this.stdin }).on('line', (line) => {
      const value = JSON.parse(line);
      this.input.push(value);
      if (value.type === 'control_request') {
        this.send({
          type: 'control_response',
          response: {
            subtype: 'success',
            request_id: value.request_id,
            response: {},
          },
        });
      }
      if (value.type === 'user')
        this.send({
          type: 'system',
          subtype: 'init',
          model: 'fixture',
          tools: [],
        });
    });
  }

  send(...frames: Frame[]) {
    for (const frame of frames)
      this.stdout.write(
        JSON.stringify({ session_id: session, uuid: randomUUID(), ...frame }) +
          '\n',
      );
  }

  kill() {
    this.killed = true;
    return true;
  }

  exit(code: number) {
    this.exitCode = code;
    this.emit('exit', code, null);
    this.stdout.end();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type FixtureOptions = Pick<
  RunOptions,
  'approvalHandler' | 'permissions' | 'ultracode'
> & { early?: boolean; abortOnError?: boolean };
async function fixture({
  early,
  abortOnError,
  ...options
}: FixtureOptions = {}) {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const cli = new Cli();
  const controller = new AbortController();
  let released = false;
  let closing: () => boolean;
  const adapter = new ClaudeCodeAdapter({
    probeExecutable: () => ({ state: 'present', path: process.execPath }),
    loadSdk: async () => ({
      query({ prompt, options }) {
        if (typeof prompt === 'string')
          throw new Error('Expected streaming input');
        const stream = query({
          prompt: (async function* () {
            yield* prompt;
            released = true;
          })(),
          options: { ...options, spawnClaudeCodeProcess: () => cli },
        });
        const close = vi.spyOn(stream, 'close');
        const finish = vi.spyOn(stream, 'return');
        closing = () => !!(close.mock.calls.length || finish.mock.calls.length);
        return stream;
      },
    }),
  });
  const stream = new Cligent(adapter).run('Run', {
    abortSignal: controller.signal,
    ...options,
  });
  expect((await stream.next()).value?.type).toBe('init');
  const events: AgentEvent[] = [];
  const collection = (async () => {
    for await (const event of stream) {
      events.push(event);
      if (abortOnError && event.type === 'error') controller.abort();
      if (early && event.type === 'approval_request') break;
    }
  })();

  function open() {
    expect(events.map((e) => e.type)).not.toContain('done');
    expect(released).toBe(false);
    expect(closing()).toBe(false);
  }

  async function send(...frames: Frame[]) {
    open();
    cli.send(...frames);
    // Drain the in-memory pipes and the SDK/adapter promise chain before
    // changing the virtual clock. No process, network or timer to poll.
    await setImmediate();
  }

  async function advance(ms: number) {
    open();
    await vi.advanceTimersByTimeAsync(ms);
  }

  async function finish(status?: string, fields: Frame = {}) {
    await setImmediate();
    expect(released).toBe(true);
    expect(closing()).toBe(true);
    expect(cli.input.filter((f) => f.type === 'user')).toHaveLength(1);
    if (!early) {
      expect(events.filter((e) => e.type === 'done')).toMatchObject([
        {
          payload: {
            status,
            ...(status === 'success' ? { result: 'answer' } : {}),
            ...fields,
          },
        },
      ]);
    }
    if (cli.exitCode === null) cli.exit(0);
    await collection;
  }

  async function failure(code: string, durationMs: number) {
    await finish('error', { durationMs });
    expect(events.slice(-2)).toMatchObject([
      { type: 'error', payload: { code, recoverable: false } },
      { type: 'done' },
    ]);
    const terminal = events.at(-1)!.payload;
    expect(terminal).not.toHaveProperty('result');
    expect(terminal).not.toHaveProperty('resumeToken');
    const ids = new Set(
      events
        .filter((e) => e.type === 'tool_use')
        .map((e) => e.payload.toolUseId),
    );
    expect(terminal).toHaveProperty('usage', { toolUses: ids.size });
    if (code === 'WORKFLOW_TIMEOUT')
      expect(events.at(-2)!.payload).toHaveProperty(
        'message',
        'Claude Code Workflow wait timed out after 60 minutes',
      );
  }

  return { cli, controller, events, send, advance, finish, failure };
}

describe('Claude Workflow through Cligent and the pinned SDK (claude-code-105)', () => {
  it('ignores unsuccessful launches, child workflows and unrelated tasks', async () => {
    const run = await fixture();
    await run.send(
      tool('denied'),
      tool('failed'),
      {
        type: 'user',
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'denied', status: 'denied' },
            { type: 'tool_result', tool_use_id: 'failed', is_error: true },
          ],
        },
      },
      tool('child', 'Workflow', 'parent'),
      start('child'),
      tool('missing'),
      start('missing', 'local_workflow', ''),
      start('unknown'),
      tool('shell', 'Bash'),
      start('shell'),
      ...['local_bash', 'local_agent', 'local_monitor', 'mcp_task'].map(
        (type) => start('failed', type, type),
      ),
      answer,
      result('too late'),
    );
    await run.finish('success', { durationMs: 17 });
  });

  it('keeps host approval live and accounts once for overlapping reports delivered in one turn', async () => {
    let allow!: () => void;
    const run = await fixture({
      approvalHandler: async (request) =>
        new Promise((resolve) => {
          allow = () =>
            resolve(request.toolUseId === 'shell' ? 'allow_once' : 'deny');
        }),
    });
    await run.send(
      ...launch,
      tool('b'),
      start('b'),
      start('a'),
      notice('a', 'completed'),
      notice('b', 'failed'),
      interim,
      replay('other'),
      result('unrelated', { origin: origin('other') }),
    );
    await run.send(ask);
    expect(run.events.at(-1)?.type).toBe('approval_request');
    await run.advance(minute);
    allow();
    await setImmediate();
    expect(run.cli.input).toContainEqual(
      expect.objectContaining({
        type: 'control_response',
        response: expect.objectContaining({
          request_id: 'ask',
          response: expect.objectContaining({ behavior: 'allow' }),
        }),
      }),
    );
    await run.send(
      tool('shell', 'Bash'),
      tool('shell', 'Bash'),
      replay('a'),
      replay('b'),
      start('a'),
      ack,
      ack,
      result('answer', { total_cost_usd: 1 }),
      result('too late'),
    );
    await run.finish('success', {
      durationMs: minute,
      usage: {
        toolUses: 3,
        cost: { amount: 1, currency: 'USD', source: 'agent-estimate' },
        tokens: {
          coverage: 'complete',
          totals: { input: { total: 15 }, output: { total: 8 } },
        },
      },
    });
    expect(run.events.map((e) => e.type)).toEqual([
      'tool_use',
      'tool_use',
      'approval_request',
      'approval_response',
      'tool_use',
      'tool_use',
      'done',
    ]);
    expect(run.events[3].payload).toMatchObject({
      source: 'host',
      decision: 'allow_once',
    });
  });

  it.each([
    [
      'error',
      { subtype: 'error_during_execution', is_error: true, errors: ['ended'] },
    ],
    ['interrupted', { status: 'interrupted' }],
    ['max_budget', { subtype: 'error_max_budget_usd' }],
    ['max_turns', { subtype: 'error_max_turns' }],
  ] as const)('ends immediately on %s', async (status, fields) => {
    const run = await fixture();
    await run.send(...launch, interim, result('ended', fields));
    await run.finish(status, { result: 'ended' });
    expect(run.events.map((e) => e.type)).toEqual(
      status === 'error' ? ['tool_use', 'error', 'done'] : ['tool_use', 'done'],
    );
  });

  it.each([false, true])(
    'releases a TaskStop mid-turn, replacement = %s',
    async (replacement) => {
      const run = await fixture();
      await run.send(
        ...launch,
        tool('stop', 'TaskStop', null, { task_id: 'task-a' }),
        notice('a'),
      );
      if (replacement)
        await run.send(
          tool('b', 'Workflow', null, { resumeFromRunId: 'a' }),
          start('b'),
          notice('a'),
          interim,
        );
      await run.send(
        replacement ? result('answer', { origin: origin('b') }) : answer,
      );
      await run.finish('success');
    },
  );

  it('keeps the other report pending when one workflow stops', async () => {
    const run = await fixture();
    await run.send(
      ...launch,
      tool('b'),
      start('b', 'local_workflow', 'run-b'),
      notice('a'),
      result('wrong kind', { origin: { kind: 'other', runId: 'run-b' } }),
      result('wrong identifier', { origin: origin('b') }),
      result('answer', { origin: origin('run-b') }),
    );
    await run.finish('success');
  });

  it('allows an active turn to continue after a between-turn stop', async () => {
    const run = await fixture();
    await run.send(...launch, interim, notice('a'), ack);
    await run.advance(hour - 1);
    await run.send(tool('read', 'Read'));
    await run.advance(minute);
    await run.send(answer);
    await run.finish('success');
  });

  it('expires idle time from the last stop despite acknowledgements', async () => {
    const run = await fixture();
    await run.send(...launch, interim);
    await run.advance(minute);
    await run.send(notice('a'), ack);
    await run.advance(hour - 1);
    await run.send(ack, notice('a'), replay('other'));
    await run.advance(1);
    await run.failure('WORKFLOW_TIMEOUT', minute + hour);
  });

  it.each([
    [0, false, 'MISSING_RESULT'],
    [0, true, 'MISSING_RESULT'],
    [1, false, 'SDK_STREAM_ERROR'],
    [1, true, 'SDK_STREAM_ERROR'],
  ] as const)(
    'handles exit %i after stop = %s',
    async (exit, stopped, code) => {
      const run = await fixture();
      await run.send(...launch, interim, ...(stopped ? [notice('a')] : []));
      run.cli.exit(exit);
      await run.failure(code, 0);
      if (!exit)
        expect(run.events.at(-2)!.payload).toHaveProperty(
          'message',
          'Claude Code SDK stream ended before the Workflow answer',
        );
    },
  );

  it('expires the original report during a stalled read despite unrelated traffic and overlap', async () => {
    const run = await fixture();
    await run.advance(minute);
    await run.send(...launch);
    await run.advance(30 * minute);
    await run.send(
      interim,
      start('a'),
      tool('b'),
      start('b'),
      notice('other'),
      replay('other'),
      ack,
    );
    await run.advance(30 * minute - 1);
    await run.advance(1);
    await run.failure('WORKFLOW_TIMEOUT', hour + minute);
  });

  it.each([
    { permissions: {}, ultracode: false },
    { permissions: { mode: 'auto' }, ultracode: true },
    { permissions: { mode: 'bypass' }, ultracode: false },
    { permissions: { fileWrite: 'allow' }, ultracode: true },
  ] as const)(
    'allows 56 minutes of active work after a replay at minute five with %j',
    async (options) => {
      const run = await fixture(options);
      await run.send(...launch, interim);
      await run.advance(5 * minute);
      await run.send(replay('a'));
      await run.advance(56 * minute);
      await run.send(answer);
      await run.finish('success', { durationMs: 61 * minute });
    },
  );

  it('allows successive 40-minute workflows', async () => {
    const run = await fixture();
    await run.send(...launch, interim);
    await run.advance(40 * minute);
    await run.send(replay('a'), tool('b'), start('b'), interim);
    await run.advance(40 * minute);
    await run.send(result('answer', { origin: origin('b') }));
    await run.finish('success', { durationMs: 80 * minute });
  });

  it.each([false, true])(
    'interrupts within the drain across the deadline, racing stop = %s',
    async (stopped) => {
      const run = await fixture();
      await run.send(...launch, interim);
      await run.advance(hour - 100);
      if (stopped) run.cli.send(notice('a'));
      run.controller.abort();
      await vi.advanceTimersByTimeAsync(500);
      await run.finish('interrupted', { usage: { toolUses: 1 } });
      expect(run.events.map((e) => e.type)).toEqual(['tool_use', 'done']);
    },
  );

  it('honors cancellation after the timeout diagnostic and before done', async () => {
    const run = await fixture({ abortOnError: true });
    await run.send(...launch, interim);
    await run.advance(hour);
    await run.finish('interrupted', { usage: { toolUses: 1 } });
    expect(run.events.map((e) => e.type)).toEqual([
      'tool_use',
      'error',
      'done',
    ]);
  });

  it('closes on early return during an approval with a stalled SDK read', async () => {
    const run = await fixture({
      early: true,
      approvalHandler: async () => new Promise(() => {}),
    });
    await run.send(...launch, interim);
    await run.send(ask);
    await run.finish();
    expect(run.events.map((e) => e.type)).toEqual([
      'tool_use',
      'approval_request',
    ]);
  });
});
