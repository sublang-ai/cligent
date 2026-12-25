// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// skills-13, skills-14, and engine-133: the native-skill switch as every real
// built-in adapter prepares it, directly and through every engine path, the
// frozen discovery data through the package entry point, and the engine
// paths that hand a value to a custom adapter unchanged. Preparation precedes any SDK load or process spawn, so
// each built-in adapter gets a loader or spawner that records a reach and
// fails: a reach proves the value was admitted, its absence that it was
// rejected first.

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import { CodexAdapter } from '../adapters/codex.js';
import { OpenCodeAdapter } from '../adapters/opencode.js';
import * as browser from '../browser.js';
import { Cligent } from '../cligent.js';
import { runAgent, runParallel } from '../engine.js';
import { createEvent } from '../events.js';
import {
  NATIVE_SKILL_SUPPORT,
  getNativeSkillSupport,
  type NativeSkillSupport,
} from '../index.js';
import { AdapterRegistry } from '../registry.js';
import type { AgentAdapter, AgentEvent, AgentOptions } from '../types.js';

const BUILT_IN_AGENTS = ['claude-code', 'codex', 'opencode'] as const;
type BuiltInAgent = (typeof BUILT_IN_AGENTS)[number];

type EngineRun = (
  adapter: AgentAdapter<string, boolean, string, string>,
  options: Pick<AgentOptions, 'cwd' | 'nativeSkills' | 'browser'>,
) => AsyncGenerator<AgentEvent, void, void>;

const enginePaths: Array<[name: string, run: EngineRun]> = [
  [
    'Cligent defaults',
    (adapter, options) => new Cligent(adapter, options).run('p'),
  ],
  [
    'Cligent per-call options',
    (adapter, { cwd, ...options }) =>
      new Cligent(adapter, { cwd }).run('p', options),
  ],
  [
    'the registry',
    (adapter, options) => {
      const registry = new AdapterRegistry();
      registry.register(adapter);
      return runAgent(adapter.agent, 'p', options, registry);
    },
  ],
  [
    'runParallel',
    (adapter, options) => runParallel([{ adapter, prompt: 'p', options }]),
  ],
];

async function settle(
  run: AsyncGenerator<AgentEvent, void, void>,
): Promise<{ events: AgentEvent[]; thrown?: unknown }> {
  const events: AgentEvent[] = [];
  try {
    for await (const event of run) events.push(event);
  } catch (thrown) {
    return { events, thrown };
  }
  return { events };
}

/** The message a rejection carries, thrown or as the adapter's error terminal. */
function rejection(outcome: {
  events: AgentEvent[];
  thrown?: unknown;
}): string | undefined {
  if (outcome.thrown !== undefined) {
    return outcome.thrown instanceof Error
      ? outcome.thrown.message
      : String(outcome.thrown);
  }
  const error = outcome.events.find((event) => event.type === 'error');
  return error === undefined
    ? undefined
    : (error.payload as { message: string }).message;
}

