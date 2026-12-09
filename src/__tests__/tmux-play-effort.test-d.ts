// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expectTypeOf, it } from 'vitest';
import { Cligent } from '../cligent.js';
import {
  createPlayerCligent,
  type PlayerAdapterImports,
  type PlayerAdapterName,
} from '../app/tmux-play/players.js';
import type {
  CaptainConfig,
  PlayerConfig,
  RuntimeCaptainConfig,
  RuntimePlayerConfig,
} from '../app/tmux-play/index.js';
import type { ClaudeSubagentEffort, CodexSubagentEffort } from '../index.js';
import type {
  ClaudeEffort,
  CodexEffort,
  OpenCodeEffort,
  PermissionPolicy,
} from '../types.js';

type EffortOf<T, A extends PlayerAdapterName> =
  Extract<T, { adapter: A }> extends infer Config
    ? Config extends { effort?: infer E }
      ? E | undefined
      : never
    : never;

type EffortMap<T> = {
  [A in PlayerAdapterName]: EffortOf<T, A>;
};

type FastModeOf<T, A extends PlayerAdapterName> =
  Extract<T, { adapter: A }> extends infer Config
    ? Config extends { fastMode?: infer FM }
      ? FM | undefined
      : never
    : never;

type FastModeMap<T> = {
  [A in PlayerAdapterName]: FastModeOf<T, A>;
};

type SubagentModelOf<T, A extends PlayerAdapterName> =
  Extract<T, { adapter: A }> extends infer Config
    ? Config extends { subagentModel?: infer SM }
      ? SM | undefined
      : never
    : never;

type SubagentModelMap<T> = {
  [A in PlayerAdapterName]: SubagentModelOf<T, A>;
};

type ExpectedEffortMap = {
  claude: ClaudeEffort | undefined;
  codex: CodexEffort | undefined;
  opencode: OpenCodeEffort | undefined;
};

type ConfigSurfaceEfforts = {
  captain: EffortMap<CaptainConfig>;
  player: EffortMap<PlayerConfig>;
  runtimeCaptain: EffortMap<RuntimeCaptainConfig>;
  runtimePlayer: EffortMap<RuntimePlayerConfig>;
};

type ExpectedFastModeMap = {
  claude: boolean | undefined;
  codex: boolean | undefined;
  opencode: undefined;
};

type ConfigSurfaceFastModes = {
  captain: FastModeMap<CaptainConfig>;
  player: FastModeMap<PlayerConfig>;
  runtimeCaptain: FastModeMap<RuntimeCaptainConfig>;
  runtimePlayer: FastModeMap<RuntimePlayerConfig>;
};

type ExpectedSubagentModelMap = {
  claude: string | undefined;
  codex: string | undefined;
  opencode: undefined;
};

type ConfigSurfaceSubagentModels = {
  captain: SubagentModelMap<CaptainConfig>;
  player: SubagentModelMap<PlayerConfig>;
  runtimeCaptain: SubagentModelMap<RuntimeCaptainConfig>;
  runtimePlayer: SubagentModelMap<RuntimePlayerConfig>;
};

