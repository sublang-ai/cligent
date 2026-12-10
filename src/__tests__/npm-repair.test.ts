// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { cp } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { codexExecutableCandidate } from '../adapters/codex-executable.js';
import {
  AGENT_RUNTIME_TARGETS,
  type RuntimeTarget,
} from '../runtime-targets.js';
import type { RuntimeReadinessState } from '../runtime-version.js';
import {
  cligentPackage,
  companionPackage,
  createNpmRepairFixture,
  fixturePackageVersion,
  hostPackage,
  hostWithSdkVersion,
  type NpmRepairManifest,
} from './fixtures/npm-repair.js';

const target = AGENT_RUNTIME_TARGETS.claude[0]!;
const sdk = target.package;
const tested = target.tested;
const floor = target.supportedFrom;
const ready = { kind: 'none', reason: 'ready' };
const companion = { [companionPackage]: fixturePackageVersion };
const windows = process.platform === 'win32';

type Fixture = Awaited<ReturnType<typeof createNpmRepairFixture>>;
type RepairCase = Awaited<ReturnType<Fixture['createCase']>>;
type Observation = Awaited<ReturnType<RepairCase['probe']>>;
type Declaration = 'dependencies' | 'devDependencies' | 'optionalDependencies';
type Lock = { packages: Record<string, NpmRepairManifest> };
type Command = 'install' | 'ci' | 'update';

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path: string, value: object): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function packageManifest(root: string): string {
  return join(root, 'package.json');
}

function packageSnapshot(...roots: string[]): () => void {
  const snapshots = roots.map((root) => {
    const path = packageManifest(root);
    return { path, before: readFileSync(path, 'utf8') };
  });
  return () => {
    for (const { path, before } of snapshots)
      expect(readFileSync(path, 'utf8'), path).toBe(before);
  };
}

function expectRefusal(
  observation: Observation,
  state: RuntimeReadinessState,
  installed?: string,
  resolvedFrom?: string,
  runtime: RuntimeTarget = target,
): void {
  expect(observation.available).toBe(false);
  expect(observation.verdict.target).toEqual(runtime);
  expect(observation.verdict.state).toBe(state);
  expect(observation.verdict.installed).toBe(installed);
  expect(observation.verdict.resolvedFrom).toBe(resolvedFrom);
  expect(observation.verdict.repair.spec).toBe(runtime.repairSpec);
  expect(observation.verdict.repair.steps).toEqual(runtime.steps ?? []);
  expect(observation.diagnostic).toContain(runtime.package);
  expect(observation.runError).toBe(`Error: ${observation.diagnostic}`);
  expect(observation.callsDuringRun).toEqual([]);
}

function expectCommands(
  observation: Observation,
  location: string,
  verbs: Command[],
  options: { global?: boolean; dev?: boolean } = {},
): readonly string[] {
  const { guidance } = observation.verdict.repair;
  expect(guidance).toMatchObject({ kind: 'command', location });
  if (guidance.kind !== 'command') throw new Error(observation.diagnostic);

  expect(guidance.commands).toHaveLength(verbs.length);
  for (const [i, verb] of verbs.entries()) {
    const command = guidance.commands[i]!;
    if (windows) {
      expect(command).toMatch(
        new RegExp(`^& '.+\\\\node\\.exe' '.+\\\\npm-cli\\.js' ${verb} `, 'i'),
      );
    } else {
      expect(command.startsWith(`npm ${verb} `)).toBe(true);
    }
    expect(command).toContain('--prefix');
    expect(command).toContain('--include=optional');
    if (options.global) {
      expect(command).toContain(' -g ');
    } else {
      expect(command).toContain('--global=false');
      expect(command).toContain('--location=project');
    }
    if (options.dev) expect(command).toContain('--include=dev');
    expect(observation.diagnostic).toContain(command);
  }
  return guidance.commands;
}

