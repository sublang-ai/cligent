// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawn } from 'node:child_process';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import type { AgentEvent, OutsideFailure } from '../index.js';

const session = '3f0c2a57-8d4b-4e61-9a2f-5b7c1d9e0a84';
const diagnostic = 'Request failed';
type Frame = Record<string, unknown>;
const assistant = (error?: string, fields: Frame = {}) => ({
  type: 'assistant',
  message: { id: 'response', role: 'assistant', content: [] },
  parent_tool_use_id: null,
  error,
  ...fields,
});
const result = (fields: Frame = {}) => ({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  errors: [diagnostic],
  duration_ms: 10,
  duration_api_ms: 8,
  num_turns: 1,
  usage: { input_tokens: 1, output_tokens: 1 },
  modelUsage: {},
  total_cost_usd: 0,
  ...fields,
});
const limit = (fields: Frame = {}) => ({
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'rejected',
    rateLimitType: 'seven_day',
    resetsAt: 1_900_000_000,
    ...fields,
  },
});
const retry = {
  type: 'system',
  subtype: 'api_retry',
  error: 'rate_limit',
  error_status: 429,
};
const warning = limit({ status: 'allowed_warning' });
const limited = assistant('rate_limit');
const timed = { kind: 'rate_limit', retryAtMs: 1_900_000_000_000 } as const;

// The installed SDK exchanges control messages with a CLI stand-in. Only
// the native frames and process exit are scripted, never the SDK iterator.
const cli = `
  const { createInterface } = require('node:readline');
  const { randomUUID } = require('node:crypto');
  const { frames, exit } = JSON.parse(process.argv[1]);
  const send = value => console.log(JSON.stringify(value));
  const lines = createInterface({ input: process.stdin });
  lines.on('line', line => {
    const message = JSON.parse(line);
    if (message.type === 'control_request') {
      send({ type: 'control_response', response: {
        request_id: message.request_id, subtype: 'success', response: {}
      } });
    } else if (message.type === 'user') {
      for (const frame of frames) send({ session_id: '${session}', uuid: randomUUID(), ...frame });
      if (exit !== undefined) {
        process.exitCode = exit;
        process.stdin.destroy();
      }
    }
  });
`;

async function run(frames: Frame[], end?: number | 'abort') {
  let starts = 0;
  const adapter = new ClaudeCodeAdapter({
    probeExecutable: () => ({ state: 'present', path: process.execPath }),
    loadSdk: async () => ({
      query: (params) =>
        query({
          ...params,
          options: {
            ...params.options,
            spawnClaudeCodeProcess(options) {
              starts++;
              const init = {
                type: 'system',
                subtype: 'init',
                model: 'fixture',
                tools: [],
              };
              const script = {
                frames: [init, ...frames],
                exit: typeof end === 'number' ? end : undefined,
              };
              return spawn(
                process.execPath,
                ['-e', cli, JSON.stringify(script)],
                {
                  env: options.env,
                  signal: options.signal,
                  stdio: ['pipe', 'pipe', 'pipe'],
                },
              );
            },
          },
        }),
    }),
  });
  const events: AgentEvent[] = [];
  const controller = new AbortController();
  for await (const event of adapter.run('Run', {
    abortSignal: controller.signal,
  })) {
    events.push(event);
    if (end === 'abort' && event.type === 'text') {
      expect(event.payload.content).toBe(diagnostic);
      controller.abort();
    }
  }
  expect(starts).toBe(1);
  return events;
}

async function expectFailure(
  frames: Frame[],
  fields: Frame = {},
  failure?: OutsideFailure,
) {
  const terminal = result(fields);
  const events = await run([...frames, terminal]);
  expect(events.map((e) => e.type)).toEqual(['init', 'error', 'done']);
  expect(events[1].payload).toStrictEqual({
    code: terminal.subtype,
    message: diagnostic,
    recoverable: false,
    ...(failure ? { outsideFailure: failure } : {}),
  });
  expect(events[2].payload).toMatchObject({
    status: 'error',
    resumeToken: session,
  });
  if (failure)
    expect(events[2].payload).toHaveProperty('outsideFailure', failure);
  else expect(events[2].payload).not.toHaveProperty('outsideFailure');
}

