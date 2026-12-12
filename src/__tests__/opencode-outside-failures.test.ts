// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { PassThrough } from 'node:stream';

import { createOpencodeClient } from '@opencode-ai/sdk/v2';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OpenCodeAdapter, wrapOpencodeClient } from '../adapters/opencode.js';
import type {
  AgentEvent,
  DonePayload,
  ErrorPayload,
  OutsideFailure,
} from '../types.js';

const ROOT = 'outside-failure-session';
const OBSERVED_AT = Date.UTC(2030, 0, 1, 0, 0, 0, 123);
const INACTIVITY_MS = 250;
const AUTHENTICATION = { kind: 'authentication' } as const;
const RATE_LIMIT = { kind: 'rate_limit' } as const;
const UNAVAILABLE = { kind: 'unavailable' } as const;

afterEach(() => {
  vi.restoreAllMocks();
});

type Mode = 'managed' | 'external';
type NativeError = { name: string; data: { message: string } };

const idle = { type: 'session.idle', properties: { sessionID: ROOT } };

function apiError(data: Record<string, unknown> = {}) {
  return {
    name: 'APIError',
    data: { message: 'Provider request failed', isRetryable: false, ...data },
  };
}

function providerCode(code: string) {
  return JSON.stringify({ error: { code } });
}

function rootError(
  error: NativeError,
  envelope: 'properties' | 'data' = 'properties',
) {
  return { type: 'session.error', [envelope]: { sessionID: ROOT, error } };
}

class FixtureChild extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  closed = false;

  exit(code: number | null, signal: NodeJS.Signals | null = null) {
    if (this.closed) return;
    this.closed = true;
    this.stdout.end();
    this.stderr.end();
    this.emit('close', code, signal);
  }

  kill(signal: NodeJS.Signals) {
    this.exit(null, signal);
    return true;
  }
}

interface Script {
  frames?: readonly unknown[];
  beforePromptReply?: () => void;
  syncReply?: (promptMessageId: string) => unknown;
  sessionFailure?: 'refused' | 'closed' | { status: number; code?: string };
  status?: Record<string, unknown> | 'closed';
  hangAbort?: boolean;
}

