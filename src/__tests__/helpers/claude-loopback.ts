// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { ServerResponse } from 'node:http';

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
