// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_RUNTIME_TARGETS } from '../../runtime-targets.js';
import {
  adapterRepairCommands,
  assertConfiguredAdaptersReady,
  configuredAdapterRoles,
  formatNoRuntimeInstalled,
  probeAdapterRuntimes,
  readyAdapters,
  resolveInstallRoot,
  resolveInstallTarget,
} from './readiness.js';
import type { PlayerAdapterImports, PlayerAdapterName } from './players.js';

/** npm's classic default global root, for fixture layouts. */
const NPM_DEFAULT_GLOBAL_ROOT = join('/usr', 'local', 'lib', 'node_modules');

/** Only the paths named exist — manifests and `node_modules` markers alike. */
function manifestsAt(...paths: string[]) {
  const present = new Set(paths);
  return (path: string): boolean => present.has(path);
}

function targetFor(packageRoot: string, ...manifests: string[]) {
  return resolveInstallTarget({
    packageRoot,
    fileExists: manifestsAt(...manifests),
  });
}

function adapterImportsReporting(
  available: (adapter: PlayerAdapterName) => boolean,
): PlayerAdapterImports {
  const adapterFor = (adapter: PlayerAdapterName) => async () =>
    class {
      async isAvailable(): Promise<boolean> {
        return available(adapter);
      }
    };
  return {
    claude: adapterFor('claude'),
    codex: adapterFor('codex'),
    opencode: adapterFor('opencode'),
  } as unknown as PlayerAdapterImports;
}

const GLOBAL = {
  scope: 'global',
  moduleRoot: NPM_DEFAULT_GLOBAL_ROOT,
  prefix: join('/usr', 'local'),
} as const;
const LOCAL = {
  scope: 'local',
  moduleRoot: join('/srv', 'app', 'node_modules'),
  prefix: join('/srv', 'app'),
} as const;

function runtimeTarget(adapter: PlayerAdapterName, index = 0) {
  return AGENT_RUNTIME_TARGETS[adapter][index]!;
}

describe('adapterRepairCommands', () => {
  it('pins every peer SDK install to the cligent installation', () => {
    // Every peer command names its tree: where a bare install lands is a
    // property of the paste-time shell — its npm environment and its working
    // directory — which nothing observable here can witness, while `--prefix`
    // outranks both. `-g` still marks the global scope; `--prefix` marks the
    // tree in both scopes.
    expect(adapterRepairCommands('claude', GLOBAL)).toEqual([
      `npm install -g --prefix /usr/local ${runtimeTarget('claude').repairSpec}`,
    ]);
    // The project form pins scope as well as tree: npm's globalness is
    // `global || location === 'global'`, either operand settable by the
    // paste-time environment, so both are pinned false — otherwise an
    // inherited `npm_config_global=true` lands the SDK in
    // `/srv/app/lib/node_modules`, outside the reported tree.
    expect(adapterRepairCommands('claude', LOCAL)).toEqual([
      `npm install --global=false --location=project --prefix /srv/app ${runtimeTarget('claude').repairSpec}`,
    ]);
    expect(
      adapterRepairCommands('codex', {
        scope: 'global',
        moduleRoot: '/opt/pfx/lib/node_modules',
        prefix: '/opt/pfx',
      }),
    ).toEqual([
      `npm install -g --prefix /opt/pfx ${runtimeTarget('codex').repairSpec}`,
    ]);
  });

  it('quotes a prefix a shell would split', () => {
    // Unquoted, `npm install -g --prefix /opt/my pfx <sdk>` reads `pfx` as a
    // second package spec: the printed command must survive copy-paste.
    expect(
      adapterRepairCommands('codex', {
        scope: 'global',
        moduleRoot: '/opt/my pfx/lib/node_modules',
        prefix: '/opt/my pfx',
      }),
    ).toEqual([
      `npm install -g --prefix '/opt/my pfx' ${runtimeTarget('codex').repairSpec}`,
    ]);
  });

  it('names a manual placement instead of a command for unreachable trees', () => {
    const unreachable = {
      scope: 'global',
      moduleRoot: '/odd/node_modules',
      unreachable: true,
    } as const;
    // An install command here would land in npm's own prefix, not the tree
    // the error just said it resolves from.
    expect(adapterRepairCommands('claude', unreachable)).toEqual([
      `place ${runtimeTarget('claude').package} in /odd/node_modules`,
    ]);
    // Only the peer is unreachable; the PATH executable stays a real command.
    expect(adapterRepairCommands('opencode', unreachable)).toEqual([
      `place ${runtimeTarget('opencode').package} in /odd/node_modules`,
      `npm install -g ${runtimeTarget('opencode', 1).repairSpec}`,
    ]);
  });

  it('pins the OpenCode SDK tree and installs the PATH executable globally in either scope', () => {
    expect(adapterRepairCommands('opencode', LOCAL)).toEqual([
      `npm install --global=false --location=project --prefix /srv/app ${runtimeTarget('opencode').repairSpec}`,
      `npm install -g ${runtimeTarget('opencode', 1).repairSpec}`,
    ]);
    expect(adapterRepairCommands('opencode', GLOBAL)).toEqual([
      `npm install -g --prefix /usr/local ${runtimeTarget('opencode').repairSpec}`,
      `npm install -g ${runtimeTarget('opencode', 1).repairSpec}`,
    ]);
  });
});