describe('tmux-play effort types (tmux-play-190)', () => {
  it('registers exactly the maintained adapters', () => {
    type MaintainedAdapter = 'claude' | 'codex' | 'opencode';
    expectTypeOf<PlayerAdapterName>().toEqualTypeOf<MaintainedAdapter>();
    expectTypeOf<keyof PlayerAdapterImports>().toEqualTypeOf<MaintainedAdapter>();
  });

  it('keeps every config surface adapter-discriminated', () => {
    expectTypeOf<ConfigSurfaceEfforts>().toEqualTypeOf<{
      captain: ExpectedEffortMap;
      player: ExpectedEffortMap;
      runtimeCaptain: ExpectedEffortMap;
      runtimePlayer: ExpectedEffortMap;
    }>();
  });

  it('accepts representative configs with their non-effort fields', () => {
    const permissions: PermissionPolicy = {
      mode: 'auto',
      fileWrite: 'allow',
      shellExecute: 'ask',
      networkAccess: 'deny',
      writablePaths: ['generated'],
    };
    const captain = {
      from: '@example/captain',
      adapter: 'claude',
      effort: 'ultracode',
      fastMode: true,
      model: 'example-model',
      instruction: 'Coordinate the players.',
      permissions,
      options: { strategy: 'fanout', retries: 2 },
    } satisfies CaptainConfig;
    const player = {
      id: 'reviewer',
      adapter: 'codex',
      effort: 'ultra',
      fastMode: false,
      model: 'example-model',
      instruction: 'Review the answer.',
      permissions,
    } satisfies PlayerConfig;
    const runtimeCaptain = {
      adapter: 'claude',
      effort: 'medium',
      model: 'example-model',
      instruction: 'Coordinate the players.',
      permissions,
    } satisfies RuntimeCaptainConfig;
    const runtimePlayer = {
      id: 'reviewer',
      adapter: 'opencode',
      effort: 'xhigh',
      model: 'example-model',
      instruction: 'Review the answer.',
      permissions,
    } satisfies RuntimePlayerConfig;

    void [captain, player, runtimeCaptain, runtimePlayer];
  });

  it('correlates createPlayerCligent inputs and returns for all adapters', () => {
    const permissions: PermissionPolicy = { mode: 'auto' };
    const adapterImports = {} as PlayerAdapterImports;

    const claude = createPlayerCligent('claude', {
      adapterImports,
      cwd: '/workspace',
      model: 'claude-model',
      role: 'captain',
      permissions,
      effort: 'ultracode',
      fastMode: true,
    });
    const codex = createPlayerCligent('codex', {
      effort: 'ultra',
      fastMode: false,
    });
    const opencode = createPlayerCligent('opencode', {
      effort: 'minimal',
    });

    expectTypeOf(claude).toEqualTypeOf<
      Promise<Cligent<ClaudeEffort, boolean, string>>
    >();
    expectTypeOf(codex).toEqualTypeOf<
      Promise<Cligent<CodexEffort, boolean, string, CodexSubagentEffort>>
    >();
    expectTypeOf(opencode).toEqualTypeOf<Promise<Cligent<OpenCodeEffort>>>();

    // @ts-expect-error - Codex-only ultra cannot configure Claude
    void createPlayerCligent('claude', { effort: 'ultra' });
    // @ts-expect-error - Claude-only ultracode cannot configure Codex
    void createPlayerCligent('codex', { effort: 'ultracode' });
    // @ts-expect-error - OpenCode accepts only portable effort values
    void createPlayerCligent('opencode', { effort: 'ultra' });
    // @ts-expect-error - OpenCode accepts only portable effort values
    void createPlayerCligent('opencode', { effort: 'ultracode' });
    // @ts-expect-error - unsupported adapters expose no fast-mode request
    void createPlayerCligent('opencode', { fastMode: false });
    void createPlayerCligent('claude', { subagentModel: 'claude-haiku-4-5' });
    void createPlayerCligent('codex', { subagentModel: 'gpt-6-sol-mini' });
  });
});

describe('tmux-play fast-mode types (tmux-play-209)', () => {
  it('keeps every config surface adapter-discriminated', () => {
    expectTypeOf<ConfigSurfaceFastModes>().toEqualTypeOf<{
      captain: ExpectedFastModeMap;
      player: ExpectedFastModeMap;
      runtimeCaptain: ExpectedFastModeMap;
      runtimePlayer: ExpectedFastModeMap;
    }>();
  });

  it('accepts supported roles and rejects unsupported roles', () => {
    const runtimeCaptain = {
      adapter: 'claude',
      fastMode: false,
      model: 'example-model',
      instruction: 'Coordinate the players.',
      permissions: { mode: 'auto' },
      effort: 'high',
    } satisfies RuntimeCaptainConfig;
    const runtimePlayer = {
      id: 'reviewer',
      adapter: 'codex',
      fastMode: true,
      model: 'example-model',
      instruction: 'Review the answer.',
      permissions: { mode: 'auto' },
      effort: 'high',
    } satisfies RuntimePlayerConfig;

    // @ts-expect-error - OpenCode Captain does not support fast mode
    const invalidCaptain: CaptainConfig = {
      from: '@example/captain', adapter: 'opencode', fastMode: false, options: {},
    };
    // @ts-expect-error - OpenCode player does not support fast mode
    const invalidPlayer: PlayerConfig = {
      id: 'reviewer', adapter: 'opencode', fastMode: true,
    };
    // @ts-expect-error - OpenCode runtime Captain does not support fast mode
    const invalidRuntimeCaptain: RuntimeCaptainConfig = {
      adapter: 'opencode', fastMode: false,
    };
    // @ts-expect-error - OpenCode runtime player does not support fast mode
    const invalidRuntimePlayer: RuntimePlayerConfig = {
      id: 'reviewer', adapter: 'opencode', fastMode: true,
    };

    void [
      runtimeCaptain,
      runtimePlayer,
      invalidCaptain,
      invalidPlayer,
      invalidRuntimeCaptain,
      invalidRuntimePlayer,
    ];
  });
});