describe('native skills through the real built-in adapters (skills-13)', () => {
  const dirs: string[] = [];
  let workspace: string;

  beforeEach(() => {
    // Use an empty home so native-skill preparation only scans fixture roots.
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'cligent-ns-home-')));
    workspace = realpathSync(mkdtempSync(join(tmpdir(), 'cligent-ns-ws-')));
    dirs.push(home, workspace);
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    vi.stubEnv('CODEX_HOME', home);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function builtIn(agent: BuiltInAgent): {
    adapter: AgentAdapter<string, boolean, string, string>;
    backend: string[];
  } {
    const backend: string[] = [];
    const reach = (what: string) => (): never => {
      backend.push(what);
      throw new Error(`${agent} ${what} reached`);
    };
    const adapter = (() => {
      switch (agent) {
        case 'claude-code':
          return new ClaudeCodeAdapter({ loadSdk: reach('SDK load') });
        case 'codex':
          return new CodexAdapter({ loadSdk: reach('SDK load') });
        case 'opencode':
          return new OpenCodeAdapter(
            {},
            { loadSdk: reach('SDK load'), spawnProcess: reach('spawn') },
          );
      }
    })();
    return {
      adapter: adapter as unknown as AgentAdapter<
        string,
        boolean,
        string,
        string
      >,
      backend,
    };
  }

  async function runWith(agent: BuiltInAgent, nativeSkills: unknown) {
    const { adapter, backend } = builtIn(agent);
    const outcome = await settle(
      adapter.run('p', {
        cwd: workspace,
        ...(nativeSkills === undefined
          ? {}
          : { nativeSkills: nativeSkills as never }),
      }) as AsyncGenerator<AgentEvent, void, void>,
    );
    return { outcome, backend };
  }

  it.each(BUILT_IN_AGENTS)(
    'admits omission, true, and false on %s, reaching the backend',
    async (agent) => {
      for (const value of [undefined, true, false]) {
        const { outcome, backend } = await runWith(agent, value);
        expect(backend.length).toBeGreaterThan(0);
        expect(rejection(outcome)).not.toMatch(/nativeSkills/);
      }
    },
  );

  // engine-133: the instance default [engine-1], a per-run value, the
  // legacy registry, and a parallel task forward each value unchanged
  // [engine-124], so every built-in outcome [engine-132] holds on each path.
  it.each(BUILT_IN_AGENTS)(
    'selects each outcome on %s through Cligent, the registry, and runParallel',
    async (agent) => {
      for (const [, run] of enginePaths) {
        for (const value of [undefined, true, false, 'false']) {
          const { adapter, backend } = builtIn(agent);
          const outcome = await settle(
            run(adapter, { cwd: workspace, nativeSkills: value as never }),
          );
          if (value === 'false') {
            expect(backend).toEqual([]);
            expect(rejection(outcome)).toBe(
              `nativeSkills for adapter "${agent}" must be a boolean`,
            );
          } else {
            expect(backend.length).toBeGreaterThan(0);
            expect(rejection(outcome)).not.toMatch(/nativeSkills/);
          }
        }
      }
    },
  );

  it.each(enginePaths)(
    'refuses nativeSkills: false on an external OpenCode server through %s (engine-133)',
    async (_name, run) => {
      const unexpectedWork = () => {
        throw new Error('External OpenCode refusal reached setup');
      };
      const loadSdk = vi.fn(unexpectedWork);
      const spawnProcess = vi.fn(unexpectedWork);
      const prepareBrowser = vi
        .spyOn(browser, 'prepareBrowserServer')
        .mockImplementation(unexpectedWork);
      const adapter = new OpenCodeAdapter(
        { mode: 'external' },
        { loadSdk, spawnProcess },
      );

      const { events, thrown } = await settle(
        run(adapter, { cwd: workspace, nativeSkills: false, browser: true }),
      );

      expect(thrown).toBeUndefined();
      expect(events).toMatchObject([
        {
          type: 'error',
          agent: 'opencode',
          payload: {
            code: 'ADAPTER_ERROR',
            message: expect.stringMatching(
              /^OpenCode nativeSkills: false requires managed mode\b/,
            ),
            recoverable: false,
          },
        },
        {
          type: 'done',
          agent: 'opencode',
          payload: { status: 'error', usage: { toolUses: 0 } },
        },
      ]);
      expect(prepareBrowser).not.toHaveBeenCalled();
      expect(loadSdk).not.toHaveBeenCalled();
      expect(spawnProcess).not.toHaveBeenCalled();
    },
  );

  it.each(BUILT_IN_AGENTS)(
    'rejects a string, number, or object on %s before any backend',
    async (agent) => {
      for (const value of ['false', 0, {}]) {
        const { outcome, backend } = await runWith(agent, value);
        expect(backend).toEqual([]);
        expect(rejection(outcome)).toBe(
          `nativeSkills for adapter "${agent}" must be a boolean`,
        );
      }
    },
  );
});

// engine-133: the engine's direct and dynamic paths hand any value to a
// custom adapter unchanged [engine-124], which admits its own [engine-132].
describe('native skills through the engine paths (engine-133)', () => {
  function recorder(agent: string) {
    const received: unknown[] = [];
    const adapter: AgentAdapter = {
      agent,
      async *run(_prompt, options) {
        received.push(options?.nativeSkills);
        yield createEvent(
          'done',
          agent,
          { status: 'success', usage: { toolUses: 0 }, durationMs: 0 },
          'session',
        );
      },
      async isAvailable() {
        return true;
      },
    };
    return { adapter, received };
  }

  const VALUES: unknown[] = [false, true, undefined, 'off', 1];

  it('forwards every value through the direct adapter and the legacy registry', async () => {
    const direct = recorder('custom-native-direct');
    const viaRegistry = recorder('custom-native-registry');
    const registry = new AdapterRegistry();
    registry.register(viaRegistry.adapter);
    for (const value of VALUES) {
      const options =
        value === undefined ? {} : { nativeSkills: value as never };
      await settle(direct.adapter.run('p', options));
      await settle(runAgent('custom-native-registry', 'p', options, registry));
    }
    expect(direct.received).toEqual(VALUES);
    expect(viaRegistry.received).toEqual(VALUES);
  });

  it('forwards each parallel task value independently', async () => {
    const off = recorder('custom-native-off');
    const on = recorder('custom-native-on');
    const omitted = recorder('custom-native-omitted');
    await settle(
      runParallel([
        { adapter: off.adapter, prompt: 'a', options: { nativeSkills: false } },
        { adapter: on.adapter, prompt: 'b', options: { nativeSkills: true } },
        { adapter: omitted.adapter, prompt: 'c' },
      ]),
    );
    expect(off.received).toEqual([false]);
    expect(on.received).toEqual([true]);
    expect(omitted.received).toEqual([undefined]);
  });
});

