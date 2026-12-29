// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { expect, it } from 'vitest';

import { tapClaudeQuery } from './fixtures/claude-query.js';
import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import { Cligent } from '../cligent.js';
import type { AgentEvent } from '../types.js';
import { replyClaudeMessage } from './helpers/claude-loopback.js';

const WORD = 'quartz';
const MODEL = 'claude-sonnet-5-5';
const TOOL_ID = 'toolu_foreground';
const PARENT = 'Delegate once, then relay the child report.';

// claude-code-100: the real SDK and CLI decide how to launch the child.
// Only the model is scripted. The parent can get the word only from the
// matching tool result, and the child replies after a deliberate delay.
function modelServer(agentInput: Record<string, unknown>) {
  const server = createServer(async (request, response) => {
    const url = request.url ?? '';
    if (!url.startsWith('/v1/messages')) {
      response.writeHead(404).end();
      return;
    }
    if (url.includes('count_tokens')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ input_tokens: 5 }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const { messages, stream } = JSON.parse(
      Buffer.concat(chunks).toString(),
    ) as {
      messages: Array<{ content: string | Array<Record<string, unknown>> }>;
      stream: boolean;
    };
    if (!JSON.stringify(messages).includes(PARENT)) {
      await delay(750);
      replyClaudeMessage(response, MODEL, { type: 'text', text: WORD }, stream);
      return;
    }
    const result = messages
      .flatMap(({ content }) => (Array.isArray(content) ? content : []))
      .find((b) => b.type === 'tool_result' && b.tool_use_id === TOOL_ID);
    replyClaudeMessage(
      response,
      MODEL,
      result
        ? { type: 'text', text: JSON.stringify(result.content) }
        : { type: 'tool_use', id: TOOL_ID, name: 'Agent', input: agentInput },
      stream,
    );
  });
  server.on('connect', (_request, socket) => {
    socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');
  });
  return server;
}

function isolatedEnv(home: string, endpoint: string) {
  const platform = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT)$/i.test(key),
    ),
  );
  return {
    ...platform,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: home,
    TEMP: home,
    TMP: home,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    ANTHROPIC_API_KEY: 'local-fixture-not-a-real-key',
    ANTHROPIC_BASE_URL: endpoint,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    // No remote identity or Git worktree. Reject non-loopback traffic too.
    HTTP_PROXY: endpoint,
    HTTPS_PROXY: endpoint,
    ALL_PROXY: endpoint,
    NO_PROXY: '127.0.0.1,localhost',
  };
}

it.each([
  { name: 'omitted background flag', input: {} },
  { name: 'explicit background request', input: { run_in_background: true } },
  { name: 'explicit foreground request', input: { run_in_background: false } },
  { name: 'unavailable remote isolation', input: { isolation: 'remote' } },
])('finishes the child in the calling turn ($name)', async ({ input }) => {
  const agentInput = {
    description: 'Return the fixture word',
    subagent_type: 'general-purpose',
    prompt: 'Return the one-word fixture answer.',
    ...input,
  };
  const server = modelServer(agentInput);
  const root = await mkdtemp(join(tmpdir(), 'cligent-foreground-'));
  const originalEnv = process.env;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 60_000);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('No loopback address');
    const cwd = join(root, 'project');
    const home = join(root, 'home');
    await mkdir(cwd);
    await mkdir(join(home, '.claude'), { recursive: true });
    process.env = isolatedEnv(home, `http://127.0.0.1:${address.port}`);

    const frames: SDKMessage[] = [];
    const events: AgentEvent[] = [];
    const adapter = new ClaudeCodeAdapter({
      loadSdk: async () => ({
        query(parameters) {
          return tapClaudeQuery(query(parameters), (frame) => frames.push(frame));
        },
      }),
    });
    for await (const event of new Cligent(adapter, { cwd }).run(PARENT, {
      model: MODEL,
      maxTurns: 4,
      abortSignal: abort.signal,
    }))
      events.push(event);

    const firstResult = frames.findIndex((frame) => frame.type === 'result');
    expect(firstResult).toBeGreaterThan(-1);
    const turn = frames.slice(0, firstResult);
    const calls = turn
      .filter((frame) => frame.type === 'assistant')
      .flatMap((frame) => frame.message.content)
      .filter((block) => block.type === 'tool_use' && block.name === 'Agent');
    expect(calls).toEqual([
      expect.objectContaining({ id: TOOL_ID, input: agentInput }),
    ]);
    const start = turn.findIndex(
      (frame) =>
        frame.type === 'system' &&
        frame.subtype === 'task_started' &&
        frame.tool_use_id === TOOL_ID,
    );
    expect(turn[start]).toMatchObject({
      task_type: 'local_agent',
      is_backgrounded: false,
    });
    const report = turn
      .slice(start + 1)
      .find(
        (frame) =>
          frame.type === 'user' &&
          Array.isArray(frame.message.content) &&
          frame.message.content.some(
            (block) =>
              block.type === 'tool_result' && block.tool_use_id === TOOL_ID,
          ),
      );
    expect(report).toMatchObject({
      tool_use_result: {
        status: 'completed',
        content: [{ type: 'text', text: WORD }],
      },
    });
    const done = events.filter((event) => event.type === 'done');
    expect(done).toHaveLength(1);
    expect(done[0].payload).toMatchObject({
      status: 'success',
      result: expect.stringContaining(WORD),
    });
  } finally {
    clearTimeout(timer);
    abort.abort();
    process.env = originalEnv;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true, maxRetries: 10 });
  }
});
