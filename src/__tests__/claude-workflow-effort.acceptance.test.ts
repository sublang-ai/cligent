// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2027 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { expect, it } from 'vitest';

import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import { Cligent } from '../cligent.js';
import type { AgentEvent } from '../types.js';
import { tapClaudeQuery } from './fixtures/claude-query.js';
import {
  withClaudeLoopback,
  type ClaudeLoopbackRequest,
} from './helpers/claude-loopback.js';

const MODEL = 'claude-fable-5-2';
const SUBAGENT_MODEL = 'claude-opus-5-6';
const PARENT = 'Start the workflow, then relay its report.';
const CHILD = 'Return the one-word workflow effort response.';

// Only the model is scripted, so each recorded request shows the model and
// effort the real CLI chose. The Workflow script names no agent type, model or
// effort, and the user's own settings name a conflicting default.
it('claude-code-108: runs an unnamed Workflow agent at the pinned effort', async () => {
  const word = randomUUID().replaceAll('-', '');
  const parentRequests: ClaudeLoopbackRequest[] = [];
  const childRequests: ClaudeLoopbackRequest[] = [];
  const frames: SDKMessage[] = [];
  const events: AgentEvent[] = [];
  const plan = [
    {
      type: 'tool_use',
      id: 'toolu_workflow',
      name: 'Workflow',
      input: {
        script: `export const meta = {name: "relay", description: "Return a word"}\nreturn await agent("${CHILD}")`,
      },
    },
  ];

  await withClaudeLoopback(
    MODEL,
    async (messages, tools, request) => {
      const history = JSON.stringify(messages);
      if (!history.includes(PARENT) && history.includes(CHILD)) {
        childRequests.push(request);
        return { type: 'text', text: word };
      }
      if (
        !history.includes(PARENT) ||
        !tools.some((tool) => tool.name === 'Workflow')
      )
        return { type: 'text', text: 'OK' };
      parentRequests.push(request);
      // Only the report in the parent's actual context can supply the answer.
      return (
        plan.shift() ?? {
          type: 'text',
          text: history.includes(word) ? word : 'The workflow is running.',
        }
      );
    },
    async (cwd, signal) => {
      writeFileSync(
        join(process.env.CLAUDE_CONFIG_DIR!, 'settings.json'),
        JSON.stringify({ env: { CLAUDE_CODE_SUBAGENT_EFFORT: 'low' } }),
      );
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
        effort: 'medium',
        ultracode: true,
        allowedTools: ['Read', 'Workflow'],
        subagentModel: SUBAGENT_MODEL,
        subagentEffort: 'high',
        permissions: { mode: 'bypass' },
        maxTurns: 8,
        abortSignal: signal,
      }))
        events.push(event);
    },
  );

  expect(events.filter((event) => event.type === 'done')).toMatchObject([
    { payload: { status: 'success', result: word } },
  ]);
  const init = frames.find(
    (frame) => frame.type === 'system' && frame.subtype === 'init',
  );
  expect(init?.tools).toContain('Workflow');
  expect(init?.tools).not.toContain('Agent');
  expect(init?.tools).not.toContain('Task');
  expect(
    frames.filter(
      (frame) =>
        frame.type === 'system' &&
        frame.subtype === 'task_started' &&
        frame.task_type === 'local_workflow',
    ),
  ).toHaveLength(1);

  expect(childRequests).toEqual([{ model: SUBAGENT_MODEL, effort: 'high' }]);
  expect(parentRequests.length).toBeGreaterThan(1);
  for (const request of parentRequests)
    expect(request).toEqual({ model: MODEL, effort: 'medium' });
});
