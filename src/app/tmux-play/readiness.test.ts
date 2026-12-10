// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { getAgentRuntimeReadiness } from '../../runtime-readiness.js';
import { AGENT_RUNTIME_TARGETS } from '../../runtime-targets.js';
import { admitted, runtimeRefusal } from '../../runtime-verdict.js';
import { assertConfiguredAdaptersReady, readyAdapters } from './readiness.js';

vi.mock('../../runtime-readiness.js', () => ({
  getAgentRuntimeReadiness: vi.fn(),
}));

const runtimeReadinessMock = vi.mocked(getAgentRuntimeReadiness);
const claude = AGENT_RUNTIME_TARGETS.claude[0]!;
const installed = { installed: claude.tested };

describe('configured runtime readiness', () => {
  it.each([
    {
      reason: 'Node mismatch',
      refusal: runtimeRefusal(
        claude,
        { kind: 'node-version', required: '>=1000' },
        installed,
      ),
      details: [
        `Running Node ${process.versions.node}.`,
        'requires Node >=1000.',
        'Use a compatible Node runtime and restart.',
      ],
    },
    {
      reason: 'replacement requiring restart',
      refusal: runtimeRefusal(claude, { kind: 'restart' }, installed),
      details: [
        `${claude.package} ${claude.tested} changed on disk.`,
        'Restart the process to load the replacement.',
      ],
    },
    {
      reason: 'unsupported native host',
      refusal: runtimeRefusal(
        claude,
        {
          kind: 'native',
          probe: { state: 'unsupported', platform: 'aix', arch: 'ppc64' },
        },
        installed,
      ),
      details: ['publishes no native binary for aix-ppc64.'],
    },
  ])(
    'relays the shared $reason refusal without a new repair command',
    async ({ refusal, details }) => {
      runtimeReadinessMock.mockReset();
      runtimeReadinessMock.mockResolvedValue([refusal.readiness]);
      const path = join('example workspace', 'tmux-play.config.yaml');

      const gate = assertConfiguredAdaptersReady({
        path,
        config: { captain: { adapter: 'claude' }, players: [] },
      });

      await expect(gate).rejects.toThrow('claude (captain)');
      await expect(gate).rejects.toThrow(refusal.message);
      await expect(gate).rejects.toThrow(path);
      for (const detail of details) {
        await expect(gate).rejects.toThrow(detail);
      }
      await expect(gate).rejects.not.toThrow(
        /\b(?:npm|pnpm) (?:install|ci|add)\b|repair-included-runtimes/,
      );
      expect(runtimeReadinessMock).toHaveBeenCalledTimes(1);
    },
  );
});

describe('ready adapters', () => {
  it('keeps admitted versions in canonical order and excludes an adapter with an unmet CLI', async () => {
    runtimeReadinessMock.mockReset();
    runtimeReadinessMock.mockImplementation(async (adapter) => {
      const [sdk, cli] = AGENT_RUNTIME_TARGETS[adapter];
      if (adapter === 'opencode') {
        return [
          admitted(sdk!, null, { installed: sdk!.tested }).readiness,
          runtimeRefusal(cli!, { kind: 'absent' }, {}).readiness,
        ];
      }
      return [
        admitted(
          sdk!,
          null,
          adapter === 'codex' ? { installed: '999.0.0' } : {},
        ).readiness,
      ];
    });

    await expect(readyAdapters()).resolves.toEqual(['claude', 'codex']);
    expect(
      runtimeReadinessMock.mock.calls.map(([adapter]) => adapter).sort(),
    ).toEqual(['claude', 'codex', 'opencode']);
  });
});
