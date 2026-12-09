// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  CodexAdapter,
  mapAgentOptionsToCodexOptions,
} from '../adapters/codex.js';
import { OpenCodeAdapter } from '../adapters/opencode.js';
import { expect, it } from 'vitest';
import { EFFORT_SUPPORT, isUltracodeSupported } from '../index.js';
import { assertUltracodeOption } from '../ultracode.js';

it('advertises native transport and rejects unsupported activation', () => {
  expect(Object.keys(EFFORT_SUPPORT).filter(isUltracodeSupported)).toEqual([
    'claude-code',
  ]);
  for (const agent of ['claude', 'claude-code']) {
    expect(isUltracodeSupported(agent)).toBe(true);
    expect(() => assertUltracodeOption(agent, true)).not.toThrow();
  }
  for (const agent of ['codex', 'opencode', 'custom']) {
    expect(isUltracodeSupported(agent)).toBe(false);
    expect(() => assertUltracodeOption(agent, true)).toThrow(
      'is not supported',
    );
    expect(() => assertUltracodeOption(agent, false)).not.toThrow();
    expect(() => assertUltracodeOption(agent, 'true')).toThrow(
      'must be a boolean',
    );
  }
});

it.each([new CodexAdapter(), new OpenCodeAdapter()])(
  'refuses Ultracode activation at the $agent adapter boundary',
  async (adapter) => {
    const run = adapter.run('check', { ultracode: true });
    await expect(run.next()).rejects.toThrow(
      `ultracode is not supported for adapter "${adapter.agent}"`,
    );
  },
);

it('leaves Codex native options unchanged for explicit false', () => {
  const off = { ultracode: false };
  expect(mapAgentOptionsToCodexOptions(off)).toEqual({
    ...mapAgentOptionsToCodexOptions(undefined),
    cleanupAbort: expect.any(Function),
  });
});