// skills-14: discovery through the package entry point.
describe('native skill support metadata (skills-14)', () => {
  const matrix: Record<
    string,
    {
      project: string;
      user: string;
      reads: { project: string[]; user: string[] };
      disableSupported: boolean;
      notes: string;
    }
  > = {
    'claude-code': {
      project: '.claude/skills',
      user: '~/.claude/skills',
      reads: { project: ['.claude/skills'], user: ['~/.claude/skills'] },
      disableSupported: true,
      notes:
        "Project, user, and synced skills dropped through a parent policy, which also adopts no plugin placed in a project or user skill folder, so that plugin's agents, hooks, MCP servers, and commands go too, bundled skills and workflows turned off, and the main thread filtered to the run's skills. Subagents still list enabled marketplace plugins' skills and managed policy skills, and, where an administrator's policy tier does not merge parent settings, the project and user skills too. A resumed session keeps the native skill listings and bodies already in its history. No evidence before the first model turn.",
    },
    codex: {
      project: '.agents/skills',
      user: '~/.agents/skills',
      reads: {
        project: ['.agents/skills', '.codex/skills'],
        user: ['~/.agents/skills', '~/.codex/skills'],
      },
      disableSupported: true,
      notes:
        'Bundled skills off and every native SKILL.md found before the run disabled by its path. Skills of plugins enabled in the user configuration, which loads only without a permission policy, and of account-installed plugins stay, as does a skill written after the run starts. A resumed session keeps the native skill listings and bodies already in its history. Every disabled path appears in the process arguments. Rejects a run where a native skill root cannot be read or the disabled paths exceed the process-argument bound. No evidence before the first model turn.',
    },
    opencode: {
      project: '.agents/skills',
      user: '~/.agents/skills',
      reads: {
        project: [
          '.agents/skills',
          '.claude/skills',
          '.opencode/skills',
          '.opencode/skill',
        ],
        user: [
          '~/.agents/skills',
          '~/.claude/skills',
          '~/.config/opencode/skills',
          '~/.config/opencode/skill',
          '~/.opencode/skills',
          '~/.opencode/skill',
        ],
      },
      disableSupported: true,
      notes:
        "Managed server only, dropping the .claude/skills and .agents/skills sources and the skill paths and URLs of configuration files. Skill folders of every configuration directory (the global one, OPENCODE_CONFIG_DIR, and .opencode), skill paths and URLs from organization or managed configuration, the built-in skill, and the caller's own inline skill entries stay. A resumed session keeps the native skill listings and bodies already in its history. External mode rejects false.",
    },
  };

  it('exposes the deeply frozen descriptor matrix', () => {
    expect(Object.keys(NATIVE_SKILL_SUPPORT).sort()).toEqual(
      Object.keys(matrix).sort(),
    );
    expect(Object.isFrozen(NATIVE_SKILL_SUPPORT)).toBe(true);
    for (const [agent, expected] of Object.entries(matrix)) {
      const descriptor: NativeSkillSupport =
        NATIVE_SKILL_SUPPORT[agent as keyof typeof NATIVE_SKILL_SUPPORT];
      expect(Object.isFrozen(descriptor)).toBe(true);
      expect(Object.isFrozen(descriptor.folders)).toBe(true);
      expect(descriptor.folders).toEqual({
        project: expected.project,
        user: expected.user,
      });
      expect(Object.isFrozen(descriptor.reads)).toBe(true);
      expect(Object.isFrozen(descriptor.reads.project)).toBe(true);
      expect(Object.isFrozen(descriptor.reads.user)).toBe(true);
      expect(descriptor.reads).toEqual(expected.reads);
      // The install folder is one the runtime reads, and leads each list.
      expect(descriptor.reads.project[0]).toBe(descriptor.folders.project);
      expect(descriptor.reads.user[0]).toBe(descriptor.folders.user);
      expect(descriptor.disableSupported).toBe(expected.disableSupported);
      // skills-11: every clause of the matrix's notes, in full.
      expect(descriptor.notes).toBe(expected.notes);
    }
    expect(() => {
      (NATIVE_SKILL_SUPPORT as Record<string, unknown>).custom = {};
    }).toThrow(TypeError);
    expect(() => {
      (
        NATIVE_SKILL_SUPPORT.codex as { disableSupported: boolean }
      ).disableSupported = false;
    }).toThrow(TypeError);
    expect(() => {
      (NATIVE_SKILL_SUPPORT.codex.folders as { project: string }).project =
        '.codex/skills';
    }).toThrow(TypeError);
    expect(() => {
      (NATIVE_SKILL_SUPPORT.codex.reads.project as string[]).push('skills');
    }).toThrow(TypeError);
    expect(NATIVE_SKILL_SUPPORT.codex.disableSupported).toBe(true);
    expect(NATIVE_SKILL_SUPPORT.codex.folders.project).toBe('.agents/skills');
  });

  it('looks up canonical names, the claude alias, and unknown adapters', () => {
    for (const agent of Object.keys(matrix)) {
      expect(getNativeSkillSupport(agent)).toBe(
        NATIVE_SKILL_SUPPORT[agent as keyof typeof NATIVE_SKILL_SUPPORT],
      );
    }
    expect(getNativeSkillSupport('claude')).toBe(
      NATIVE_SKILL_SUPPORT['claude-code'],
    );
    for (const unknown of [
      'custom',
      'Claude-Code',
      'codex ',
      '',
      '__proto__',
      'constructor',
      'toString',
    ]) {
      expect(getNativeSkillSupport(unknown)).toBeUndefined();
    }
  });
});
