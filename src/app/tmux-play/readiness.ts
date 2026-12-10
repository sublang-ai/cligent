// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { getAgentRuntimeReadiness } from '../../runtime-readiness.js';
import { describeRuntimeReadiness } from '../../runtime-version.js';
import { KNOWN_PLAYER_ADAPTERS, type PlayerAdapterName } from './players.js';

async function probeAdapters(adapters: Iterable<PlayerAdapterName>) {
  return Promise.all(
    Array.from(adapters, async (adapter) => {
      const verdicts = await getAgentRuntimeReadiness(adapter);
      const faults = verdicts
        .filter(({ state }) => state === 'missing' || state === 'unsupported')
        .map(describeRuntimeReadiness);
      return { adapter, faults };
    }),
  );
}

/** Choose the first-run roster before creating a config or announcing it. */
export async function readyAdapters(): Promise<PlayerAdapterName[]> {
  const results = await probeAdapters(KNOWN_PLAYER_ADAPTERS);
  const ready = results
    .filter(({ faults }) => faults.length === 0)
    .map(({ adapter }) => adapter);
  if (ready.length) return ready;
  throw new Error(
    [
      'tmux-play found no usable agent runtime.',
      ...results.map(({ adapter, faults }) => [adapter, ...faults].join('\n')),
    ].join('\n\n'),
  );
}

interface ConfiguredAdapterRoles {
  readonly path?: string;
  readonly config: {
    readonly captain: { readonly adapter: PlayerAdapterName };
    readonly players: readonly {
      readonly id: string;
      readonly adapter: PlayerAdapterName;
    }[];
  };
}

export async function assertConfiguredAdaptersReady(
  loaded: ConfiguredAdapterRoles,
): Promise<void> {
  const roles = new Map<PlayerAdapterName, string[]>([
    [loaded.config.captain.adapter, ['captain']],
  ]);
  for (const player of loaded.config.players) {
    const role = `player "${player.id}"`;
    const assigned = roles.get(player.adapter);
    if (assigned) assigned.push(role);
    else roles.set(player.adapter, [role]);
  }

  const results = await probeAdapters(roles.keys());
  const missing = results.filter(({ faults }) => faults.length > 0);
  if (missing.length === 0) return;
  const sections = ['tmux-play cannot run this config.'];
  for (const { adapter, faults } of missing) {
    sections.push(
      [`${adapter} (${roles.get(adapter)!.join(', ')})`, ...faults].join('\n'),
    );
  }
  if (loaded.path) {
    sections.push(`Edit ${loaded.path} to use adapters you already have.`);
  }
  throw new Error(sections.join('\n\n'));
}
