// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { loadClaudeAgentSdk } from '../../adapters/claude-code.js';

export type ClaudeRequest = Parameters<
  Awaited<ReturnType<typeof loadClaudeAgentSdk>>['query']
>[0];

// Read one message without waiting for the end of the open input.
export async function readClaudeRequest({
  prompt,
  options,
}: ClaudeRequest): Promise<{
  prompt: string;
  options: ClaudeRequest['options'];
}> {
  const first = await prompt[Symbol.asyncIterator]().next();
  const block = !first.done && first.value.message.content[0];
  if (!block || block.type !== 'text') throw new Error('Expected prompt text');
  return { prompt: block.text, options };
}

// Forward closure to the SDK Query itself, even during a stalled read.
// A generator's return() would queue behind its pending next().
export function tapClaudeQuery<T>(
  query: AsyncIterable<T> & Pick<AsyncIterator<T>, 'return'>,
  observe: (frame: T) => void,
): AsyncIterableIterator<T> {
  const iterator = query[Symbol.asyncIterator]();
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      const result = await iterator.next();
      if (!result.done) observe(result.value);
      return result;
    },
    return: query.return!.bind(query),
  };
}
