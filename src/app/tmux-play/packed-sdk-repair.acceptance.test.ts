// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { AGENT_RUNTIME_TARGETS } from '../../runtime-targets.js';
import {
  damagePackedNative,
  inspectPackedCligent,
  installPackedCligent,
  packCligent,
  runLauncherRepair,
} from '../../__tests__/fixtures/packed-sdk-repair.js';
import {
  packedLauncherMissingDependencies,
  withPackedLauncherEnvironment,
  type PackedLauncherEnvironment,
} from '../../__tests__/helpers/packed-tmux-launcher.js';

type Installation = Awaited<ReturnType<typeof installPackedCligent>>;
type Launch = Awaited<ReturnType<PackedLauncherEnvironment['launch']>>;
type SelectedAgent = 'claude' | 'codex';
const agents = ['claude', 'codex', 'opencode'] as const;
const missingTools = packedLauncherMissingDependencies();

function assertConstructed(result: Launch) {
  expect(result.status, result.stderr).toBe(0);
  expect(result.createdSessions).toHaveLength(1);
  expect(result.providerRequests).toEqual([]);
  expect(result.stdout + result.stderr).not.toMatch(
    /Run the repair|Recheck readiness|\b(?:npm|pnpm|npm-cli\.js')(?: |$)(?:install|ci|add)\b/,
  );
}

function assertRefused(result: Launch) {
  expect(result.status, result.stderr).toBe(1);
  expect(result.createdSessions).toEqual([]);
  expect(result.providerRequests).toEqual([]);
}

async function verifyRepaired(
  installed: Installation,
  agent: SelectedAgent,
  config: string,
  launcher: PackedLauncherEnvironment,
  directory: string,
) {
  const observed = await inspectPackedCligent(
    installed,
    launcher.cwd,
    launcher.env,
  );
  const { tested } = AGENT_RUNTIME_TARGETS[agent][0]!;
  for (const name of agents) {
    expect(observed[name].available).toBe(name === agent);
    if (name !== agent) expect(observed[name].peer).toBeUndefined();
  }
  expect(observed[agent].peer?.version).toBe(tested);
  expect(observed[agent].verdicts[0]).toMatchObject({
    installed: tested,
    state: 'satisfied',
    resolvedFrom: installed.tree,
  });
  const native = observed[agent].native;
  if (native?.state !== 'present')
    throw new Error(`Missing repaired ${agent} executable`);
  expect(existsSync(native.path)).toBe(true);
  assertConstructed(await launcher.launch(installed.bin, config));

  await withPackedLauncherEnvironment(directory, async (fresh) => {
    expect(existsSync(fresh.homeConfigPath)).toBe(false);
    const result = await fresh.launch(installed.bin);
    assertConstructed(result);
    expect(result.stdout).toContain(
      `Created tmux-play config at ${fresh.homeConfigPath} for installed adapters: ${agent}`,
    );
    const home = parse(readFileSync(fresh.homeConfigPath, 'utf8'));
    expect(home.captain).toMatchObject({
      from: '@sublang/cligent/captains/fanout',
      adapter: agent,
    });
    expect(home.players).toHaveLength(1);
    expect(home.players[0]).toMatchObject({ id: agent, adapter: agent });
  });
}

// tmux-play-201. CI supplies the real launcher tools. Developers can run the
// remaining acceptance suites on hosts without a tmux terminal.
describe.skipIf(!process.env.CI && missingTools.length > 0)(
  'packed tmux-play SDK repairs',
  () => {
    let scratch: string;
    let tarball: string;
    let cache: string;
    beforeAll(async () => {
      expect(missingTools, 'packed launcher prerequisites').toEqual([]);
      scratch = realpathSync(mkdtempSync(join(tmpdir(), 'cligent-launcher-')));
      cache = join(scratch, 'cache');
      tarball = await packCligent(scratch);
    });
    afterAll(() => {
      if (scratch) rmSync(scratch, { recursive: true, force: true });
    });

    async function withInstallation(
      name: string,
      check: (
        installed: Installation,
        launcher: PackedLauncherEnvironment,
        directory: string,
      ) => Promise<void>,
    ) {
      const directory = join(scratch, name);
      mkdirSync(directory);
      try {
        await withPackedLauncherEnvironment(directory, async (launcher) => {
          // The global prefix is out of band: the launcher only gets its bin.
          const installed = await installPackedCligent(
            tarball,
            join(directory, 'global prefix'),
            launcher.cwd,
            cache,
          );
          await check(installed, launcher, directory);
        });
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }

    it('reports every runtime on an empty first run and writes no config', async () => {
      await withInstallation('empty', async (installed, launcher) => {
        const observed = await inspectPackedCligent(
          installed,
          launcher.cwd,
          launcher.env,
        );
        const result = await launcher.launch(installed.bin);
        assertRefused(result);
        expect(result.stdout).toBe('');
        expect(result.stderr).toContain(
          'tmux-play found no usable agent runtime.',
        );
        expect(existsSync(launcher.homeConfigPath)).toBe(false);
        for (const agent of agents) {
          const { peer, available, verdicts } = observed[agent];
          expect(peer).toBeUndefined();
          expect(available).toBe(false);
          expect(verdicts.map(({ target }) => target)).toEqual(
            AGENT_RUNTIME_TARGETS[agent],
          );
          for (const verdict of verdicts) {
            expect(verdict.state).toBe('missing');
            const name =
              verdict.target.kind === 'peer'
                ? verdict.target.package
                : verdict.target.command;
            expect(verdict.diagnostic).toContain(`${name} is not installed`);
            expect(verdict.diagnostic).toContain(verdict.target.repairSpec);
            if (verdict.target.kind === 'peer')
              expect(verdict.repair.guidance).toMatchObject({
                kind: 'command',
                destinationTree: installed.tree,
              });
            for (const step of verdict.repair.steps)
              expect(verdict.diagnostic).toContain(step);
          }
          expect(result.stderr).toContain(
            [agent, ...verdicts.map((v) => v.diagnostic)].join('\n'),
          );
        }
      });
    }, 180_000);

    it.each(['claude', 'codex'] as const)(
      'launches after the printed %s missing-SDK and native repairs',
      async (agent) => {
        const target = AGENT_RUNTIME_TARGETS[agent][0]!;
        const config = [
          'captain:',
          "  from: '@sublang/cligent/captains/fanout'",
          `  adapter: ${agent}`,
          'players:',
          '  - id: player',
          `    adapter: ${agent}`,
          '',
        ].join('\n');
        await withInstallation(
          agent,
          async (installed, launcher, directory) => {
            for (const fault of ['absent', 'native'] as const) {
              if (fault === 'native') {
                const removed = await damagePackedNative(
                  installed,
                  agent,
                  launcher.cwd,
                  launcher.env,
                );
                expect(removed.length).toBeGreaterThan(0);
                for (const path of removed)
                  expect(existsSync(path)).toBe(false);
              }
              const observed = await inspectPackedCligent(
                installed,
                launcher.cwd,
                launcher.env,
              );
              const selected = observed[agent];
              expect(selected.available).toBe(false);
              for (const name of agents) {
                if (name !== agent || fault === 'absent')
                  expect(observed[name].peer).toBeUndefined();
              }
              const verdict = selected.verdicts[0]!;
              expect(verdict.state).toBe('missing');
              const refused = await launcher.launch(installed.bin, config);
              assertRefused(refused);
              expect(refused.stderr).toContain(
                `${agent} (captain, player "player")`,
              );
              expect(refused.stderr).toContain(`Edit ${refused.configPath}`);
              expect(refused.stderr).toContain(installed.tree);
              expect(refused.stderr).toContain(verdict.diagnostic!);
              if (fault === 'absent') {
                expect(refused.stderr).toContain(
                  `${target.package} is not installed`,
                );
              } else {
                expect(selected.peer?.version).toBe(target.tested);
                if (selected.native?.state !== 'missing')
                  throw new Error('Expected a missing native executable');
                expect(refused.stderr).toContain(
                  'cannot start its native binary',
                );
                expect(refused.stderr).toContain(selected.native.package);
                expect(refused.stderr).toContain(
                  `${process.platform}-${process.arch}`,
                );
              }
              const guidance = verdict.repair.guidance;
              if (guidance.kind !== 'command')
                throw new Error('Expected a printed SDK repair');
              const printed = refused.stderr
                .split(/\r?\n/)
                .filter((line) => guidance.commands.includes(line));
              expect(printed).toHaveLength(1);
              expect(printed).toEqual(guidance.commands);
              expect(printed[0]).toContain(target.repairSpec);
              await runLauncherRepair(printed[0]!, launcher.cwd, cache);
              await verifyRepaired(
                installed,
                agent,
                config,
                launcher,
                directory,
              );
            }
          },
        );
      },
      480_000,
    );
  },
);