describe('resolveInstallTarget', () => {
  const APP_MANIFEST = join('/srv', 'app', 'package.json');

  it('pins every global tree, npm’s classic default root included', () => {
    // The regression: a probe of this process — even asking npm itself —
    // once licensed a bare `npm install -g` here. npm injects transient
    // prefix configuration into every lifecycle child's environment, so no
    // such probe witnesses the shell where the command is pasted; the pinned
    // form holds in every context because npm's command line outranks its
    // environment.
    expect(
      targetFor(join(NPM_DEFAULT_GLOBAL_ROOT, '@sublang', 'cligent')),
    ).toEqual({
      scope: 'global',
      moduleRoot: NPM_DEFAULT_GLOBAL_ROOT,
      prefix: join('/usr', 'local'),
    });
    // A prefix supplied out of band persists nothing for a later bare
    // `npm install -g` to rediscover — pinned all the same.
    expect(targetFor('/opt/pfx/lib/node_modules/@sublang/cligent')).toEqual({
      scope: 'global',
      moduleRoot: '/opt/pfx/lib/node_modules',
      prefix: '/opt/pfx',
    });
  });

  it('pins a project tree wherever the command will be pasted from', () => {
    // The launching working directory is not the pasting one — a wrapper
    // that cds before launching, or a paste into another terminal, walks
    // npm's project discovery to whatever project encloses the paste
    // directory — so a project install is pinned to its root, which
    // `--prefix` delivers from anywhere.
    expect(
      targetFor(
        join('/srv', 'app', 'node_modules', '@sublang', 'cligent'),
        APP_MANIFEST,
      ),
    ).toEqual({
      scope: 'local',
      moduleRoot: join('/srv', 'app', 'node_modules'),
      prefix: join('/srv', 'app'),
    });
  });

  it('reads a repository checkout as its own pinned project tree', () => {
    expect(
      targetFor('/srv/cligent', join('/srv', 'cligent', 'package.json')),
    ).toEqual({
      scope: 'local',
      moduleRoot: join('/srv', 'cligent', 'node_modules'),
      prefix: '/srv/cligent',
    });
  });

  it('reports a tree no install command reaches rather than guessing', () => {
    // `<prefix>/node_modules` on a POSIX host: not npm's global layout, and no
    // manifest makes it a project, so no canned command targets it.
    expect(
      process.platform === 'win32'
        ? { unreachable: true }
        : targetFor('/opt/odd/node_modules/@sublang/cligent'),
    ).toMatchObject({ unreachable: true });
  });
});

describe('resolveInstallRoot', () => {
  it('returns the tree whose node_modules holds the package', () => {
    expect(
      resolveInstallRoot(join('/srv', 'app', 'node_modules', '@sublang', 'cligent')),
    ).toBe(join('/srv', 'app'));
  });

  it('returns the package itself when no node_modules encloses it', () => {
    expect(resolveInstallRoot('/srv/cligent')).toBe('/srv/cligent');
  });
});

describe('probeAdapterRuntimes', () => {
  it('reports each adapter once, treating a failed import as missing', async () => {
    const imports = {
      ...adapterImportsReporting((adapter) => adapter === 'codex'),
      claude: async () => {
        throw new Error('Cannot find package');
      },
    } as unknown as PlayerAdapterImports;

    const probed = await probeAdapterRuntimes(
      ['claude', 'codex', 'codex'],
      { adapterImports: imports },
    );

    expect(probed.get('claude')).toBe(false);
    expect(probed.get('codex')).toBe(true);
    expect(probed.size).toBe(2);
  });
});

describe('readyAdapters', () => {
  it('returns installed runtimes in canonical order', async () => {
    const ready = await readyAdapters({
      adapterImports: adapterImportsReporting(
        (adapter) => adapter === 'opencode' || adapter === 'claude',
      ),
    });

    expect(ready).toEqual(['claude', 'opencode']);
  });
});

describe('configuredAdapterRoles', () => {
  it('groups every role that shares an adapter, in configuration order', () => {
    const roles = configuredAdapterRoles({
      config: {
        captain: { adapter: 'claude' },
        players: [
          { id: 'coder', adapter: 'codex' },
          { id: 'reviewer', adapter: 'claude' },
        ],
      },
    });

    expect(roles).toEqual([
      { adapter: 'claude', roles: ['captain', 'player "reviewer"'] },
      { adapter: 'codex', roles: ['player "coder"'] },
    ]);
  });

  it('keeps the Captain readiness role when the player roster is empty', () => {
    const roles = configuredAdapterRoles({
      config: {
        captain: { adapter: 'claude' },
        players: [],
      },
    });

    expect(roles).toEqual([{ adapter: 'claude', roles: ['captain'] }]);
  });
});

