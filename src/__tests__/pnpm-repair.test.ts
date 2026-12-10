// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { parse } from 'yaml';
import { AGENT_RUNTIME_TARGETS } from '../runtime-targets.js';
import {
  companionPackage,
  createNpmRepairFixture,
  decoyPackage,
  execute,
  fixturePackageVersion,
  hostPackage,
  runShell,
  type NpmRepairManifest,
} from './fixtures/npm-repair.js';

type Fixture = Awaited<ReturnType<typeof createNpmRepairFixture>>;
type PackageCase = ReturnType<Fixture['createCase']>;
type Observation = Awaited<ReturnType<PackageCase['probe']>>;
type Members = Record<string, string>;

const target = AGENT_RUNTIME_TARGETS.claude[0]!;
const entry = { [hostPackage]: fixturePackageVersion };
const companion = { [companionPackage]: fixturePackageVersion };
const decoy = { [decoyPackage]: fixturePackageVersion };
const windows = process.platform === 'win32';

function versionOf(pnpm: string): string | undefined {
  const result = spawnSync(pnpm, ['--version'], {
    cwd: tmpdir(),
    env: {
      ...process.env,
      PATH: [dirname(process.execPath), process.env.PATH].join(delimiter),
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
  if (result.status === 0) return result.stdout.trim();
}

function pnpmOnPath(): string | undefined {
  return process.env.PATH?.split(delimiter)
    .map((directory) => resolve(directory, 'pnpm'))
    .find((path) => existsSync(path));
}

const pathManager = windows ? undefined : pnpmOnPath();
const pathVersion = pathManager && versionOf(pathManager);

function readManifest(directory: string): NpmRepairManifest {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
}

function createGroupCase(base: PackageCase, manager: string, grouped: boolean) {
  // Exercise shell metacharacters in the repair paths and an apostrophe in
  // the relative path embedded in the pnpm-generated shim.
  const root = join(base.prefix, 'installation');
  const global = join(root, "global 'scope'");
  const bin = join(root, 'global bin');
  const managerBin = join(base.root, 'manager bin');
  const wrongBin = join(base.decoyPrefix, 'bin');
  for (const path of [global, bin, managerBin, wrongBin])
    mkdirSync(path, { recursive: true });
  const pnpm = join(managerBin, 'pnpm');
  symlinkSync(manager, pnpm);

  const env: NodeJS.ProcessEnv = {
    ...base.env,
    PATH: [managerBin, bin, dirname(process.execPath), base.env.PATH].join(
      delimiter,
    ),
    CI: 'true',
    PNPM_HOME: join(base.root, 'pnpm home'),
    XDG_CACHE_HOME: join(base.root, 'pnpm cache'),
    XDG_DATA_HOME: join(base.root, 'pnpm data'),
    XDG_STATE_HOME: join(base.root, 'pnpm state'),
    pnpm_config_registry: base.env.npm_config_registry,
    pnpm_config_store_dir: join(base.root, 'pnpm store'),
    pnpm_config_ignore_scripts: 'true',
    pnpm_config_minimum_release_age: '0',
    pnpm_config_trust_policy: 'off',
  };
  const hostile: NodeJS.ProcessEnv = {
    ...env,
    npm_config_global: 'false',
    npm_config_location: 'project',
    npm_config_prefix: base.decoyPrefix,
    npm_config_omit: 'dev\n\noptional',
    pnpm_config_global: 'false',
    pnpm_config_global_dir: base.decoyPrefix,
    pnpm_config_global_bin_dir: wrongBin,
  };
  const scoped = (...args: string[]) =>
    execute(
      pnpm,
      [
        '--dir',
        global,
        '--global',
        '--global-dir',
        global,
        `--config.global-bin-dir=${bin}`,
        '--no-color',
        ...args,
      ],
      base.cwd,
      env,
    );

  function install(members: Members, ...sources: string[]) {
    const specs = Object.entries(members).map(
      ([name, version]) => `${name}@${version}`,
    );
    specs.push(...sources);
    return scoped(
      'add',
      '--save-exact',
      ...(grouped ? [specs.join(',')] : specs),
    );
  }

  function group(member = hostPackage): string {
    const directory = join(global, 'v11');
    const active = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink())
      .map((entry) => realpathSync(join(directory, entry.name)))
      .filter((path) => readManifest(path).dependencies?.[member]);
    expect(active, `Active groups owning ${member} in ${global}`).toHaveLength(
      1,
    );
    return active[0]!;
  }

  async function probe(env = hostile): Promise<Observation> {
    // Readiness and direct execution can each make two bounded CLI probes.
    return JSON.parse(
      await execute(join(bin, hostPackage), [], base.cwd, env, 50_000),
    );
  }

  return {
    root: base.root,
    global,
    project: base.project,
    group,
    close: base.close,
    installProject: base.installProject,
    runProjectRepair: base.run,
    probeWithoutEntry: base.probe,
    probe,
    async probeWithAnotherRegistry(): Promise<Observation> {
      const registry = new URL('/different-registry/', env.pnpm_config_registry)
        .href;
      return probe({
        ...hostile,
        npm_config_registry: registry,
        pnpm_config_registry: registry,
      });
    },
    async probeFromOtherGroup(cligent: string): Promise<Observation> {
      return JSON.parse(
        await execute(join(bin, decoyPackage), [cligent], base.cwd, hostile),
      );
    },
    async probeWithManagerVersion(version: string): Promise<Observation> {
      const otherManager = join(base.root, 'other manager bin');
      mkdirSync(otherManager, { recursive: true });
      writeFileSync(
        join(otherManager, 'pnpm'),
        '#!/bin/sh\nif [ "$3" = --version ]; then echo "$CLIGENT_TEST_MANAGER_VERSION"; else exec "$CLIGENT_TEST_MANAGER" "$@"; fi\n',
        { mode: 0o755 },
      );
      return probe({
        ...hostile,
        CLIGENT_TEST_MANAGER_VERSION: version,
        CLIGENT_TEST_MANAGER: manager,
        PATH: [otherManager, hostile.PATH].join(delimiter),
      });
    },
    install,
    async repair(command: string): Promise<void> {
      await runShell(command, base.cwd, hostile);
      expect(readdirSync(base.cwd)).toEqual([]);
      expect(readdirSync(base.decoyPrefix)).toEqual(['bin']);
      expect(readdirSync(wrongBin)).toEqual([]);
    },
    async checkBin(name: string): Promise<void> {
      const stdout = await execute(join(bin, name), [], base.cwd, hostile);
      expect(stdout.trim()).toBe(`${name}@${fixturePackageVersion}`);
    },
    alterCompanionShim(): void {
      const path = join(bin, companionPackage);
      const lines = readFileSync(path, 'utf8').split('\n');
      const target = `/node_modules/${companionPackage}/`;
      const invocation = lines.findIndex(
        (line) => line.includes(target) && line.endsWith(' "$@"'),
      );
      expect(invocation).toBeGreaterThanOrEqual(0);
      lines[invocation] = lines[invocation]!.replace(
        target,
        `/node_modules/${decoyPackage}/`,
      );
      writeFileSync(path, lines.join('\n'));
    },
  };
}

function expectGroup(group: string, members: Members): void {
  expect(readManifest(group).dependencies).toEqual(members);

  const lock = parse(readFileSync(join(group, 'pnpm-lock.yaml'), 'utf8')) as {
    importers: {
      '.': {
        dependencies: Record<string, { specifier: string; version: string }>;
      };
    };
  };
  const installed = lock.importers['.'].dependencies;
  expect(Object.keys(installed).sort()).toEqual(Object.keys(members).sort());
  for (const [name, version] of Object.entries(members)) {
    expect(installed[name]?.specifier).toBe(version);
    expect(installed[name]?.version.split('(')[0]).toBe(version);
    const physicalManifest = readManifest(join(group, 'node_modules', name));
    expect(physicalManifest).toMatchObject({ name, version });
  }
}

function expectRefusal(
  observation: Observation,
  state: 'missing' | 'unsupported',
  installed?: string,
): void {
  expect(observation.available).toBe(false);
  expect(observation.verdict.target).toEqual(target);
  expect(observation.verdict.state).toBe(state);
  expect(observation.verdict.installed).toBe(installed);
  expect(observation.verdict.repair.spec).toBe(target.repairSpec);
  expect(observation.diagnostic).toContain(target.package);
  expect(observation.runError).toBe(`Error: ${observation.diagnostic}`);
  expect(observation.callsDuringRun).toEqual([]);
}

function expectManual(observation: Observation, location: string): void {
  const { guidance } = observation.verdict.repair;
  expect(guidance).toMatchObject({
    kind: 'manual',
    location: expect.stringContaining(location),
  });
  expect(guidance).not.toHaveProperty('commands');
  if (guidance.kind !== 'manual') throw new Error(observation.diagnostic);
  expect(guidance.instruction).toContain(target.repairSpec);
  expect(guidance.instruction).toMatch(/install/i);
  expect(observation.diagnostic).toContain(guidance.instruction);
}

const managers = (
  [
    ['11.0', false, /^11\.0\.\d+$/, process.env.CLIGENT_TEST_PNPM_11_0],
    ['11.1', true, /^11\.1\.\d+$/, process.env.CLIGENT_TEST_PNPM_11_1],
    [
      '11.2+',
      true,
      /^11\.(?:[2-9]|[1-9]\d+)\.\d+$/,
      process.env.CLIGENT_TEST_PNPM_11_29,
    ],
    [
      '12.x',
      true,
      /^12\.(?:0|[1-9]\d*)\.\d+$/,
      process.env.CLIGENT_TEST_PNPM_12,
    ],
  ] as const
).map(([series, grouped, versions, configured]) => ({
  series,
  grouped,
  versions,
  manager:
    configured ?? (versions.test(pathVersion ?? '') ? pathManager : undefined),
}));

// Each case still gets a fresh install but can use the same fixture registry.
let fixture: Fixture;
if (!windows && managers.some(({ manager }) => manager !== undefined)) {
  beforeAll(async () => {
    fixture = await createNpmRepairFixture();
  }, 90_000);
  afterAll(async () => fixture?.close());
}

for (const { series, grouped, versions, manager } of managers) {
  describe.skipIf(windows || manager === undefined)(
    `installed pnpm ${series} group repairs (engine-140 / engine-141)`,
    { timeout: 90_000 },
    () => {
      let current: ReturnType<typeof createGroupCase>;

      beforeAll(() => {
        const version = manager && isAbsolute(manager) && versionOf(manager);
        if (!version || !versions.test(version))
          throw new Error(
            `Specify an absolute path to a pnpm ${series} executable, got ${manager ?? 'none'} (${version || 'version unavailable'})`,
          );
      });
      beforeEach(() => {
        current = createGroupCase(fixture.createCase(), manager!, grouped);
      });
      afterEach(() => current?.close());

      it.each(['missing', 'unsupported'] as const)(
        'repairs a %s SDK in the entry group and keeps its companion',
        async (state) => {
          const old =
            state === 'unsupported' ? fixture.claude.belowFloor : undefined;
          const before = {
            ...entry,
            ...companion,
            ...(old ? { [target.package]: old } : {}),
          };
          const after = {
            ...entry,
            ...companion,
            [target.package]: target.tested,
          };
          await current.install(before);
          await current.install(decoy);
          expectGroup(current.group(), before);
          expectGroup(current.group(decoyPackage), decoy);

          const observation = await current.probe();
          expectRefusal(observation, state, old);
          if (old) {
            expect(observation.diagnostic).toContain(old);
            expect(observation.diagnostic).toContain(
              `>=${target.supportedFrom}`,
            );
          } else {
            expect(observation.executable).toEqual({ state: 'no-sdk' });
          }
          const { guidance } = observation.verdict.repair;
          expect(guidance, observation.diagnostic).toMatchObject({
            kind: 'command',
            location: current.global,
          });
          if (guidance.kind !== 'command')
            throw new Error(observation.diagnostic);
          expect(guidance.commands).toHaveLength(1);
          const [command] = guidance.commands;
          expect(command).toMatch(
            /^pnpm --dir .* --global --global-dir .* '?--config\.global-bin-dir=.* add --save-exact /,
          );
          const members = command!
            .split(' --save-exact ')[1]!
            .replaceAll("'", '');
          expect(members.split(grouped ? ',' : ' ').sort()).toEqual(
            Object.entries(after)
              .map(([name, version]) => `${name}@${version}`)
              .sort(),
          );
          expect(observation.diagnostic).toContain(command);
          await current.repair(command!);

          const repairedGroup = current.group();
          expectGroup(repairedGroup, after);
          expectGroup(current.group(decoyPackage), decoy);
          await current.checkBin(companionPackage);
          await current.checkBin(decoyPackage);
          const repaired = await current.probe();
          expect(repaired.available).toBe(true);
          expect(repaired.verdict).toMatchObject({
            state: 'satisfied',
            installed: target.tested,
            repair: { guidance: { kind: 'none', reason: 'ready' } },
          });
          const tree = repaired.verdict.resolvedFrom;
          if (!tree || repaired.executable?.state !== 'present')
            throw new Error('The repaired group did not supply a usable SDK');
          expect(realpathSync(join(tree, target.package))).toBe(
            realpathSync(join(repairedGroup, 'node_modules', target.package)),
          );
          expect(existsSync(repaired.executable.path)).toBe(true);
        },
      );

      it('explains how to reinstall the entry when its SDK collides with a second group', async () => {
        await current.install({ ...entry, ...companion });
        const second = { ...decoy, [target.package]: target.tested };
        await current.install(second);
        const observation = await current.probe();
        expectRefusal(observation, 'missing');
        expectManual(observation, current.global);
        expect(observation.diagnostic).toContain(hostPackage);
        expect(observation.diagnostic).toContain('collides with this group');
        expectGroup(current.group(), { ...entry, ...companion });
        expectGroup(current.group(decoyPackage), second);
        await current.checkBin(companionPackage);
        await current.checkBin(decoyPackage);
      });

      it('requires every existing shim target to agree with its group', async () => {
        const members = { ...entry, ...companion };
        await current.install(members);
        const before = await current.probe();
        expect(before.verdict.repair.guidance.kind, before.diagnostic).toBe(
          'command',
        );
        current.alterCompanionShim();

        const observation = await current.probe();
        expectRefusal(observation, 'missing');
        expectManual(observation, current.global);
        expect(observation.diagnostic).toContain(
          'The active installation group could not be established',
        );
        expectGroup(current.group(), members);
      });

      it('identifies native damage and reports a manual reinstall for the group', async () => {
        const members = {
          ...entry,
          ...companion,
          [target.package]: target.tested,
        };
        await current.install(members);
        const before = await current.probe();
        expect(before.available).toBe(true);
        if (before.executable?.state !== 'present')
          throw new Error('Fixture lacks its installed native file');
        rmSync(before.executable.path);
        expect(
          existsSync(join(dirname(before.executable.path), 'package.json')),
        ).toBe(true);

        const observation = await current.probe();
        expectRefusal(observation, 'missing', target.tested);
        expect(observation.executable).toEqual({
          state: 'missing',
          package: fixture.claude.nativePackage,
          platform: process.platform,
          arch: process.arch,
        });
        expect(observation.diagnostic).toContain(fixture.claude.nativePackage);
        expect(observation.diagnostic).toContain(
          `${process.platform}-${process.arch}`,
        );
        expectManual(observation, current.global);
        expect(observation.diagnostic).toContain(hostPackage);
        expect(observation.diagnostic).toContain('missing native component');
        expectGroup(current.group(), members);
      });

      it(
        'requires the available manager to confirm the grouping syntax and original registry',
        { timeout: 150_000 },
        async () => {
          const members = { ...entry, ...companion };
          await current.install(members);
          const initial = await current.probe();
          expectRefusal(initial, 'missing');
          expect(initial.verdict.repair.guidance.kind, initial.diagnostic).toBe(
            'command',
          );

          // Keep the real group, shim and registry. Only the CLI's reported
          // version changes so a supported major can gain another minor.
          if (series === '11.2+' || series === '12.x') {
            const later = series === '12.x' ? '12.30.0' : '11.30.0';
            const next = await current.probeWithManagerVersion(later);
            expectRefusal(next, 'missing');
            expect(next.verdict.repair.guidance).toEqual(
              initial.verdict.repair.guidance,
            );
          }

          const observation = await current.probeWithManagerVersion('13.0.0');
          expectRefusal(observation, 'missing');
          expectManual(observation, current.global);
          expect(observation.diagnostic).toContain(
            'pnpm 13.0.0 could not verify its global grouping syntax',
          );

          const changedRegistry = await current.probeWithAnotherRegistry();
          expectRefusal(changedRegistry, 'missing');
          expectManual(changedRegistry, current.global);
          expect(changedRegistry.diagnostic).toContain(
            'could not verify the original group registry settings',
          );
          expectGroup(current.group(), members);
        },
      );

      it('requires manual repair when a companion was installed from a local tarball', async () => {
        await current.install(entry, `file:${fixture.companionTarball}`);
        const group = current.group();
        expect(readManifest(group).dependencies?.[companionPackage]).toMatch(
          /^file:/,
        );
        await current.checkBin(companionPackage);

        const observation = await current.probe();
        expectRefusal(observation, 'missing');
        expectManual(observation, current.global);
        expect(observation.diagnostic).toContain(
          `The installed source of ${companionPackage} could not be verified`,
        );
      });

      it('does not infer an owning entry from a physical path in the shared store', async () => {
        await current.install({ ...entry, ...companion });
        const launched = await current.probe();
        const physical = realpathSync(launched.installed);
        expect(physical).not.toContain(current.global);

        const observation = await current.probeWithoutEntry(physical);
        expectRefusal(observation, 'missing');
        expectManual(observation, current.root);
        expect(observation.diagnostic).toContain('shared pnpm store');
        expect(observation.diagnostic).toContain(
          'global entry and SDKs together',
        );
      });

      it('rejects ownership by a running entry that does not depend on this Cligent', async () => {
        await current.install({ ...entry, ...companion });
        await current.install(decoy);
        expectGroup(current.group(decoyPackage), decoy);
        const owner = await current.probe();
        expect(owner.verdict.repair.guidance.kind, owner.diagnostic).toBe(
          'command',
        );

        const observation = await current.probeFromOtherGroup(owner.installed);
        expect(observation.installed).toBe(owner.installed);
        expectRefusal(observation, 'missing');
        expectManual(observation, current.global);
        expect(observation.diagnostic).toContain(
          'The active installation group could not be established',
        );
      });

      it('targets the separate npm project loaded by a pnpm global entry', async () => {
        await current.install(decoy);
        const decoyGroup = current.group(decoyPackage);
        const cligent = await current.installProject();
        const before = readManifest(current.project);
        const observation = await current.probeFromOtherGroup(cligent);
        expectRefusal(observation, 'missing');
        const { guidance } = observation.verdict.repair;
        expect(guidance, observation.diagnostic).toMatchObject({
          kind: 'command',
          location: current.project,
        });
        if (guidance.kind !== 'command')
          throw new Error(observation.diagnostic);
        expect(guidance.commands).toHaveLength(1);
        expect(guidance.commands[0]).toMatch(
          /^npm install --global=false --location=project --prefix /,
        );
        expect(observation.diagnostic).toContain(guidance.commands[0]);
        await current.runProjectRepair(guidance.commands);

        expect(readManifest(current.project)).toEqual({
          ...before,
          dependencies: {
            ...before.dependencies,
            [target.package]: `>=${target.tested}`,
          },
        });
        expect(current.group(decoyPackage)).toBe(decoyGroup);
        expectGroup(decoyGroup, decoy);
        await current.checkBin(decoyPackage);
        const ready = await current.probeFromOtherGroup(cligent);
        expect(ready.available).toBe(true);
        expect(ready.verdict).toMatchObject({
          state: 'satisfied',
          installed: target.tested,
          resolvedFrom: join(current.project, 'node_modules'),
          repair: { guidance: { kind: 'none', reason: 'ready' } },
        });
        expect(ready.executable).toMatchObject({ state: 'present' });
      });
    },
  );
}
