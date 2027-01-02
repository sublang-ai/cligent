// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A deterministic Messages API reply consumed by the real native Claude CLI. */
export function replyClaudeMessage(
  response: ServerResponse,
  model: string,
  content: Record<string, unknown>,
  stream = true,
): void {
  const isTool = content.type === 'tool_use';
  const message = {
    id: 'msg_fixture',
    type: 'message',
    role: 'assistant',
    model,
    content: [content],
    stop_reason: isTool ? 'tool_use' : 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 5, output_tokens: 1 },
  };
  if (!stream) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(message));
    return;
  }
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  const send = (type: string, data: Record<string, unknown>) =>
    response.write(
      `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
    );
  send('message_start', {
    message: {
      ...message,
      content: [],
      stop_reason: null,
      usage: { input_tokens: 5, output_tokens: 0 },
    },
  });
  send('content_block_start', {
    index: 0,
    content_block: isTool
      ? { ...content, input: {} }
      : { type: 'text', text: '' },
  });
  send('content_block_delta', {
    index: 0,
    delta: isTool
      ? {
          type: 'input_json_delta',
          partial_json: JSON.stringify(content.input),
        }
      : { type: 'text_delta', text: content.text },
  });
  send('content_block_stop', { index: 0 });
  send('message_delta', {
    delta: { stop_reason: message.stop_reason, stop_sequence: null },
    usage: { output_tokens: 1 },
  });
  send('message_stop', {});
  response.end();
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

type Messages = Array<{ content: string | Array<Record<string, unknown>> }>;

/** The model and effort one request names. */
export interface ClaudeLoopbackRequest {
  readonly model: string;
  readonly effort: string | undefined;
}

/** Run the installed SDK and CLI in a fresh project with only the model scripted. */
export async function withClaudeLoopback<T>(
  model: string,
  reply: (
    messages: Messages,
    tools: Array<{ name: string }>,
    request: ClaudeLoopbackRequest,
  ) => Promise<Record<string, unknown>>,
  run: (cwd: string, signal: AbortSignal) => Promise<T>,
): Promise<T> {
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
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const content = await reply(body.messages, body.tools ?? [], {
      model: body.model,
      effort: body.output_config?.effort,
    });
    if (!response.destroyed)
      replyClaudeMessage(response, model, content, body.stream);
  });
  server.on('connect', (_request, socket) => {
    socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');
  });
  const root = await mkdtemp(join(tmpdir(), 'cligent-claude-loopback-'));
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

    return await run(cwd, abort.signal);
  } finally {
    clearTimeout(timer);
    abort.abort();
    process.env = originalEnv;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true, maxRetries: 10 });
  }
}