describe('assertConfiguredAdaptersReady', () => {
  const loaded = {
    path: '/home/dev/.config/tmux-play/config.yaml',
    config: {
      captain: { adapter: 'claude' as const },
      players: [{ id: 'coder', adapter: 'codex' as const }],
    },
  };

  it('resolves when every configured runtime is installed', async () => {
    await expect(
      assertConfiguredAdaptersReady(loaded, {
        adapterImports: adapterImportsReporting(() => true),
      }),
    ).resolves.toBeUndefined();
  });

  it('names the missing adapter, its roles, the repair, and the config', async () => {
    const error = await assertConfiguredAdaptersReady(loaded, {
      packageRoot: '/srv/app/node_modules/@sublang/cligent',
      fileExists: manifestsAt(join('/srv', 'app', 'package.json')),
      adapterImports: adapterImportsReporting((adapter) => adapter !== 'codex'),
    }).then(
      () => undefined,
      (thrown: unknown) => thrown as Error,
    );

    expect(error?.message).toContain('the codex adapter has no usable runtime');
    expect(error?.message).toContain('codex (player "coder")');
    expect(error?.message).toContain(
      `npm install --global=false --location=project --prefix /srv/app ${runtimeTarget('codex').repairSpec}`,
    );
    expect(error?.message).toContain(loaded.path);
    // A ready adapter is not reported as a repair the user has to make.
    expect(error?.message).not.toContain('@anthropic-ai/claude-agent-sdk');
  });
});

describe('formatMissingRuntimes', () => {
  it('renders descriptor-owned follow-up steps verbatim after install commands (tmux-play-89, tmux-play-192)', async () => {
    const sdkStep = 'fixture-sdk setup --label "Review workspace"';
    const cliStep = 'fixture-cli configure  --profile "Review profile"';
    const sdk = { ...runtimeTarget('opencode'), steps: [sdkStep] };
    const cli = { ...runtimeTarget('opencode', 1), steps: [cliStep] };

    // Shipped descriptors can have zero steps. Supply nonempty test data at
    // the descriptor boundary and load the real formatter against it.
    vi.resetModules();
    vi.doMock(import('../../runtime-targets.js'), async (importOriginal) => {
      const actual = await importOriginal();
      return {
        ...actual,
        AGENT_RUNTIME_TARGETS: {
          ...actual.AGENT_RUNTIME_TARGETS,
          opencode: [sdk, cli],
        },
      };
    });

    try {
      const { formatMissingRuntimes } = await import('./readiness.js');
      const message = formatMissingRuntimes({
        missing: [{ adapter: 'opencode', roles: ['player "reviewer"'] }],
        target: LOCAL,
        packageRoot: '/srv/app/node_modules/@sublang/cligent',
      });

      expect(
        message.split('\n').filter((line) => line.startsWith('    ')),
      ).toEqual([
        `    npm install --global=false --location=project --prefix /srv/app ${sdk.repairSpec}`,
        `    npm install -g ${cli.repairSpec}`,
        `    ${sdkStep}`,
        `    ${cliStep}`,
      ]);
    } finally {
      vi.doUnmock('../../runtime-targets.js');
      vi.resetModules();
    }
  });
});

describe('formatNoRuntimeInstalled', () => {
  it('lists a repair for every supported adapter', () => {
    const message = formatNoRuntimeInstalled({
      target: GLOBAL,
      packageRoot: '/usr/local/lib/node_modules/@sublang/cligent',
    });

    expect(message).toContain('found no agent runtime installed');
    expect(message.split('\n').filter((line) => line.startsWith('  '))).toEqual([
      '  claude',
      `    npm install -g --prefix /usr/local ${runtimeTarget('claude').repairSpec}`,
      '  codex',
      `    npm install -g --prefix /usr/local ${runtimeTarget('codex').repairSpec}`,
      '  opencode',
      `    npm install -g --prefix /usr/local ${runtimeTarget('opencode').repairSpec}`,
      `    npm install -g ${runtimeTarget('opencode', 1).repairSpec}`,
    ]);
    // The tree the adapters resolve from, so a layout the canned command
    // cannot repair is still diagnosable.
    expect(message).toContain('/usr/local/lib/node_modules');
  });

  it('prints no peer install command for an unreachable tree', () => {
    const message = formatNoRuntimeInstalled({
      target: {
        scope: 'global',
        moduleRoot: '/odd/node_modules',
        unreachable: true,
      },
      packageRoot: '/odd/node_modules/@sublang/cligent',
    });

    // A command would land in npm's prefix, contradicting the note below it.
    expect(message).not.toContain(
      `npm install -g ${runtimeTarget('claude').package}`,
    );
    expect(message).not.toContain(
      `npm install -g ${runtimeTarget('codex').package}`,
    );
    expect(message).toContain(
      `place ${runtimeTarget('claude').package} in /odd/node_modules`,
    );
    expect(message).toContain('No npm install command targets the optional-peer tree');
    // PATH executables are reached through the shell, not cligent's tree, so
    // their commands survive unreachability.
    expect(message).toContain(
      `npm install -g ${runtimeTarget('opencode', 1).repairSpec}`,
    );
  });
});