describe(
  'installed npm runtime repairs (engine-140 / engine-141)',
  { timeout: 45_000 },
  () => {
    let fixture: Fixture;
    let current: RepairCase;

    beforeAll(async () => {
      fixture = await createNpmRepairFixture();
    }, 90_000);
    afterAll(async () => fixture?.close());
    beforeEach(async () => {
      current = await fixture.createCase();
    });
    afterEach(async () => current?.close());

    const projectTree = () => join(current.project, 'node_modules');
    const projectManifest = () => packageManifest(current.project);
    const projectLock = () => join(current.project, 'package-lock.json');
    const globalTree = () =>
      process.platform === 'win32'
        ? join(current.prefix, 'node_modules')
        : join(current.prefix, 'lib', 'node_modules');

    async function runRepair(
      commands: readonly string[],
      global = false,
    ): Promise<void> {
      await current.run(commands, { global });
      for (const directory of [
        current.cwd,
        current.decoyPrefix,
        global ? current.project : current.prefix,
      ])
        expect(readdirSync(directory), directory).toEqual([]);
    }

    function expectLock(
      version: string,
      field: Declaration,
      declaration: string,
    ): void {
      const { packages } = readJson<Lock>(projectLock());
      expect(packages['']?.[field]).toMatchObject({ [sdk]: declaration });
      expect(packages[`node_modules/${sdk}`]).toMatchObject({ version });
      expect(
        Object.entries(packages).some(
          ([key, entry]) =>
            entry.version === version &&
            (key === `node_modules/${fixture.claude.nativePackage}` ||
              key.endsWith(`/node_modules/${fixture.claude.nativePackage}`)),
        ),
      ).toBe(true);
    }

    async function expectReady(
      cligent: string,
      version: string,
      resolvedFrom: string,
      agent: 'claude' | 'codex' = 'claude',
    ): Promise<string> {
      const observation = await current.probe(cligent, { agent });
      expect(observation.available).toBe(true);
      expect(observation.verdict).toMatchObject({
        state: 'satisfied',
        installed: version,
        resolvedFrom,
      });
      expect(observation.verdict.repair.guidance).toEqual(ready);
      expect(observation.executable).toMatchObject({ state: 'present' });
      const executable = observation.executable;
      if (executable?.state !== 'present')
        throw new Error(
          'The repaired SDK did not resolve its native executable',
        );
      expect(existsSync(executable.path)).toBe(true);
      const name = AGENT_RUNTIME_TARGETS[agent][0]!.package;
      expect(
        readJson<NpmRepairManifest>(packageManifest(join(resolvedFrom, name))),
      ).toMatchObject({
        name,
        version,
      });
      return executable.path;
    }

    async function removeNative(
      cligent: string,
      version: string,
      resolvedFrom: string,
    ): Promise<string> {
      const executable = await expectReady(cligent, version, resolvedFrom);
      const manifest = packageManifest(dirname(executable));
      expect(readJson<NpmRepairManifest>(manifest).name).toBe(
        fixture.claude.nativePackage,
      );
      rmSync(executable);
      expect(existsSync(manifest)).toBe(true);
      return executable;
    }

    function expectNativeFault(observation: Observation): void {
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
    }

    it('adds an open production declaration at the physical root of a nested npm host', async () => {
      if (windows) {
        current.close();
        current = fixture.createCase({ batchNpm: true });
      }
      const cligent = await current.installProject(
        { dependencies: companion },
        { nested: true },
      );
      const tree = projectTree();
      const host = join(tree, hostPackage);
      expect(cligent).toBe(join(host, 'node_modules', cligentPackage));
      const preserved = packageSnapshot(
        cligent,
        host,
        join(tree, companionPackage),
      );
      const before = readJson<NpmRepairManifest>(projectManifest());

      const missing = await current.probe(cligent);
      expectRefusal(missing, 'missing');
      expect(missing.executable).toEqual({ state: 'no-sdk' });
      expect(missing.diagnostic).toContain(`The repair targets ${tree}.`);
      const commands = expectCommands(missing, current.project, ['install']);
      if (windows) {
        const bin = current.npmBin!;
        expect(existsSync(join(bin, 'npm.cmd'))).toBe(true);
        expect(existsSync(join(bin, 'npm.ps1'))).toBe(false);
        expect(commands[0]).toContain(
          `'${join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js')}'`,
        );
      }
      expect(commands[0]).toContain('--save-prod');
      expect(commands[0]).toContain('--save-exact=false');
      expect(commands[0]).toContain('--save-prefix');
      expect(commands[0]).toContain(target.repairSpec);
      await runRepair(commands);

      expect(readJson<NpmRepairManifest>(projectManifest())).toEqual({
        ...before,
        dependencies: { ...before.dependencies, [sdk]: `>=${tested}` },
      });
      expectLock(tested, 'dependencies', `>=${tested}`);
      preserved();
      await expectReady(cligent, tested, tree);
    });

    it.each(['missing SDK', 'missing native file'] as const)(
      'repairs a global npm host with a %s in the physical prefix',
      async (fault) => {
        const native = fault === 'missing native file';
        const cligent = await current.installGlobal({
          nested: true,
          specs: [
            `${companionPackage}@${fixturePackageVersion}`,
            ...(native ? [target.repairSpec] : []),
          ],
        });
        const tree = globalTree();
        const host = join(tree, hostPackage);
        expect(cligent).toBe(join(host, 'node_modules', cligentPackage));
        const preserved = packageSnapshot(
          cligent,
          host,
          join(tree, companionPackage),
        );
        const removed = native
          ? await removeNative(cligent, tested, tree)
          : undefined;
        writeJson(packageManifest(current.root), {
          name: 'fixture-unrelated-workspace',
          workspaces: ['packages/*'],
        });
        const preserveWorkspace = packageSnapshot(current.root);

        const missing = await current.probe(cligent, { global: true });
        expectRefusal(
          missing,
          'missing',
          native ? tested : undefined,
          native ? tree : undefined,
        );
        if (native) expectNativeFault(missing);
        expect(missing.diagnostic).toContain(`The repair targets ${tree}.`);
        const commands = expectCommands(missing, current.prefix, ['install'], {
          global: true,
        });
        expect(commands[0]).toContain(target.repairSpec);
        await runRepair(commands, true);

        preserved();
        preserveWorkspace();
        expect(existsSync(packageManifest(current.prefix))).toBe(false);
        const executable = await expectReady(cligent, tested, tree);
        if (removed) expect(executable).toBe(removed);
      },
    );

    it.each([1, 3] as const)(
      'restores a native file and the compatible wildcard selection from lockfile v%i',
      async (lockfileVersion) => {
        const cligent = await current.installProject({
          dependencies: { ...companion, [sdk]: floor },
        });
        const tree = projectTree();
        // Keep npm's valid locked selection while making the project range open.
        const project = readJson<NpmRepairManifest>(projectManifest());
        project.dependencies![sdk] = '*';
        const lock = readJson<Lock>(projectLock());
        lock.packages['']!.dependencies![sdk] = '*';
        writeJson(projectManifest(), project);
        writeJson(projectLock(), lock);
        expectLock(floor, 'dependencies', '*');
        if (lockfileVersion === 1) {
          await current.npm([
            'install',
            '--package-lock-only',
            '--lockfile-version=1',
          ]);
          const legacy = readJson<unknown>(projectLock());
          const { nativePackage } = fixture.claude;
          expect(legacy).not.toHaveProperty('packages');
          expect(legacy).toMatchObject({
            lockfileVersion,
            dependencies: {
              [sdk]: { version: floor, requires: { [nativePackage]: floor } },
              [nativePackage]: { version: floor },
            },
          });
          expect(readJson<NpmRepairManifest>(projectManifest())).toEqual(
            project,
          );
        }
        const beforeLock = readFileSync(projectLock(), 'utf8');
        const preserved = packageSnapshot(
          current.project,
          cligent,
          join(tree, companionPackage),
        );
        const removed = await removeNative(cligent, floor, tree);

        const missing = await current.probe(cligent);
        expectRefusal(missing, 'missing', floor, tree);
        expectNativeFault(missing);
        expect(missing.verdict.repair.guidance).toMatchObject({
          destinationTree: tree,
        });
        await runRepair(expectCommands(missing, current.project, ['ci']));

        preserved();
        expect(readFileSync(projectLock(), 'utf8')).toBe(beforeLock);
        await expect(expectReady(cligent, floor, tree)).resolves.toBe(removed);
      },
    );

    it('updates a below-floor lock without widening or rewriting overlapping project declarations', async () => {
      const older = fixture.claude.belowFloor;
      const cligent = await current.installProject(
        { dependencies: { ...companion, [sdk]: older } },
        { args: ['--legacy-peer-deps'] },
      );
      const tree = projectTree();
      // npm gives optionalDependencies precedence over the duplicate production
      // entry. The locked old version remains a valid selection for that range.
      const project = readJson<NpmRepairManifest>(projectManifest());
      project.optionalDependencies = { [sdk]: '*' };
      const lock = readJson<Lock>(projectLock());
      lock.packages['']!.optionalDependencies = { [sdk]: '*' };
      writeJson(projectManifest(), project);
      writeJson(projectLock(), lock);
      expectLock(older, 'optionalDependencies', '*');
      const preserved = packageSnapshot(
        current.project,
        cligent,
        join(tree, companionPackage),
      );

      const unsupported = await current.probe(cligent);
      expectRefusal(unsupported, 'unsupported', older, tree);
      expect(unsupported.diagnostic).toContain(floor);
      const commands = expectCommands(unsupported, current.project, ['update']);
      expect(commands[0]).toContain('--save=false');
      expect(commands[0]).toContain('--package-lock=true');
      expect(commands[0]).toContain(sdk);
      await runRepair(commands);

      preserved();
      expectLock(tested, 'optionalDependencies', '*');
      await expectReady(cligent, tested, tree);
    });

    it('creates a lock for a development pin before restoring a missing native file', async () => {
      const cligent = await current.installProject({
        dependencies: companion,
        devDependencies: { [sdk]: floor },
      });
      const tree = projectTree();
      const preserved = packageSnapshot(
        current.project,
        cligent,
        join(tree, companionPackage),
      );
      const removed = await removeNative(cligent, floor, tree);
      rmSync(projectLock());

      const missing = await current.probe(cligent);
      expectRefusal(missing, 'missing', floor, tree);
      expectNativeFault(missing);
      const commands = expectCommands(
        missing,
        current.project,
        ['update', 'ci'],
        { dev: true },
      );
      expect(commands[0]).toContain('--save=false');
      expect(commands[0]).toContain('--package-lock=true');
      expect(commands[0]).toContain(sdk);
      await runRepair(commands);

      preserved();
      expectLock(floor, 'devDependencies', floor);
      await expect(expectReady(cligent, floor, tree)).resolves.toBe(removed);
    });

    it('updates a lock missing the nested Cligent before restoring native files', async () => {
      const cligent = await current.installProject(
        { dependencies: { ...companion, [sdk]: floor } },
        { nested: true },
      );
      const tree = projectTree();
      const host = join(tree, hostPackage);
      const preserved = packageSnapshot(
        current.project,
        host,
        cligent,
        join(tree, companionPackage),
      );
      const removed = await removeNative(cligent, floor, tree);
      const entry = `node_modules/${hostPackage}/node_modules/${cligentPackage}`;
      const lock = readJson<Lock>(projectLock());
      expect(lock.packages[entry]).toBeDefined();
      delete lock.packages[entry];
      writeJson(projectLock(), lock);

      const missing = await current.probe(cligent);
      expectRefusal(missing, 'missing', floor, tree);
      expectNativeFault(missing);
      await runRepair(
        expectCommands(missing, current.project, ['update', 'ci']),
      );

      preserved();
      const { packages } = readJson<Lock>(projectLock());
      expect(packages[entry]).toBeDefined();
      expectLock(floor, 'dependencies', floor);
      expect(
        readJson<NpmRepairManifest>(packageManifest(join(tree, sdk))),
      ).toMatchObject({ name: sdk, version: floor });
      expect(existsSync(removed)).toBe(true);

      // npm can resolve Cligent's optional peer into the rebuilt nested tree.
      const peer = packages[`node_modules/${hostPackage}/node_modules/${sdk}`];
      if (!peer) {
        await expect(expectReady(cligent, floor, tree)).resolves.toBe(removed);
        return;
      }
      expect(peer).toMatchObject({
        version: tested,
        peer: true,
        optional: true,
      });
      const nativePath = await expectReady(
        cligent,
        tested,
        join(host, 'node_modules'),
      );
      const native = dirname(nativePath);
      expect(
        readJson<NpmRepairManifest>(packageManifest(native)),
      ).toMatchObject({
        name: fixture.claude.nativePackage,
        version: tested,
      });
      const nativeEntry = relative(current.project, native)
        .split(sep)
        .join('/');
      expect(packages[nativeEntry]).toMatchObject({ version: tested });
    });

    it('declares a previously undeclared damaged SDK and cleans the resulting project install', async () => {
      const cligent = await current.installProject({ dependencies: companion });
      const tree = projectTree();
      const before = readJson<NpmRepairManifest>(projectManifest());
      const preserved = packageSnapshot(cligent, join(tree, companionPackage));
      await current.npm(
        ['install', '--save=false', target.repairSpec],
        current.project,
      );
      expect(readJson<NpmRepairManifest>(projectManifest())).toEqual(before);
      const removed = await removeNative(cligent, tested, tree);

      const missing = await current.probe(cligent);
      expectRefusal(missing, 'missing', tested, tree);
      expectNativeFault(missing);
      const commands = expectCommands(missing, current.project, [
        'install',
        'ci',
      ]);
      expect(commands[0]).toContain('--save-prod');
      expect(commands[0]).toContain('--package-lock=true');
      expect(commands[0]).toContain(target.repairSpec);
      await runRepair(commands);

      preserved();
      expect(readJson<NpmRepairManifest>(projectManifest())).toEqual({
        ...before,
        dependencies: { ...before.dependencies, [sdk]: `>=${tested}` },
      });
      expectLock(tested, 'dependencies', `>=${tested}`);
      await expect(expectReady(cligent, tested, tree)).resolves.toBe(removed);
    });

    it
      .skipIf(!codexExecutableCandidate())
      .each(['launcher entry', 'platform binary'] as const)(
      'restores the Codex SDK-owned %s from the existing lock',
      async (component) => {
        const codex = AGENT_RUNTIME_TARGETS.codex[0]!;
        const platform = codexExecutableCandidate()!;
        const cligent = await current.installProject({
          dependencies: { ...companion, [codex.package]: codex.tested },
        });
        const tree = projectTree();
        const launcher = join(tree, codex.bundles!);
        const entry = join(launcher, 'bin', 'codex.js');
        const platformPackage = join(tree, platform.package);
        const native = await expectReady(cligent, codex.tested, tree, 'codex');
        expect(native).toBe(join(platformPackage, platform.file));
        const platformVersion = `${codex.tested}${platform.package.slice(codex.bundles!.length)}`;
        expect(
          readJson<Lock>(projectLock()).packages[
            `node_modules/${platform.package}`
          ],
        ).toMatchObject({ name: codex.bundles, version: platformVersion });
        const preserved = packageSnapshot(
          current.project,
          cligent,
          launcher,
          platformPackage,
          join(tree, companionPackage),
        );
        const beforeLock = readFileSync(projectLock(), 'utf8');
        const damagedEntry = component === 'launcher entry';
        const damaged = damagedEntry ? entry : native;
        rmSync(damaged);

        const missing = await current.probe(cligent, { agent: 'codex' });
        expectRefusal(missing, 'missing', codex.tested, tree, codex);
        expect(missing.executable).toEqual({
          state: 'missing',
          package: damagedEntry ? codex.bundles : platform.package,
          platform: process.platform,
          arch: process.arch,
        });
        expect(missing.diagnostic).toContain(
          damagedEntry ? `${codex.bundles}/bin/codex.js` : platform.package,
        );
        expect(missing.diagnostic).toContain(
          `${process.platform}-${process.arch}`,
        );
        expect(missing.verdict.repair.guidance).toMatchObject({
          destinationTree: tree,
        });
        if (damagedEntry) {
          expect(missing.runCode).toBe('MODULE_NOT_FOUND');
          expect(missing.runCauseCode).toBe('MODULE_NOT_FOUND');
          expect(missing.diagnostic).toContain(
            `owned by the '${codex.package}' peer dependency`,
          );
          expect(missing.diagnostic).toContain(
            `loader-resolved ${codex.package}`,
          );
          expect(missing.diagnostic).toContain(
            `search-path ${codex.package} manifest`,
          );
          expect(missing.diagnostic).toContain('cligent module scope:');
          expect(missing.diagnostic).not.toContain('optional platform package');
        }
        await runRepair(expectCommands(missing, current.project, ['ci']));

        preserved();
        expect(readFileSync(projectLock(), 'utf8')).toBe(beforeLock);
        expect(existsSync(damaged)).toBe(true);
        await expect(
          expectReady(cligent, codex.tested, tree, 'codex'),
        ).resolves.toBe(native);
      },
    );

    it.skipIf(!codexExecutableCandidate())(
      'identifies the owner of a broken Codex entry in a nearer host tree',
      async () => {
        const codex = AGENT_RUNTIME_TARGETS.codex[0]!;
        const launcher = codex.bundles!;
        const cligent = await current.installProject(
          { dependencies: { [codex.package]: codex.tested } },
          { nested: true },
        );
        const tree = projectTree();
        const host = join(tree, hostPackage);
        const nearerTree = join(host, 'node_modules');
        const native = await expectReady(cligent, codex.tested, tree, 'codex');

        const sdkRoot = join(tree, codex.package);
        const privateSdk = join(nearerTree, codex.package);
        await cp(sdkRoot, privateSdk, { recursive: true });
        const privateLauncher = join(privateSdk, 'node_modules', launcher);
        writeJson(packageManifest(privateLauncher), {
          name: launcher,
          version: codex.tested,
          exports: { './package.json': './package.json' },
        });
        // The nearer launcher cannot resolve its CLI entry even though the
        // consuming project still has its own complete Codex SDK and native.
        expect(
          existsSync(
            join(sdkRoot, 'node_modules', launcher, 'bin', 'codex.js'),
          ),
        ).toBe(true);
        expect(existsSync(native)).toBe(true);

        const missing = await current.probe(cligent, { agent: 'codex' });
        expectRefusal(missing, 'missing', codex.tested, nearerTree, codex);
        expect(missing.executable).toEqual({
          state: 'missing',
          package: launcher,
          platform: process.platform,
          arch: process.arch,
        });
        expect(missing.runCode).toBe('MODULE_NOT_FOUND');
        expect(missing.diagnostic).toContain(`${launcher}/bin/codex.js`);
        expect(missing.diagnostic).toContain(
          `owned by the '${codex.package}' peer dependency`,
        );
        expect(missing.diagnostic).toContain(join(nearerTree, codex.package));
        expect(missing.diagnostic).not.toContain('optional platform package');
        expect(missing.verdict.repair.guidance).toEqual({
          kind: 'host',
          owner: hostPackage,
          path: host,
        });
        expect(missing.diagnostic).toContain(
          `Upgrade or reinstall ${hostPackage} at ${host} to supply a compatible ${codex.package} SDK.`,
        );
      },
    );

    it.each([
      'exact development pin',
      'root override',
      'optional peer alone',
    ] as const)(
      'names the constraining %s and leaves it for the project owner',
      async (constraint) => {
        const older = fixture.claude.belowFloor;
        const tree = projectTree();
        let cligent: string;
        let declaration: string;
        switch (constraint) {
          case 'exact development pin':
            cligent = await current.installProject(
              { devDependencies: { [sdk]: older } },
              { args: ['--legacy-peer-deps'] },
            );
            declaration = older;
            break;
          case 'root override': {
            cligent = await current.installProject({
              dependencies: { [sdk]: '*' },
            });
            const manifest = readJson<NpmRepairManifest>(projectManifest());
            manifest.overrides = { [sdk]: older };
            writeJson(projectManifest(), manifest);
            rmSync(join(tree, sdk), { recursive: true });
            declaration = 'overrides';
            break;
          }
          case 'optional peer alone':
            cligent = await current.installProject({
              peerDependencies: { [sdk]: '*' },
              peerDependenciesMeta: { [sdk]: { optional: true } },
            });
            declaration = '*';
            break;
        }
        const pinned = constraint === 'exact development pin';
        const observation = await current.probe(cligent);
        expectRefusal(
          observation,
          pinned ? 'unsupported' : 'missing',
          pinned ? older : undefined,
          pinned ? tree : undefined,
        );
        const { guidance } = observation.verdict.repair;
        expect(guidance).toMatchObject({
          kind: 'manual',
          location: current.project,
        });
        expect(guidance).not.toHaveProperty('commands');
        if (guidance.kind !== 'manual') throw new Error(observation.diagnostic);
        expect(guidance.instruction).toContain(sdk);
        expect(guidance.instruction).toContain(floor);
        expect(guidance.instruction).toContain(declaration);
        expect(observation.diagnostic).toContain(guidance.instruction);
      },
    );

    it.each(['private copy', 'nearer declaration'] as const)(
      'identifies the installed host that controls the SDK through its %s',
      async (reason) => {
        const privateCopy = reason === 'private copy';
        const cligent = await current.installProject(
          {
            dependencies: {
              [hostPackage]: hostWithSdkVersion,
              ...(privateCopy ? { [sdk]: tested } : {}),
            },
          },
          { nested: true, args: ['--legacy-peer-deps'] },
        );
        const tree = projectTree();
        const host = join(tree, hostPackage);
        const nearerTree = join(host, 'node_modules');
        expect(cligent).toBe(join(nearerTree, cligentPackage));
        const older = fixture.claude.belowFloor;
        const privateSdk = join(nearerTree, sdk);
        expect(
          readJson<NpmRepairManifest>(packageManifest(privateSdk)),
        ).toMatchObject({
          name: sdk,
          version: older,
        });
        if (privateCopy) {
          expect(
            readJson<NpmRepairManifest>(packageManifest(join(tree, sdk))),
          ).toMatchObject({
            name: sdk,
            version: tested,
          });
          // Isolate the private-copy rule from the installed host's declaration.
          const path = packageManifest(host);
          const manifest = readJson<NpmRepairManifest>(path);
          delete manifest.dependencies![sdk];
          writeJson(path, manifest);
        } else {
          rmSync(privateSdk, { recursive: true });
        }
        // Exercise ownership from the installed tree without a lockfile clue.
        rmSync(projectLock());

        const observation = await current.probe(cligent);
        expectRefusal(
          observation,
          privateCopy ? 'unsupported' : 'missing',
          privateCopy ? older : undefined,
          privateCopy ? nearerTree : undefined,
        );
        expect(observation.verdict.repair.guidance).toEqual({
          kind: 'host',
          owner: hostPackage,
          path: host,
        });
        expect(observation.diagnostic).toContain(hostPackage);
        expect(observation.diagnostic).toContain(host);
        expect(observation.diagnostic).toMatch(/upgrade|reinstall/i);
      },
    );

    it.each(['unmanaged installation', 'pnpm physical store'] as const)(
      'requires an owner-supplied SDK for a %s',
      async (layout) => {
        await current.installProject();
        const location = join(current.root, 'relocated');
        const managed = layout === 'pnpm physical store';
        const enclosing = managed
          ? join(location, 'node_modules', '.pnpm', 'cligent', 'node_modules')
          : join(location, 'node_modules');
        mkdirSync(dirname(enclosing), { recursive: true });
        if (managed) {
          writeJson(packageManifest(location), {
            name: 'fixture-pnpm-consumer',
            private: true,
            packageManager: 'pnpm@11.1.0',
            dependencies: { [cligentPackage]: '*' },
          });
        }
        renameSync(projectTree(), enclosing);
        const cligent = join(enclosing, cligentPackage);

        const observation = await current.probe(cligent);
        expectRefusal(observation, 'missing');
        const { guidance } = observation.verdict.repair;
        expect(guidance).toMatchObject({
          kind: 'manual',
          location: expect.any(String),
          instruction: expect.stringContaining(target.repairSpec),
        });
        expect(guidance).not.toHaveProperty('commands');
        if (guidance.kind !== 'manual') throw new Error(observation.diagnostic);
        expect(guidance.location).toContain(location);
        expect(observation.diagnostic).toContain(guidance.instruction);
        expect(observation.diagnostic).toContain(guidance.location);
      },
    );

    it.each(['root', 'hoisted', 'member', 're-included member'] as const)(
      'leaves an npm workspace %s repair to its owner',
      async (layout) => {
        const installed = await current.installProject();
        const { version } = readJson<NpmRepairManifest>(
          packageManifest(installed),
        );
        const dependencies = { [cligentPackage]: version! };
        const workspace = join(current.root, 'workspace');
        const reIncluded = layout === 're-included member';
        const local = layout === 'member' || reIncluded;
        const member = reIncluded
          ? join(workspace, 'packages', 'private', 'member')
          : join(workspace, 'packages', 'member');
        mkdirSync(dirname(member), { recursive: true });
        if (local) {
          renameSync(current.project, member);
        } else {
          mkdirSync(member);
          writeJson(packageManifest(member), {
            name: 'fixture-workspace-member',
            version: fixturePackageVersion,
            ...(layout === 'hoisted' ? { dependencies } : {}),
          });
        }
        writeJson(packageManifest(workspace), {
          name: 'fixture-workspace-root',
          version: fixturePackageVersion,
          private: true,
          workspaces: reIncluded
            ? {
                packages: [
                  'packages/**',
                  '!packages/private/**',
                  'packages/private/member',
                ],
              }
            : ['packages/*'],
          ...(layout === 'root' ? { dependencies } : {}),
        });
        if (!local) await current.npm(['install'], workspace);
        writeFileSync(
          join(workspace, '.npmrc'),
          'global=true\nlocation=global\n',
        );

        const cligent = join(
          local ? member : workspace,
          'node_modules',
          cligentPackage,
        );
        expect(existsSync(packageManifest(cligent))).toBe(true);
        const observation = await current.probe(cligent);
        expectRefusal(observation, 'missing');
        expect(observation.verdict.repair.guidance).toMatchObject({
          kind: 'manual',
          location: workspace,
          instruction: expect.stringContaining(target.repairSpec),
        });
        expect(observation.verdict.repair.guidance).not.toHaveProperty(
          'commands',
        );
        expect(observation.diagnostic).toContain(cligent);
      },
    );

    it.each([
      'outside the workspace glob',
      'excluded by the workspace glob',
    ] as const)('repairs an independent npm project %s', async (layout) => {
      await current.installProject();
      const excluded = layout === 'excluded by the workspace glob';
      const workspace = join(current.root, 'workspace');
      const member = join(workspace, 'packages', 'member');
      const project = excluded
        ? member
        : join(workspace, 'examples', 'project');
      mkdirSync(dirname(project), { recursive: true });
      renameSync(current.project, project);
      if (!excluded) {
        mkdirSync(member, { recursive: true });
        writeJson(packageManifest(member), {
          name: 'fixture-workspace-member',
          version: fixturePackageVersion,
        });
      }
      const rootManifest = {
        name: 'fixture-workspace-root',
        version: fixturePackageVersion,
        private: true,
        workspaces: ['packages/*'],
      };
      const workspaceManifest = packageManifest(workspace);
      writeJson(workspaceManifest, rootManifest);
      await current.npm(['install', '--package-lock-only'], workspace);
      const workspaceLock = join(workspace, 'package-lock.json');
      if (excluded) {
        expect(readJson<Lock>(workspaceLock).packages).toHaveProperty(
          'packages/member',
        );
        writeJson(workspaceManifest, {
          ...rootManifest,
          workspaces: ['packages/*', '!packages/member'],
        });
      }
      const preserved = packageSnapshot(workspace);
      const lockBefore = readFileSync(workspaceLock, 'utf8');
      const tree = join(project, 'node_modules');
      const cligent = join(tree, cligentPackage);
      const before = readJson<NpmRepairManifest>(packageManifest(project));

      const missing = await current.probe(cligent);
      expectRefusal(missing, 'missing');
      expect(missing.verdict.repair.guidance).toMatchObject({
        destinationTree: tree,
      });
      await runRepair(expectCommands(missing, project, ['install']));

      expect(readJson<NpmRepairManifest>(packageManifest(project))).toEqual({
        ...before,
        dependencies: { ...before.dependencies, [sdk]: `>=${tested}` },
      });
      preserved();
      expect(readFileSync(workspaceLock, 'utf8')).toBe(lockBefore);
      await expectReady(cligent, tested, tree);
    });

    it('identifies the app that owns Cligent inside a packaged resource', async () => {
      await current.installProject();
      const app = join(current.root, 'app.asar');
      const owner = 'Repair Fixture Desktop';
      const enclosing = join(app, 'node_modules');
      mkdirSync(app);
      writeJson(packageManifest(app), {
        name: 'repair-fixture-desktop',
        productName: owner,
      });
      renameSync(projectTree(), enclosing);

      const observation = await current.probe(join(enclosing, cligentPackage));
      expectRefusal(observation, 'missing');
      expect(observation.verdict.repair.guidance).toEqual({
        kind: 'host',
        owner,
        path: app,
      });
      expect(observation.diagnostic).toContain(owner);
      expect(observation.diagnostic).toContain(app);
      expect(observation.diagnostic).toMatch(/upgrade|reinstall/i);
    });
  },
);
