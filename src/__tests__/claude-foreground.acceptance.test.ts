// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { setTimeout as delay } from 'node:timers/promises';
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { expect, it } from 'vitest';

import { tapClaudeQuery } from './fixtures/claude-query.js';
import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import { Cligent } from '../cligent.js';
import type { AgentEvent } from '../types.js';
import { withClaudeLoopback } from './helpers/claude-loopback.js';

const WORD = 'quartz';
const MODEL = 'claude-sonnet-5-5';
const TOOL_ID = 'toolu_foreground';
const PARENT = 'Delegate once, then relay the child report.';

// claude-code-100: the real SDK and CLI decide how to launch the child.
// Only the model is scripted. The parent can get the word only from the
// matching tool result, and the child replies after a deliberate delay.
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
  const { frames, events } = await withClaudeLoopback(
    MODEL,
    async (messages) => {
      if (!JSON.stringify(messages).includes(PARENT)) {
        await delay(750);
        return { type: 'text', text: WORD };
      }
      const result = messages
        .flatMap(({ content }) => (Array.isArray(content) ? content : []))
        .find((b) => b.type === 'tool_result' && b.tool_use_id === TOOL_ID);
      return result
        ? { type: 'text', text: JSON.stringify(result.content) }
        : { type: 'tool_use', id: TOOL_ID, name: 'Agent', input: agentInput };
    },
    async (cwd, signal) => {
      const frames: SDKMessage[] = [];
      const events: AgentEvent[] = [];
      const adapter = new ClaudeCodeAdapter({
        loadSdk: async () => ({
          query(parameters) {
            return tapClaudeQuery(query(parameters), (frame) =>
              frames.push(frame),
            );
          },
        }),
      });
      for await (const event of new Cligent(adapter, { cwd }).run(PARENT, {
        model: MODEL,
        maxTurns: 4,
        abortSignal: signal,
      }))
        events.push(event);

      return { frames, events };
    },
  );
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
});