async function startFixture(script: Script) {
  const requests: string[] = [];
  const child = new FixtureChild();
  let subscriber: ServerResponse | undefined;
  let abortResponse: ServerResponse | undefined;

  const json = (response: ServerResponse, body: unknown, status = 200) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  const send = (response: ServerResponse, frame: unknown) => {
    response.write(`data: ${JSON.stringify(frame)}\n\n`);
  };
  const serve = async (request: IncomingMessage, response: ServerResponse) => {
    const path = new URL(request.url!, 'http://localhost').pathname;
    const route = `${request.method} ${path}`;
    requests.push(route);
    switch (route) {
      case 'GET /global/health':
        json(response, { healthy: true, version: '1.18.33' });
        return;
      case 'POST /session':
        if (script.sessionFailure === 'closed') {
          request.socket.destroy();
        } else if (typeof script.sessionFailure === 'object') {
          const { status, code } = script.sessionFailure;
          response.setHeader('retry-after-ms', '3000');
          response.setHeader('retry-after', '99');
          json(
            response,
            { message: 'Local OpenCode route failed', code },
            status,
          );
        } else {
          json(response, { id: ROOT, title: 'Cligent run' });
        }
        return;
      case 'GET /event':
        subscriber = response;
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        send(response, { type: 'server.connected', properties: {} });
        return;
      case `POST /session/${ROOT}/prompt_async`:
      case `POST /session/${ROOT}/message`: {
        let body = '';
        for await (const chunk of request) body += String(chunk);
        const { messageID } = JSON.parse(body) as { messageID: string };
        if (!messageID) throw new Error('Prompt omitted its message ID');
        if (!subscriber)
          throw new Error('Prompt arrived before the SSE subscription');
        script.beforePromptReply?.();
        if (script.syncReply) json(response, script.syncReply(messageID));
        else response.writeHead(204).end();
        for (const frame of script.frames ?? [idle]) send(subscriber, frame);
        return;
      }
      case 'GET /session/status':
        if (script.status === 'closed') {
          request.socket.destroy();
          return;
        }
        json(response, script.status ?? {});
        return;
      case `POST /session/${ROOT}/abort`:
        if (script.hangAbort) abortResponse = response;
        else json(response, true);
        return;
      case 'POST /instance/dispose':
        json(response, true);
        return;
      default:
        json(response, { message: `Unexpected fixture request ${route}` }, 404);
    }
  };
  const server = createServer((request, response) => {
    void serve(request, response).catch((error: unknown) => {
      if (response.headersSent) response.destroy();
      else json(response, { message: String(error) }, 500);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('No fixture port');
  const url = `http://127.0.0.1:${address.port}`;
  const shutdown = async () => {
    if (!server.listening) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  };
  if (script.sessionFailure === 'refused') await shutdown();

  return {
    url,
    requests,
    child,
    spawnProcess() {
      setImmediate(() =>
        child.stdout.write(`opencode server listening on ${url}\n`),
      );
      return child as unknown as ChildProcessWithoutNullStreams;
    },
    closeSse() {
      subscriber?.destroy();
    },
    finishAbort() {
      if (abortResponse) json(abortResponse, true);
    },
    shutdown,
  };
}

type Fixture = Awaited<ReturnType<typeof startFixture>>;

async function runFixture(
  mode: Mode,
  script: Script = {},
  options: {
    inactivityMs?: number;
    signal?: AbortSignal;
    onEvent?: (event: AgentEvent, fixture: Fixture) => void;
  } = {},
) {
  const fixture = await startFixture(script);
  try {
    const adapter = new OpenCodeAdapter(
      {
        mode,
        serverUrl: mode === 'external' ? fixture.url : 'http://127.0.0.1:0',
        eventInactivityTimeoutMs: options.inactivityMs ?? 4_000,
      },
      {
        spawnProcess: fixture.spawnProcess,
        probeCliAvailability: async () => true,
        ...(script.syncReply
          ? {
              loadSdk: async () => ({
                createClient: ({ baseUrl } = {}) => {
                  const real = createOpencodeClient({ baseUrl });
                  // Select the adapter's synchronous compatibility path while
                  // retaining the installed SDK's HTTP and SSE codecs.
                  Object.defineProperty(real.session, 'promptAsync', {
                    value: undefined,
                  });
                  return wrapOpencodeClient(
                    real as unknown as Record<string, unknown>,
                    {
                      apiVersion: 'v2',
                    },
                  );
                },
              }),
            }
          : {}),
      },
    );
    const events: AgentEvent[] = [];
    for await (const event of adapter.run('Use the scripted server.', {
      abortSignal: options.signal,
    })) {
      events.push(event);
      options.onEvent?.(event, fixture);
    }
    return { events, requests: fixture.requests };
  } finally {
    await fixture.shutdown();
  }
}

function expectClassification(
  payload: ErrorPayload | DonePayload,
  expected?: OutsideFailure,
) {
  if (expected === undefined)
    expect(payload).not.toHaveProperty('outsideFailure');
  else expect(payload.outsideFailure).toStrictEqual(expected);
}

function expectRun(
  events: AgentEvent[],
  errors: Partial<ErrorPayload>[],
  status: DonePayload['status'],
  terminalFailure?: OutsideFailure,
) {
  expect(events.map((event) => event.type)).toEqual([
    'init',
    ...errors.map(() => 'error'),
    'done',
  ]);
  const actualErrors = events.filter((event) => event.type === 'error');
  for (const [index, expected] of errors.entries()) {
    const payload = actualErrors[index]!.payload;
    const { outsideFailure, ...diagnostic } = expected;
    expect(payload).toMatchObject(diagnostic);
    expectClassification(payload, outsideFailure);
  }
  const terminal = events.find((event) => event.type === 'done')!;
  expect(terminal.payload.status).toBe(status);
  expectClassification(terminal.payload, terminalFailure);
}

function expectFailure(events: AgentEvent[], error: Partial<ErrorPayload>) {
  expectRun(events, [error], 'error', error.outsideFailure);
}

const nativeCases = [
  {
    label: 'ProviderAuthError',
    error: {
      name: 'ProviderAuthError',
      data: { providerID: 'fixture', message: 'Credentials rejected' },
    },
    failure: AUTHENTICATION,
  },
  {
    label: 'provider 401',
    error: apiError({ statusCode: 401 }),
    failure: AUTHENTICATION,
  },
  {
    label: 'provider 429',
    error: apiError({ statusCode: 429 }),
    failure: RATE_LIMIT,
  },
  ...[500, 502, 503, 504, 529].map((statusCode) => ({
    label: `provider ${statusCode}`,
    error: apiError({ statusCode }),
    failure: UNAVAILABLE,
  })),
  ...(
    [
      ['insufficient_quota', RATE_LIMIT],
      ['server_is_overloaded', UNAVAILABLE],
      ['server_error', UNAVAILABLE],
    ] as const
  ).map(([code, failure]) => ({
    label: `provider body ${code}`,
    error: apiError({
      statusCode: 400,
      responseBody: providerCode(code),
    }),
    failure,
  })),
  ...['ECONNRESET', 'ProviderHeaderTimeoutError'].map((code) => ({
    label: `provider transport ${code}`,
    error: apiError({ metadata: { code } }),
    failure: UNAVAILABLE,
  })),
];

const RETRY_DATE = Date.UTC(2030, 0, 1, 0, 10);
const HTTP_DATE = new Date(RETRY_DATE).toUTCString();
const headerCases: [string, Record<string, string> | undefined, number?][] = [
  [
    'mixed-case millisecond header before a valid date',
    { 'ReTrY-AfTeR-Ms': '2500', 'rEtRy-AfTeR': HTTP_DATE },
    OBSERVED_AT + 2500,
  ],
  ['HTTP date only', { 'Retry-After': HTTP_DATE }, RETRY_DATE],
  [
    'RFC 850 date',
    { 'Retry-After': 'Tuesday, 01-Jan-30 00:10:00 GMT' },
    RETRY_DATE,
  ],
  ['asctime date', { 'Retry-After': 'Tue Jan  1 00:10:00 2030' }, RETRY_DATE],
  ['seconds only', { 'Retry-After': '17' }, OBSERVED_AT + 17_000],
  [
    'fractional millisecond header falls back to seconds',
    { 'retry-after-ms': '0.5', 'retry-after': '2' },
    OBSERVED_AT + 2000,
  ],
  [
    'unsafe sum falls back to a date',
    {
      'retry-after-ms': String(Number.MAX_SAFE_INTEGER),
      'retry-after': HTTP_DATE,
    },
    RETRY_DATE,
  ],
  [
    'zero milliseconds takes priority',
    { 'retry-after-ms': '0', 'retry-after': '10' },
    OBSERVED_AT,
  ],
  ['zero seconds', { 'retry-after': '0' }, OBSERVED_AT],
  [
    'negative and malformed headers',
    { 'retry-after-ms': '-1', 'retry-after': 'soon' },
  ],
  ['ISO date lookalike', { 'retry-after': '2031-01-01' }],
  ['negative seconds', { 'retry-after': '-1' }],
  ['fractional seconds', { 'retry-after': '1.2' }],
  ['unsafe seconds', { 'retry-after': String(Number.MAX_SAFE_INTEGER) }],
  ['absent retry guidance', undefined],
];

const negativeCases = [
  ...[402, 403, 418, 501, '429'].map((statusCode) => ({
    label: `unmatched provider status ${JSON.stringify(statusCode)}`,
    error: apiError({ statusCode }),
  })),
  {
    label: 'unrecognized body code',
    error: apiError({ responseBody: providerCode('rate_limit_exceeded') }),
  },
  {
    label: 'misnested body code',
    error: apiError({ responseBody: '{"code":"insufficient_quota"}' }),
  },
  {
    label: 'malformed response body',
    error: apiError({ responseBody: '{"error":{"code":"insufficient_quota"}' }),
  },
  {
    label: 'retry guidance without a limit',
    error: apiError({ responseHeaders: { 'retry-after': '5' } }),
  },
  {
    label: 'authentication conflicts with a quota code',
    error: apiError({
      statusCode: 401,
      responseBody: providerCode('insufficient_quota'),
    }),
  },
  {
    label: 'rate limit conflicts with a service code',
    error: apiError({
      statusCode: 429,
      responseBody: providerCode('server_error'),
    }),
  },
  {
    label: 'unavailability conflicts with a quota code',
    error: apiError({
      statusCode: 503,
      responseBody: providerCode('insufficient_quota'),
    }),
  },
  { label: 'retryability alone', error: apiError({ isRetryable: true }) },
  {
    label: 'misleading provider prose',
    error: apiError({
      message: '401 authentication, 429 quota, 503 service unavailable',
    }),
  },
  {
    label: 'untyped timeout',
    error: {
      name: 'TimeoutError',
      data: { message: 'Provider header timeout' },
    },
  },
  {
    label: 'unmatched provider transport code',
    error: apiError({ metadata: { code: 'ETIMEDOUT' } }),
  },
  {
    label: 'non-API native error with provider-shaped data',
    error: { ...apiError({ statusCode: 429 }), name: 'UnknownError' },
  },
];

describe.each(['managed', 'external'] as const)(
  'OpenCode outside failures in %s mode (opencode-76)',
  (mode) => {
    it.each(nativeCases)(
      'classifies $label in properties and data',
      async ({ error, failure }) => {
        for (const envelope of ['properties', 'data'] as const) {
          const { events } = await runFixture(mode, {
            frames: [rootError(error, envelope), idle],
          });
          expectFailure(events, {
            message:
              envelope === 'properties'
                ? error.data.message
                : 'OpenCode SDK error',
            recoverable: false,
            outsideFailure: failure,
          });
        }
      },
    );

    it.each(headerCases)(
      'computes retryAtMs with %s',
      async (_label, headers, retryAtMs) => {
        const clock = vi.spyOn(Date, 'now').mockReturnValue(OBSERVED_AT - 3000);
        const error = apiError({ statusCode: 429, responseHeaders: headers });
        const { events } = await runFixture(
          mode,
          { frames: [rootError(error), idle] },
          {
            onEvent(event) {
              // Advance time before consuming the buffered error, then again
              // before the adapter reads idle and emits the terminal.
              if (event.type === 'init') clock.mockReturnValue(OBSERVED_AT);
              if (event.type === 'error')
                clock.mockReturnValue(OBSERVED_AT + 8000);
            },
          },
        );
        const failure =
          retryAtMs === undefined ? RATE_LIMIT : { ...RATE_LIMIT, retryAtMs };
        expectFailure(events, {
          message: error.data.message,
          outsideFailure: failure,
        });
      },
    );

    it.each(negativeCases)(
      'omits classification for $label',
      async ({ error }) => {
        const { events } = await runFixture(mode, {
          frames: [rootError(error), idle],
        });
        expectFailure(events, {
          message: error.data.message,
          recoverable: false,
        });
      },
    );

    it.each([
      { status: 401 },
      { status: 429 },
      { status: 503 },
      { status: 503, code: 'ECONNRESET' },
    ])(
      'omits classification for local HTTP failure %j with retry headers',
      async (sessionFailure) => {
        const { events, requests } = await runFixture(mode, {
          sessionFailure,
        });
        expect(requests).toContain('POST /session');
        expect(requests).not.toContain('GET /event');
        expectFailure(events, {
          code: 'OPENCODE_STREAM_ERROR',
          message:
            'OpenCode session.create failed: Local OpenCode route failed',
          recoverable: false,
        });
      },
    );

    it('only takes provider evidence from an explicitly scoped session.error', async () => {
      const error = apiError({ statusCode: 429 });
      const foreign = {
        type: 'session.error',
        properties: { sessionID: 'foreign', error },
      };
      const unscoped = {
        type: 'session.error',
        id: ROOT,
        properties: { error },
      };
      const generic = { type: 'error', properties: { sessionID: ROOT, error } };
      const { events } = await runFixture(mode, {
        frames: [foreign, generic, unscoped, idle],
      });
      const diagnostic = { message: error.data.message, recoverable: false };
      expectRun(events, [diagnostic, diagnostic], 'error');
      // Foreign errors have no terminal override; a generic root error keeps
      // its usual diagnostic without contributing an override either.
      const withoutUnscoped = await runFixture(mode, {
        frames: [foreign, generic, idle],
      });
      expectRun(withoutUnscoped.events, [diagnostic], 'success');
    });

    it.each([
      'alone',
      'matching',
      'different native data',
      'wrong parent prompt',
      'wrong assistant session',
      'non-assistant message',
    ] as const)(
      'handles a synchronous prompt result %s',
      async (correlation) => {
        const responseError = apiError({
          statusCode: 429,
          responseHeaders: { 'retry-after-ms': '1350' },
        });
        // A shared diagnostic message is insufficient to identify a response.
        const streamError =
          correlation === 'different native data' ? apiError() : responseError;
        const clock = vi.spyOn(Date, 'now').mockReturnValue(OBSERVED_AT - 3000);
        const { events, requests } = await runFixture(
          mode,
          {
            beforePromptReply: () => clock.mockReturnValue(OBSERVED_AT),
            syncReply: (promptMessageId) => ({
              info: {
                id: 'assistant-response',
                role:
                  correlation === 'non-assistant message'
                    ? 'user'
                    : 'assistant',
                sessionID:
                  correlation === 'wrong assistant session' ? 'foreign' : ROOT,
                parentID:
                  correlation === 'wrong parent prompt'
                    ? 'foreign-prompt'
                    : promptMessageId,
                error: responseError,
              },
              parts: [],
            }),
            frames:
              correlation === 'alone' ? [idle] : [rootError(streamError), idle],
          },
          {
            onEvent(event) {
              if (event.type === 'init')
                clock.mockReturnValue(OBSERVED_AT + 10_000);
              if (event.type === 'error')
                clock.mockReturnValue(OBSERVED_AT + 30_000);
            },
          },
        );
        expect(
          requests.filter(
            (route) =>
              route.endsWith('/message') || route.endsWith('/prompt_async'),
          ),
        ).toEqual([`POST /session/${ROOT}/message`]);
        if (correlation === 'alone') {
          expectRun(events, [], 'success');
        } else {
          const failure =
            correlation === 'different native data'
              ? undefined
              : {
                  ...RATE_LIMIT,
                  retryAtMs:
                    OBSERVED_AT + (correlation === 'matching' ? 1350 : 11_350),
                };
          expectFailure(events, {
            message: streamError.data.message,
            outsideFailure: failure,
          });
        }
      },
    );

    it('replaces the terminal classification when a later root cause is unclassified', async () => {
      const first = apiError({ statusCode: 401 });
      const last = {
        name: 'UnknownError',
        data: { message: 'Later provider failure' },
      };
      const { events } = await runFixture(mode, {
        frames: [rootError(first), rootError(last), idle],
      });
      expectRun(
        events,
        [
          { message: first.data.message, outsideFailure: AUTHENTICATION },
          { message: last.data.message },
        ],
        'error',
      );
    });

    it('keeps an observed error classification when the caller interrupts before idle', async () => {
      const controller = new AbortController();
      const error = apiError({ statusCode: 401 });
      const { events } = await runFixture(
        mode,
        { frames: [rootError(error), idle] },
        {
          signal: controller.signal,
          onEvent(event) {
            if (event.type === 'error') controller.abort();
          },
        },
      );
      expectRun(
        events,
        [{ message: error.data.message, outsideFailure: AUTHENTICATION }],
        'interrupted',
      );
    });

    it('recovers idle with the prior root cause only on the terminal', async () => {
      const error = apiError({ statusCode: 503 });
      const { events, requests } = await runFixture(
        mode,
        { frames: [rootError(error)] },
        { inactivityMs: INACTIVITY_MS },
      );
      expect(
        requests.filter(
          (route) =>
            route === 'GET /session/status' || route.endsWith('/abort'),
        ),
      ).toEqual(['GET /session/status']);
      expectRun(
        events,
        [
          { message: error.data.message, outsideFailure: UNAVAILABLE },
          { code: 'OPENCODE_INACTIVITY_IDLE_RECOVERED', recoverable: true },
        ],
        'error',
        UNAVAILABLE,
      );
    });

    it('classifies a lost status connection only for an external server', async () => {
      const { events } = await runFixture(
        mode,
        { frames: [], status: 'closed' },
        { inactivityMs: INACTIVITY_MS },
      );
      expectFailure(events, {
        code: 'OPENCODE_INACTIVITY_STATUS_QUERY_FAILED',
        ...(mode === 'external' ? { outsideFailure: UNAVAILABLE } : {}),
      });
    });

    it('ignores retry notices and aborts a session still in retry at its deadline', async () => {
      const retry = {
        type: 'retry',
        attempt: 2,
        message: '429 quota, retry after tomorrow',
        next: Date.now() + 24 * 60 * 60 * 1000,
      };
      const frame = {
        type: 'session.status',
        properties: { sessionID: ROOT, status: retry },
      };
      const recovered = await runFixture(mode, { frames: [frame, idle] });
      expectRun(recovered.events, [], 'success');

      const { events, requests } = await runFixture(
        mode,
        {
          frames: [frame],
          status: { [ROOT]: retry },
          hangAbort: true,
        },
        {
          inactivityMs: INACTIVITY_MS,
          onEvent(event, fixture) {
            // The abort response stays pending until the adapter declares timeout.
            if (event.type === 'error') fixture.finishAbort();
          },
        },
      );
      expect(
        requests.filter(
          (route) =>
            route === 'GET /session/status' || route.endsWith('/abort'),
        ),
      ).toEqual(['GET /session/status', `POST /session/${ROOT}/abort`]);
      expectFailure(events, {
        code: 'OPENCODE_INACTIVITY_TIMEOUT',
        message: expect.stringContaining('lastRelevantEvent=session.status;'),
        recoverable: false,
      });
      const diagnostic = events.find((event) => event.type === 'error')!;
      expect(diagnostic.payload.message).toContain(
        `queriedSessionState=${JSON.stringify(retry)}`,
      );
      expect(diagnostic.payload.message).toContain(
        `sessionAbort=timed out after ${INACTIVITY_MS}ms`,
      );
    });
  },
);

const fetchFailure = {
  code: 'OPENCODE_STREAM_ERROR',
  message: expect.stringContaining('fetch failed'),
  recoverable: false,
};

describe('OpenCode outside failures on SDK connection loss (opencode-76)', () => {
  it.each(['refused', 'closed'] as const)(
    'classifies an external %s connection',
    async (sessionFailure) => {
      const { events, requests } = await runFixture('external', {
        sessionFailure,
      });
      const sessionRequests = requests.filter(
        (route) => route === 'POST /session',
      );
      expect(sessionRequests).toEqual(
        sessionFailure === 'refused' ? [] : ['POST /session'],
      );
      expectFailure(events, { ...fetchFailure, outsideFailure: UNAVAILABLE });
    },
  );

  it.each(['refused', 'closed'] as const)(
    'omits classification when a managed %s connection is observed before exit',
    async (sessionFailure) => {
      const { events } = await runFixture(
        'managed',
        { sessionFailure },
        {
          onEvent(event, fixture) {
            if (event.type === 'error') fixture.child.exit(17);
          },
        },
      );
      expectFailure(events, fetchFailure);
    },
  );

  it('omits classification when the managed child exit is observed before the socket closes', async () => {
    const { events, requests } = await runFixture(
      'managed',
      { frames: [] },
      {
        onEvent(event, fixture) {
          if (event.type === 'init') fixture.child.exit(17);
          if (event.type === 'error') fixture.closeSse();
        },
      },
    );
    expect(requests).toContain('GET /event');
    expectFailure(events, {
      code: 'OPENCODE_SERVER_EXIT',
      message: 'OpenCode server exited unexpectedly (code=17, signal=null)',
      recoverable: false,
    });
  });
});