describe('tmux-play subagent-model types (tmux-play-214)', () => {
  it('keeps every config surface adapter-discriminated', () => {
    expectTypeOf<ConfigSurfaceSubagentModels>().toEqualTypeOf<{
      captain: ExpectedSubagentModelMap;
      player: ExpectedSubagentModelMap;
      runtimeCaptain: ExpectedSubagentModelMap;
      runtimePlayer: ExpectedSubagentModelMap;
    }>();
  });

  it('accepts Claude and Codex roles and rejects unsupported adapters', () => {
    const captain = {
      from: '@example/captain',
      adapter: 'claude',
      subagentModel: 'claude-haiku-4-5',
      options: {},
    } satisfies CaptainConfig;
    const player = {
      id: 'reviewer',
      adapter: 'claude',
      subagentModel: 'claude-haiku-4-5',
    } satisfies PlayerConfig;
    const runtimeCaptain = {
      adapter: 'claude',
      subagentModel: 'claude-haiku-4-5',
      fastMode: false,
      effort: 'high',
    } satisfies RuntimeCaptainConfig;
    const runtimePlayer = {
      id: 'reviewer',
      adapter: 'claude',
      subagentModel: 'claude-haiku-4-5',
    } satisfies RuntimePlayerConfig;

    const codexCaptain: CaptainConfig = {
      from: '@example/captain', adapter: 'codex', subagentModel: 'x', options: {},
    };
    // @ts-expect-error - an OpenCode player has no subagent model
    const invalidPlayer: PlayerConfig = {
      id: 'reviewer', adapter: 'opencode', subagentModel: 'x',
    };
    // @ts-expect-error - an OpenCode runtime Captain has no subagent model
    const invalidRuntimeCaptain: RuntimeCaptainConfig = {
      adapter: 'opencode', subagentModel: 'x',
    };
    // @ts-expect-error - an OpenCode runtime player has no subagent model
    const invalidRuntimePlayer: RuntimePlayerConfig = {
      id: 'reviewer', adapter: 'opencode', subagentModel: 'x',
    };

    void [
      captain,
      player,
      runtimeCaptain,
      runtimePlayer,
      codexCaptain,
      invalidPlayer,
      invalidRuntimeCaptain,
      invalidRuntimePlayer,
    ];
  });
});

type SubagentEffortOf<T, A extends PlayerAdapterName> =
  Extract<T, { adapter: A }> extends infer Config
    ? Config extends { subagentEffort?: infer SE }
      ? SE | undefined
      : never
    : never;

type SubagentEffortMap<T> = {
  [A in PlayerAdapterName]: SubagentEffortOf<T, A>;
};

type ExpectedSubagentEffortMap = {
  claude: ClaudeSubagentEffort | undefined;
  codex: CodexSubagentEffort | undefined;
  opencode: undefined;
};

describe('tmux-play subagent-effort types (tmux-play-214)', () => {
  it('keeps every config surface adapter-discriminated', () => {
    expectTypeOf<{
      captain: SubagentEffortMap<CaptainConfig>;
      player: SubagentEffortMap<PlayerConfig>;
      runtimeCaptain: SubagentEffortMap<RuntimeCaptainConfig>;
      runtimePlayer: SubagentEffortMap<RuntimePlayerConfig>;
    }>().toEqualTypeOf<{
      captain: ExpectedSubagentEffortMap;
      player: ExpectedSubagentEffortMap;
      runtimeCaptain: ExpectedSubagentEffortMap;
      runtimePlayer: ExpectedSubagentEffortMap;
    }>();
  });

  it('accepts Claude and Codex roles and rejects orchestration efforts and unsupported adapters', () => {
    const captain = {
      from: '@example/captain',
      adapter: 'claude',
      subagentModel: 'inherit',
      subagentEffort: 'low',
      options: {},
    } satisfies CaptainConfig;
    const runtimePlayer = {
      id: 'reviewer',
      adapter: 'claude',
      subagentModel: 'claude-haiku-4-5',
      subagentEffort: 'max',
    } satisfies RuntimePlayerConfig;
    const invalidEffort: PlayerConfig = {
      id: 'reviewer',
      adapter: 'claude',
      subagentModel: 'inherit',
      // @ts-expect-error - ultracode is never a subagent effort
      subagentEffort: 'ultracode',
    };
    const invalidPlayer: PlayerConfig = {
      id: 'reviewer',
      adapter: 'codex',
      subagentModel: 'inherit',
      // @ts-expect-error - ultra is never a subagent effort
      subagentEffort: 'ultra',
    };
    const invalidRuntimeCaptain: RuntimeCaptainConfig = {
      adapter: 'opencode',
      // @ts-expect-error - an OpenCode runtime Captain has no subagent effort
      subagentEffort: 'low',
    };
    void createPlayerCligent('claude', {
      subagentModel: 'inherit',
      subagentEffort: 'medium',
    });
    // @ts-expect-error - unsupported adapters expose no subagent effort
    void createPlayerCligent('opencode', { subagentEffort: 'low' });

    void [
      captain,
      runtimePlayer,
      invalidEffort,
      invalidPlayer,
      invalidRuntimeCaptain,
    ];
  });
});
