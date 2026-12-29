// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { expect, it } from 'vitest';

import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import { Cligent } from '../cligent.js';
import type { AgentEvent } from '../types.js';
import { tapClaudeQuery } from './fixtures/claude-query.js';
import { withClaudeLoopback } from './helpers/claude-loopback.js';

const MODEL = 'claude-sonnet-5-5';
const PARENT = 'Start a background shell, then relay the workflow report.';
const CHILD = 'Return the one-word workflow fixture response.';
const CEILING_MS = 500;
const ANNOUNCEMENT = 'The workflow is running.';

it.each(['later turn', 'active turn'])(
  'claude-code-106: returns the Workflow answer (%s)',
  async (delivery) => {
    const word = randomUUID().replaceAll('-', '');
    const plan = [
      {
        type: 'tool_use',
        id: 'toolu_shell',
        name: 'Bash',
        input: {
          command: 'while test -f shell.pending; do sleep 0.1; done',
          run_in_background: true,
          description: 'Unrelated work',
        },
      },
      {
        type: 'tool_use',
        id: 'toolu_workflow',
        name: 'Workflow',
        input: {
          script: `export const meta = {name: "relay", description: "Return a word"}\nreturn await agent("${CHILD}")`,
        },
      },
      delivery === 'later turn'
        ? { type: 'text', text: ANNOUNCEMENT }
        : {
            type: 'tool_use',
            id: 'toolu_step',
            name: 'Bash',
            input: {
              command: 'while test -f workflow.pending; do sleep 0.1; done',
              description: 'Keep this turn active',
            },
          },
    ];

    const frames: SDKMessage[] = [];
    const events: AgentEvent[] = [];
    const eventCounts: number[] = [];
    let inputClosed = false;
    let ceiling: string | undefined;
    const resultsWhileOpen: boolean[] = [];
    let pastCeiling = false;
    let step = -1;
    // Delay the child from the parent's announcement or next tool call.
    // The CLI can start the child request before that parent step.
    let releaseChild!: () => void;
    const parentReady = new Promise<void>((resolve) => {
      releaseChild = resolve;
    });

    await withClaudeLoopback(
      MODEL,
      async (messages, tools) => {
        const history = JSON.stringify(messages);
        if (!history.includes(PARENT) && history.includes(CHILD)) {
          await parentReady;
          await delay(CEILING_MS * 2);
          pastCeiling = true;
          return { type: 'text', text: word };
        }
        if (!history.includes(PARENT) || !tools.some((t) => t.name === 'Read'))
          return { type: 'text', text: 'OK' };
        // Only the report in the parent's actual context can supply the answer.
        return (
          plan.shift() ?? {
            type: 'text',
            text: history.includes(word) ? word : 'No report',
          }
        );
      },
      async (cwd, signal) => {
        process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = String(CEILING_MS);
        // The unrelated shell stays busy until the fixture removes its
        // workspace. The foreground tool can finish as soon as the report
        // is ready. Neither depends on the speed of the CLI or the host.
        writeFileSync(join(cwd, 'shell.pending'), '');
        const pending = join(cwd, 'workflow.pending');
        if (delivery === 'active turn') writeFileSync(pending, '');
        const adapter = new ClaudeCodeAdapter({
          loadSdk: async () => ({
            query({ prompt, options }) {
              ceiling = options?.env?.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
              const stream = query({
                options,
                prompt: (async function* () {
                  yield* prompt;
                  inputClosed = true;
                })(),
              });
              return tapClaudeQuery(stream, (frame) => {
                frames.push(frame);
                eventCounts.push(events.length);
                if (
                  frame.type === 'system' &&
                  frame.subtype === 'task_notification' &&
                  frame.tool_use_id === 'toolu_workflow' &&
                  frame.status === 'completed'
                )
                  rmSync(pending, { force: true });
                if (frame.type === 'result') {
                  if (!inputClosed) resultsWhileOpen.push(pastCeiling);
                  releaseChild();
                }
                if (
                  frame.type === 'assistant' &&
                  frame.message.content.some(
                    (block) =>
                      block.type === 'tool_use' && block.id === 'toolu_step',
                  )
                ) {
                  step = frames.length - 1;
                  releaseChild();
                }
              });
            },
          }),
        });
        for await (const event of new Cligent(adapter, { cwd }).run(PARENT, {
          model: MODEL,
          ultracode: true,
          permissions: { mode: 'bypass' },
          maxTurns: 8,
          abortSignal: signal,
        })) {
          events.push(event);
        }
      },
    );

    expect(ceiling).toBe(String(CEILING_MS));
    const starts = frames.filter(
      (f) => f.type === 'system' && f.subtype === 'task_started',
    );
    const shell = starts.find((f) => f.tool_use_id === 'toolu_shell');
    expect(shell).toMatchObject({
      task_type: 'local_bash',
      is_backgrounded: true,
    });
    const background = frames
      .filter(
        (f) => f.type === 'system' && f.subtype === 'background_tasks_changed',
      )
      .at(-1);
    expect(background?.tasks).toContainEqual(
      expect.objectContaining({ task_id: shell!.task_id }),
    );
    const start = starts.find((f) => f.tool_use_id === 'toolu_workflow');
    expect(start).toMatchObject({
      task_type: 'local_workflow',
      run_id: expect.stringMatching(/.+/),
    });
    const origin = { kind: 'task-notification', runId: start!.run_id };
    const results = frames.filter((f) => f.type === 'result');
    if (delivery === 'later turn') {
      expect(results).toMatchObject([
        { subtype: 'success', result: ANNOUNCEMENT },
        { subtype: 'success', origin, result: word },
      ]);
      expect(resultsWhileOpen).toEqual([false, true]);
    } else {
      const replay = frames.findIndex(
        (f) =>
          f.type === 'user' &&
          'isReplay' in f &&
          f.isReplay &&
          f.origin?.kind === 'task-notification' &&
          f.origin.runId === origin.runId,
      );
      const completion = frames.findIndex(
        (f) =>
          f.type === 'system' &&
          f.subtype === 'task_notification' &&
          f.run_id === origin.runId &&
          f.status === 'completed',
      );
      expect(step).toBeGreaterThan(-1);
      expect(completion).toBeGreaterThan(step);
      expect(replay).toBeGreaterThan(completion);
      expect(eventCounts[replay + 1]).toBe(eventCounts[replay]);
      expect(results).toMatchObject([{ subtype: 'success', result: word }]);
      expect(results[0].origin).toBeUndefined();
      expect(resultsWhileOpen).toEqual([true]);
    }
    expect(events.filter((e) => e.type === 'done')).toMatchObject([
      { payload: { status: 'success', result: word } },
    ]);
  },
);