describe('Claude Code outside failures through the installed SDK (claude-code-98)', () => {
  it.each([
    [429, 'rate_limit'],
    [401, 'authentication'],
    ...[500, 502, 503, 504, 529].map(
      (status) => [status, 'unavailable'] as const,
    ),
  ] as const)('uses terminal API status %i', async (status, kind) => {
    await expectFailure(
      [],
      { api_error_status: status, subtype: 'success' },
      { kind },
    );
  });

  it.each([
    ['rate_limit', 'rate_limit'],
    ['authentication_failed', 'authentication'],
    ['cloud_credential_error', 'authentication'],
    ['overloaded', 'unavailable'],
    ['server_error', 'unavailable'],
  ] as const)('uses the correlated root error %s', async (error, kind) => {
    await expectFailure(
      [assistant(error)],
      { api_error_status: null },
      { kind },
    );
  });

  it('uses typed gateway sign-in failure', async () => {
    await expectFailure(
      [],
      { startup_failure_reason: 'gateway_signin_required' },
      { kind: 'authentication' },
    );
  });

  it('uses terminal evidence after an earlier failed attempt', async () => {
    await expectFailure(
      [limited, retry],
      { api_error_status: 503 },
      { kind: 'unavailable' },
    );
  });

  it('does not copy a cause onto an earlier diagnostic or add an error for a status-only terminal', async () => {
    const events = await run([
      { type: 'error', message: 'HTTP 503', api_error_status: 503 },
      result({
        subtype: 'success',
        is_error: false,
        status: 'error',
        api_error_status: 401,
      }),
    ]);
    expect(events.map((e) => e.type)).toEqual(['init', 'error', 'done']);
    expect(events[1].payload).not.toHaveProperty('outsideFailure');
    expect(events[2].payload).toMatchObject({
      status: 'error',
      resumeToken: session,
      outsideFailure: { kind: 'authentication' },
    });
  });

  it('keeps the current root window across a child retry', async () => {
    await expectFailure(
      [limited, limit(), { ...retry, parent_tool_use_id: 'child' }],
      {},
      timed,
    );
  });

  it('drops the prior turn’s reset even when the terminal establishes a new limit', async () => {
    await expectFailure(
      [limit(), assistant('rate_limit', { user_message_uuid: 'first' })],
      { api_error_status: 429, user_message_uuid: 'second' },
      { kind: 'rate_limit' },
    );
  });

  it.each([true, false])(
    'observes a rejected weekly window before assistant = %s',
    async (before) => {
      await expectFailure(
        before ? [limit(), limited] : [limited, limit()],
        {},
        timed,
      );
    },
  );

  it.each([
    'five_hour',
    'seven_day_opus',
    'seven_day_sonnet',
    'seven_day_overage_included',
    undefined,
  ])(
    'uses the subscription reset for rateLimitType %s',
    async (rateLimitType) => {
      await expectFailure([limit({ rateLimitType }), limited], {}, timed);
    },
  );

  it('uses the blocked overage reset even when a subscription reset is present', async () => {
    const overage = limit({
      rateLimitType: 'overage',
      overageStatus: 'rejected',
      overageResetsAt: 1_910_000_000,
    });
    await expectFailure(
      [overage],
      { api_error_status: 429 },
      { kind: 'rate_limit', retryAtMs: 1_910_000_000_000 },
    );
  });

  it.each<[string, Frame[]]>([
    ['warning', [limit(), limited, warning]],
    ['allowance', [limit(), limit({ status: 'allowed' })]],
    ['credits required', [limit({ errorCode: 'credits_required' })]],
    ['missing', [limit({ resetsAt: undefined })]],
    ['zero', [limit({ resetsAt: 0 })]],
    ['unsafe', [limit({ resetsAt: Number.MAX_SAFE_INTEGER })]],
    ['wrong type', [limit({ resetsAt: '1900000000' })]],
    [
      'untyped with rejected overage',
      [limit({ rateLimitType: undefined, overageStatus: 'rejected' })],
    ],
    [
      'untyped with isUsingOverage',
      [limit({ rateLimitType: undefined, isUsingOverage: true })],
    ],
    [
      'untyped with overageInUse',
      [limit({ rateLimitType: undefined, overageInUse: true })],
    ],
    ['unknown window', [limit({ rateLimitType: 'future_window' })]],
    [
      'blocked overage without its own reset',
      [limit({ rateLimitType: 'overage', overageStatus: 'rejected' })],
    ],
    [
      'unblocked overage',
      [limit({ rateLimitType: 'overage', overageStatus: 'allowed' })],
    ],
    ['retry', [limit(), limited, retry]],
    [
      'later response',
      [
        limit(),
        limited,
        assistant(undefined, { message: { id: 'later', content: [] } }),
      ],
    ],
    ['foreign session', [{ ...limit(), session_id: 'other' }]],
    ['child', [{ ...limit(), agent_id: 'child' }]],
  ])('omits the reset for %s', async (_name, frames) => {
    await expectFailure(
      frames,
      { api_error_status: 429 },
      { kind: 'rate_limit' },
    );
  });

  it.each<[string, Frame[], Frame?]>([
    ['billing', [assistant('billing_error')], { api_error_status: 429 }],
    ['access', [assistant('oauth_org_not_allowed')], { api_error_status: 401 }],
    ['conflicting cause', [limited], { api_error_status: 503 }],
    [
      'conflicting startup',
      [],
      {
        api_error_status: 429,
        startup_failure_reason: 'gateway_signin_required',
      },
    ],
    ['unknown', [assistant('unknown')]],
    ['unsupported status', [limited], { api_error_status: 403 }],
    [
      'unsupported startup',
      [limited],
      { startup_failure_reason: 'config_file_invalid' },
    ],
    ['prose', [], { result: '429 usage limit resets tomorrow' }],
    ['child tool', [assistant('rate_limit', { parent_tool_use_id: 'tool' })]],
    ['subagent', [assistant('server_error', { agent_id: 'child' })]],
    ['foreign session', [assistant('server_error', { session_id: 'other' })]],
    [
      'different user',
      [assistant('server_error', { user_message_uuid: 'old' })],
      { user_message_uuid: 'new' },
    ],
    ['new response', [limited, assistant()]],
    [
      'new turn',
      [
        limited,
        {
          type: 'user',
          parent_tool_use_id: null,
          message: { role: 'user', content: 'next' },
        },
      ],
    ],
    ['superseding retry', [limited, retry]],
    [
      'new streamed response',
      [
        limited,
        {
          type: 'stream_event',
          parent_tool_use_id: null,
          event: { type: 'message_start' },
        },
      ],
    ],
    ['notice alone', [limit()]],
    ['retry alone', [retry]],
  ])('omits an outside cause for %s', async (_name, frames, fields) => {
    await expectFailure(frames, fields);
  });

  it.each<[string, Frame[], Frame, string]>([
    ['success after warning', [warning], { subtype: 'success' }, 'success'],
    [
      'success after limit',
      [limit(), limited],
      { subtype: 'success' },
      'success',
    ],
    [
      'turn limit',
      [limit(), limited],
      { subtype: 'error_max_turns' },
      'max_turns',
    ],
    [
      'budget limit',
      [limit(), limited],
      { subtype: 'error_max_budget_usd' },
      'max_budget',
    ],
    [
      'interrupted result',
      [limit(), limited],
      { subtype: 'success', status: 'interrupted' },
      'interrupted',
    ],
  ])('leaves %s unclassified', async (_name, frames, fields, status) => {
    const events = await run([
      ...frames,
      result({ ...fields, is_error: false, errors: [], result: 'finished' }),
    ]);
    expect(events.map((e) => e.type)).toEqual(['init', 'done']);
    expect(events[1].payload).toMatchObject({ status, resumeToken: session });
    expect(events[1].payload).not.toHaveProperty('outsideFailure');
  });

  it.each([
    [0, 'MISSING_RESULT'],
    [1, 'SDK_STREAM_ERROR'],
  ] as const)(
    'does not borrow a cause after CLI exit %i',
    async (exit, code) => {
      const events = await run([limit(), limited], exit);
      expect(events.map((e) => e.type)).toEqual(['init', 'error', 'done']);
      expect(events[1].payload).toMatchObject({ code, recoverable: false });
      expect(events[2].payload).toMatchObject({ status: 'error' });
      for (const event of events)
        expect(event.payload).not.toHaveProperty('outsideFailure');
    },
  );

  it('leaves caller interruption after a confirmed limit unclassified', async () => {
    // Abort on this response's text so the adapter has seen both frames.
    const response = assistant('rate_limit', {
      message: {
        id: 'response',
        role: 'assistant',
        content: [{ type: 'text', text: diagnostic }],
      },
    });
    const events = await run([limit(), response], 'abort');
    expect(events.map((e) => e.type)).toEqual(['init', 'text', 'done']);
    expect(events[2].payload).toMatchObject({
      status: 'interrupted',
      resumeToken: session,
    });
    expect(events[2].payload).not.toHaveProperty('outsideFailure');
  });
});
