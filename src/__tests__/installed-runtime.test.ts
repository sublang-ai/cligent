// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AGENT_RUNTIME_TARGETS,
  type AgentRuntimeName,
} from '../runtime-targets.js';
import { claudeExecutableCandidates } from '../adapters/claude-executable.js';
import { codexExecutableCandidate } from '../adapters/codex-executable.js';
import {
  packageManagerCommand,
  packageManagerInvocation,
} from '../npm-repair-command.js';
import type {
  AgentRuntimeReadiness,
  RuntimeReadinessState,
} from '../runtime-version.js';

type Stage = {
  probeExecutable?: boolean;
  write?: Record<string, string>;
  remove?: string[];
  checkRun?: boolean;
  checkDiscovery?: boolean;
};

type Observation = {
  verdict: AgentRuntimeReadiness;
  diagnostic: string;
  available: boolean;
  discovery?: { status: string; reason?: string };
  executable?: { state: string };
  versionBeforeLoad?: string;
  versionAfterLoad?: string;
  state: RuntimeReadinessState;
  installed?: string;
  resolvedFrom?: string;
  error?: string;
  loadCause?: string;
  runError?: string;
  callsDuringRun: string[];
  used?: { sdk: string; authority?: string };
  imports: string[];
};

const repo = fileURLToPath(new URL('../..', import.meta.url));
const probeSource = fileURLToPath(
  new URL('./fixtures/installed-runtime-probe.mjs', import.meta.url),
);
const cligent = join('node_modules', '@sublang', 'cligent');
const nodeModules = 'node_modules';
const commonJsOnly = 'commonjs-only';
const codexAuthority = '@openai/codex';
const belowFloor = '0.0.1';
const requiredNode = '^999.0.0 || ~998.1.0';
const importFailure = 'fixture SDK cannot evaluate on this Node';

const sources: Record<AgentRuntimeName, string> = {
  claude: `export function query() {
    globalThis.fixtureSdkCalls.push(marker);
    if (globalThis.fixtureDirectRun) throw new Error('fixture reached the SDK');
    return (async function* () { yield { marker }; })();
  }`,
  codex: `export class Codex {
    marker = marker;
    constructor() {
      globalThis.fixtureSdkCalls.push(marker);
    if (globalThis.fixtureDirectRun) throw new Error('fixture reached the SDK');
    }
    async launcherMarker() {
      return (await import('@openai/codex/bin/codex.js')).marker;
    }
  }`,
  opencode: `export function createOpencodeClient() {
    globalThis.fixtureSdkCalls.push(marker);
    if (globalThis.fixtureDirectRun) throw new Error('fixture reached the SDK');
    globalThis.fixtureOpenCodeClient = marker;
    return {
      session: { create() {}, prompt() {} },
      event: { subscribe() {} },
    };
  }`,
};

function sdkFiles(
  agent: AgentRuntimeName,
  version: string,
  marker: string,
  options: {
    tree?: string;
    authorityVersion?: string;
    excludedNode?: boolean;
  } = {},
): Record<string, string> {
  const sdk = join(
    options.tree ?? nodeModules,
    AGENT_RUNTIME_TARGETS[agent][0]!.package,
  );
  return {
    [join(sdk, 'package.json')]: JSON.stringify({
      name: AGENT_RUNTIME_TARGETS[agent][0]!.package,
      version,
      type: 'module',
      exports:
        agent === 'opencode'
          ? { './v2': { import: './entry.js' } }
          : { '.': { import: './entry.js' } },
      engines: { node: options.excludedNode ? requiredNode : '>=18.3.0' },
      ...(agent === 'codex'
        ? {
            dependencies: {
              [codexAuthority]: options.authorityVersion ?? version,
            },
          }
        : {}),
    }),
    ...(agent === 'claude'
      ? {
          [join(options.tree ?? nodeModules, claudeExecutableCandidates()[0]!)]:
            'fixture',
        }
      : {}),
    [join(sdk, 'entry.js')]: `const marker = ${JSON.stringify(marker)};
globalThis.fixtureSdkImports.push(marker);
${options.excludedNode ? `throw new Error(${JSON.stringify(importFailure)});` : ''}
${sources[agent]}
`,
  };
}

const codexSdk = join(nodeModules, AGENT_RUNTIME_TARGETS.codex[0]!.package);
const codexNested = join(codexSdk, nodeModules, codexAuthority);

function codexAuthorityFiles(
  version: string,
  marker: string,
  path = codexNested,
): Record<string, string> {
  return {
    [join(path, 'package.json')]: JSON.stringify({
      name: codexAuthority,
      version,
      type: 'module',
      bin: { codex: './bin/codex.js' },
    }),
    [join(path, codexExecutableCandidate()!.file)]: 'fixture',
    [join(path, 'bin', 'codex.js')]:
      `export const marker = ${JSON.stringify(marker)};`,
  };
}

function runtimeFiles(
  agent: AgentRuntimeName,
  version: string,
  marker: string,
  excludedNode = false,
): Record<string, string> {
  return {
    ...sdkFiles(agent, version, marker, { excludedNode }),
    ...(agent === 'codex' ? codexAuthorityFiles(version, marker) : {}),
  };
}

const packageMarkers = ['file', 'dangling link'] as const;

function writePackageMarker(
  project: string,
  location: string,
  marker: (typeof packageMarkers)[number],
): void {
  const path = join(project, location);
  mkdirSync(dirname(path), { recursive: true });
  if (marker === 'file') {
    writeFileSync(path, 'This is not an installed package.');
  } else {
    symlinkSync(join(project, 'absent-package'), path, 'junction');
  }
}

function observe(
  project: string,
  agent: AgentRuntimeName,
  ...stages: Stage[]
): Observation[] {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [join(project, 'probe.mjs'), agent, JSON.stringify(stages)],
      {
        cwd: project,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_OPTIONS: '',
          NODE_PATH: join(project, commonJsOnly),
        },
        timeout: 15_000,
      },
    ),
  );
}

function nextVersion(version: string): string {
  return version.replace(/\d+$/, (patch) => String(Number(patch) + 1));
}

function relocateSdkLoader(project: string): string {
  const adapters = join(project, cligent, 'dist', 'adapters');
  const loader = join(adapters, 'sdk-imports.js');
  const relocated = join(adapters, 'sdk-imports.bundle.js');
  writeFileSync(relocated, readFileSync(loader));
  rmSync(loader);
  for (const name of ['claude-code.js', 'codex.js', 'opencode.js']) {
    const file = join(adapters, name);
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace(
        './sdk-imports.js',
        './sdk-imports.bundle.js',
      ),
    );
  }
  return relocated;
}

function expectVersion(
  observation: Observation,
  version: string,
  state: RuntimeReadinessState,
  resolvedFrom: string,
): void {
  expect(observation).toMatchObject({
    available: state === 'satisfied' || state === 'untested',
    versionBeforeLoad: version,
    versionAfterLoad: version,
    installed: version,
    state,
    resolvedFrom,
  });
}

function expectRestart(
  observation: Observation,
  originalVersion: string,
): void {
  expect(observation.verdict.repair.guidance).toEqual({
    kind: 'none',
    reason: 'restart',
  });
  expect(observation.runError).toBe(`Error: ${observation.diagnostic}`);
  expect(observation.error).toMatch(/restart/i);
  expect(observation.used).toBeUndefined();
  expect(observation.runError).toMatch(/restart/i);
  expect(observation.runError).toContain(originalVersion);
  expect(observation.callsDuringRun).toEqual([]);
}

describe(
  'installed SDK loader in a long-lived Node process',
  { timeout: 35_000 },
  () => {
    let scratch: string;
    let staged: string;
    let currentProject: string | undefined;

    beforeAll(() => {
      scratch = realpathSync(
        mkdtempSync(join(tmpdir(), 'cligent-installed-runtime-')),
      );
      staged = join(scratch, 'staged');
      mkdirSync(staged);
      cpSync(join(repo, 'dist'), join(staged, 'dist'), { recursive: true });
      cpSync(join(repo, 'package.json'), join(staged, 'package.json'));
      // Only share non-SDK dependencies needed by the public entry point.
      for (const name of ['semver', 'smol-toml', 'yaml']) {
        cpSync(
          join(repo, nodeModules, name),
          join(scratch, nodeModules, name),
          {
            dereference: true,
            recursive: true,
          },
        );
      }
    }, 60_000);

    afterAll(() => {
      if (scratch) rmSync(scratch, { force: true, recursive: true });
    });

    afterEach(() => {
      if (!currentProject) return;
      rmSync(currentProject, { force: true, recursive: true });
      currentProject = undefined;
    });

    function installCligent(): string {
      const project = mkdtempSync(join(scratch, 'consumer-'));
      currentProject = project;
      cpSync(staged, join(project, cligent), { recursive: true });
      cpSync(probeSource, join(project, 'probe.mjs'));
      return project;
    }

    describe('missing packages and SDK probe failures (engine-118)', () => {
      const target = AGENT_RUNTIME_TARGETS.opencode[0]!;
      const commonJsDecoy = {
        [join(commonJsOnly, target.package, 'v2.js')]: 'module.exports = {};',
      };

      function installProject(): string {
        const project = installCligent();
        writeFileSync(
          join(project, 'package.json'),
          JSON.stringify({
            name: 'fixture-project',
            dependencies: { '@sublang/cligent': '*' },
          }),
        );
        return project;
      }

      it.each(['shipped', 'relocated'] as const)(
        'reports a missing direct package from the %s loader as absent',
        (layout) => {
          const project = installProject();
          if (layout === 'relocated') relocateSdkLoader(project);
          const [result] = observe(project, 'opencode', { checkRun: true });
          expect(result).toMatchObject({ state: 'missing', available: false });
          expect(result!.installed).toBeUndefined();
          expect(result!.diagnostic).toContain(
            `${target.package} is not installed`,
          );
          expect(result!.diagnostic).toContain(
            `requires >=${target.supportedFrom}`,
          );
          expect(result!.verdict.repair.guidance).toMatchObject({
            kind: 'command',
            location: project,
          });
          expect(result!.runError).toBe(`Error: ${result!.diagnostic}`);
        },
      );

      it.each(packageMarkers)(
        'skips a nearer %s when the SDK is absent and after an ancestor is installed',
        (marker) => {
          const project = installProject();
          writePackageMarker(
            project,
            join(cligent, nodeModules, target.package),
            marker,
          );
          const [missing, installed] = observe(
            project,
            'opencode',
            { checkRun: true },
            {
              write: runtimeFiles('opencode', belowFloor, 'ancestor'),
              checkRun: true,
            },
          );
          expect(missing).toMatchObject({ state: 'missing', available: false });
          expect(missing!.installed).toBeUndefined();
          expect(missing!.diagnostic).toContain(
            `${target.package} is not installed`,
          );
          expect(missing!.verdict.repair.guidance).toMatchObject({
            kind: 'command',
            location: project,
          });
          expect(missing!.runError).toBe(`Error: ${missing!.diagnostic}`);
          expectVersion(
            installed!,
            belowFloor,
            'unsupported',
            join(project, nodeModules),
          );
          expect(installed!.diagnostic).toContain(
            `requires >=${target.supportedFrom}`,
          );
          expect(installed!.runError).toBe(`Error: ${installed!.diagnostic}`);
          expect(installed!.callsDuringRun).toEqual([]);
        },
      );

      it('reports direct absence when Node suggests a CommonJS-only SDK', () => {
        const project = installProject();
        relocateSdkLoader(project);
        writePackageMarker(
          project,
          join(cligent, nodeModules, target.package),
          'dangling link',
        );
        const [result] = observe(project, 'opencode', {
          write: commonJsDecoy,
          checkRun: true,
        });
        expect(result).toMatchObject({ state: 'missing', available: false });
        expect(result!.installed).toBeUndefined();
        expect(result!.loadCause).toContain('Did you mean to import');
        expect(result!.diagnostic).toContain(
          `${target.package} is not installed`,
        );
        expect(result!.verdict.repair.guidance).toMatchObject({
          kind: 'command',
          location: project,
        });
        expect(result!.runError).toBe(`Error: ${result!.diagnostic}`);
      });

      it.each(['entry', 'dependency', 'evaluation', 'below floor'] as const)(
        'reports a broken installed SDK %s through its actual fault',
        (fault) => {
          const project = installProject();
          const version = fault === 'below floor' ? belowFloor : target.tested;
          const files = runtimeFiles('opencode', version, 'broken');
          const entry = join(nodeModules, target.package, 'entry.js');
          const dependency = '@fixture/broken-dependency';
          if (fault === 'entry') {
            delete files[entry];
          } else if (fault === 'evaluation') {
            files[entry] = `throw new Error('fixture SDK evaluation failed');`;
          } else {
            files[entry] = `import '${dependency}';`;
          }
          const [result] = observe(project, 'opencode', {
            write: files,
            checkRun: true,
          });
          if (fault === 'below floor') {
            expectVersion(
              result!,
              version,
              'unsupported',
              join(project, nodeModules),
            );
            expect(result!.diagnostic).toContain(
              `requires >=${target.supportedFrom}`,
            );
            expect(result!.diagnostic).not.toContain(dependency);
            expect(result!.verdict.repair.guidance.kind).toBe('command');
          } else {
            expectVersion(
              result!,
              version,
              'missing',
              join(project, nodeModules),
            );
            const detail = {
              entry: 'entry.js',
              dependency,
              evaluation: 'fixture SDK evaluation failed',
            }[fault];
            expect(result!.diagnostic).toContain(detail);
            expect(result!.diagnostic).toContain('failed its runtime probe');
            expect(result!.verdict.repair.guidance).toMatchObject({
              kind: 'manual',
              location: project,
              instruction: expect.stringContaining(
                `${target.package} and the dependencies it loads`,
              ),
            });
            expect(result!.verdict.repair.guidance).not.toHaveProperty(
              'commands',
            );
          }
          expect(result!.runError).toBe(`Error: ${result!.diagnostic}`);
        },
      );

      it('preserves a transitive miss for the same package inside a vendored SDK', () => {
        const project = installProject();
        const loader = relocateSdkLoader(project);
        writeFileSync(
          loader,
          readFileSync(loader, 'utf8').replace(
            '@opencode-ai/sdk/v2',
            './vendor.js',
          ),
        );
        writeFileSync(
          join(dirname(loader), 'vendor.js'),
          `import '@opencode-ai/sdk/v2';`,
        );
        const [result] = observe(project, 'opencode', {
          write: commonJsDecoy,
          checkRun: true,
        });
        expect(result).toMatchObject({ state: 'missing', available: false });
        expect(result!.installed).toBeUndefined();
        expect(result!.diagnostic).toContain('vendor.js');
        expect(result!.diagnostic).toContain('Did you mean to import');
        expect(result!.diagnostic).toContain('failed its runtime probe');
        expect(result!.verdict.repair.guidance).toMatchObject({
          kind: 'manual',
          location: project,
        });
        expect(result!.verdict.repair.guidance).not.toHaveProperty('commands');
        expect(result!.runError).toBe(`Error: ${result!.diagnostic}`);
      });
    });

    describe.each(['claude', 'codex', 'opencode'] as const)('%s', (agent) => {
      const target = AGENT_RUNTIME_TARGETS[agent][0]!;

      it.each([true, false])(
        'retries a missing peer and keeps the imported authority until restart (first version below floor: %s)',
        (unsupported) => {
          const project = installCligent();
          const tree = join(project, nodeModules);
          const initialVersion = unsupported
            ? belowFloor
            : target.supportedFrom;
          const replacementVersion = nextVersion(target.tested);
          const [missing, first, replaced] = observe(
            project,
            agent,
            {
              probeExecutable: agent !== 'opencode',
              checkRun: true,
              checkDiscovery: agent !== 'opencode',
            },
            {
              write: runtimeFiles(agent, initialVersion, 'first'),
              checkRun: true,
            },
            {
              checkRun: true,
              write: runtimeFiles(agent, replacementVersion, 'replacement'),
            },
          );

          expect(missing).toMatchObject({ state: 'missing', imports: [] });
          expect(missing!.verdict.target).toEqual(target);
          expect(missing!.verdict.repair).toMatchObject({
            spec: target.repairSpec,
            steps: target.steps ?? [],
          });
          expect(missing!.diagnostic).toContain(target.package);
          expect(missing!.diagnostic).toContain(target.supportedFrom);
          expect(missing!.diagnostic).toContain(target.repairSpec);
          expect(missing!.available).toBe(false);
          expect(missing!.runError).toBe(`Error: ${missing!.diagnostic}`);
          if (agent !== 'opencode') {
            expect(missing!.executable?.state).toBe('no-sdk');
            expect(missing!.discovery).toEqual({
              status: 'unavailable',
              reason: missing!.diagnostic,
            });
          }
          expect(missing!.error).toContain(target.package);
          expect(missing!.installed).toBeUndefined();
          expect(missing!.versionBeforeLoad).toBeUndefined();
          expect(missing!.versionAfterLoad).toBeUndefined();

          expectVersion(
            first!,
            initialVersion,
            unsupported ? 'unsupported' : 'satisfied',
            tree,
          );
          expect(first!.imports).toEqual(['first']);
          if (unsupported) {
            expect(first!.callsDuringRun).toEqual([]);
            expect(first!.runError).toBe(`Error: ${first!.diagnostic}`);
            expect(first!.error).toContain(initialVersion);
            expect(first!.error).toContain(target.supportedFrom);
            expect(first!.used).toBeUndefined();
          } else {
            expect(first!.callsDuringRun).toEqual(['first']);
            expect(first!.error).toBeUndefined();
            expect(first!.used?.sdk).toBe('first');
          }

          expectVersion(
            replaced!,
            initialVersion,
            unsupported ? 'unsupported' : 'missing',
            tree,
          );
          expectRestart(replaced!, initialVersion);
          expect(replaced!.imports).toEqual(['first']);

          const [fresh] = observe(project, agent, { checkRun: true });
          expect(fresh!.callsDuringRun).toEqual(['replacement']);
          expectVersion(fresh!, replacementVersion, 'untested', tree);
          expect(fresh!.imports).toEqual(['replacement']);
          expect(fresh!.verdict.repair.guidance).toEqual({
            kind: 'none',
            reason: 'ready',
          });
          expect(fresh!.error).toBeUndefined();
          expect(fresh!.used?.sdk).toBe('replacement');
          if (agent === 'codex')
            expect(fresh!.used?.authority).toBe('replacement');
        },
      );

      it('reports the manifest Node mismatch even when the SDK throws during evaluation', () => {
        const project = installCligent();
        const [result] = observe(project, agent, {
          checkRun: true,
          write: runtimeFiles(
            agent,
            target.supportedFrom,
            'node-incompatible',
            true,
          ),
        });

        expectVersion(
          result!,
          target.supportedFrom,
          'missing',
          join(project, nodeModules),
        );
        expect(result!.error).toContain(process.versions.node);
        expect(result!.verdict.repair.guidance).toEqual({
          kind: 'none',
          reason: 'node-version',
          running: process.versions.node,
          required: requiredNode,
        });
        expect(result!.runError).toBe(`Error: ${result!.diagnostic}`);
        expect(result!.error).toContain(requiredNode);
        expect(result!.error).not.toContain(importFailure);
        expect(result!.used).toBeUndefined();
      });

      it('reports the version floor ahead of the Node mismatch', () => {
        const project = installCligent();
        const [result] = observe(project, agent, {
          checkRun: true,
          write: runtimeFiles(agent, belowFloor, 'below-floor', true),
        });

        expectVersion(
          result!,
          belowFloor,
          'unsupported',
          join(project, nodeModules),
        );
        expect(result!.error).toContain(belowFloor);
        expect(result!.error).toContain(target.supportedFrom);
        expect(result!.error).not.toContain(requiredNode);
        expect(result!.callsDuringRun).toEqual([]);
        expect(result!.runError).toBe(`Error: ${result!.diagnostic}`);
        expect(result!.used).toBeUndefined();
      });
    });

    it.each(['NODE_PATH', 'home'] as const)(
      'ignores unrelated executable packages exposed through %s',
      (source) => {
        const project = installCligent();
        const home = join(project, 'unrelated');
        const tree = join(
          home,
          source === 'home' ? '.node_modules' : 'packages',
        );
        function writeFiles(root: string, files: Record<string, string>) {
          for (const [path, content] of Object.entries(files)) {
            const installed = join(root, path.slice(nodeModules.length + 1));
            mkdirSync(dirname(installed), { recursive: true });
            writeFileSync(installed, content);
          }
        }
        function lookup() {
          const result = JSON.parse(
            execFileSync(
              process.execPath,
              [
                '--input-type=module',
                '-e',
                `import { createRequire } from 'node:module';
                 import { locateAgentExecutable } from '@sublang/cligent';
                 const require = createRequire(import.meta.resolve('@sublang/cligent'));
                 console.log(JSON.stringify({
                   searchPaths: require.resolve.paths('@openai/codex-sdk'),
                   codex: locateAgentExecutable('codex'),
                   claude: locateAgentExecutable('claude'),
                 }));`,
              ],
              {
                cwd: project,
                encoding: 'utf8',
                env: {
                  ...process.env,
                  HOME: home,
                  USERPROFILE: home,
                  NODE_OPTIONS: '',
                  NODE_PATH: source === 'NODE_PATH' ? tree : '',
                },
                timeout: 15_000,
              },
            ),
          );
          expect(result.searchPaths).toContain(tree);
          return result;
        }

        const codex = AGENT_RUNTIME_TARGETS.codex[0]!;
        const claude = AGENT_RUNTIME_TARGETS.claude[0]!;
        const codexPlatform = codexExecutableCandidate()!;
        const claudePlatform = posix.dirname(claudeExecutableCandidates()[0]!);
        writeFiles(tree, {
          ...runtimeFiles('codex', codex.tested, 'decoy'),
          ...runtimeFiles('claude', claude.tested, 'decoy'),
          ...codexAuthorityFiles(
            codex.tested,
            'decoy',
            join(nodeModules, codexAuthority),
          ),
          [join(nodeModules, codexPlatform.package, 'package.json')]:
            JSON.stringify({ name: codexPlatform.package }),
          [join(nodeModules, codexPlatform.package, codexPlatform.file)]:
            'decoy',
        });
        expect(lookup()).toMatchObject({
          codex: { state: 'no-sdk' },
          claude: { state: 'no-sdk' },
        });
        relocateSdkLoader(project);
        expect(lookup()).toMatchObject({
          codex: { state: 'no-sdk' },
          claude: { state: 'no-sdk' },
        });

        const local = join(project, nodeModules);
        const claudeFiles = sdkFiles('claude', claude.tested, 'installed');
        delete claudeFiles[join(nodeModules, claudeExecutableCandidates()[0]!)];
        writeFiles(local, {
          ...claudeFiles,
          ...sdkFiles('codex', codex.tested, 'installed'),
        });
        expect(lookup()).toMatchObject({
          codex: { state: 'missing', package: codexAuthority },
          claude: { state: 'missing', package: claudePlatform },
        });

        const launcher = codexAuthorityFiles(codex.tested, 'installed');
        delete launcher[join(codexNested, codexPlatform.file)];
        writeFiles(local, launcher);
        expect(lookup().codex).toMatchObject({
          state: 'missing',
          package: codexPlatform.package,
        });
      },
    );

    it.each(['claude', 'codex'] as const)(
      'matches the %s native fault in readiness, discovery and a direct call',
      (agent) => {
        const project = installCligent();
        const target = AGENT_RUNTIME_TARGETS[agent][0]!;
        const native =
          agent === 'claude'
            ? join(nodeModules, claudeExecutableCandidates()[0]!)
            : join(codexNested, codexExecutableCandidate()!.file);
        const files = runtimeFiles(agent, target.tested, 'installed');
        delete files[native];
        const [result] = observe(project, agent, {
          write: files,
          checkRun: true,
          checkDiscovery: true,
        });
        expectVersion(
          result!,
          target.tested,
          'missing',
          join(project, nodeModules),
        );
        expect(result!.diagnostic).toContain('native binary');
        expect(result!.diagnostic).toContain(
          `${process.platform}-${process.arch}`,
        );
        const { guidance } = result!.verdict.repair;
        // Without a project manifest, <prefix>/node_modules is a global npm
        // install on Windows. POSIX global installs use <prefix>/lib/node_modules.
        if (process.platform === 'win32') {
          const npm = packageManagerInvocation('npm');
          if (!npm) throw new Error('The Windows test runner requires npm');
          const command = packageManagerCommand(npm, [
            'install',
            '-g',
            '--prefix',
            project,
            '--include=optional',
            target.repairSpec,
          ]);
          expect(guidance).toEqual({
            kind: 'command',
            location: project,
            destinationTree: join(project, nodeModules),
            commands: [command],
          });
          expect(result!.diagnostic.split(/\r?\n/)).toContain(command);
        } else {
          expect(guidance).toMatchObject({
            kind: 'manual',
            location: project,
            instruction: expect.stringContaining(target.repairSpec),
          });
          expect(guidance).not.toHaveProperty('commands');
          if (guidance.kind !== 'manual') throw new Error(result!.diagnostic);
          expect(result!.diagnostic).toContain(guidance.instruction);
        }
        expect(result!.runError).toBe(`Error: ${result!.diagnostic}`);
        expect(result!.discovery).toEqual({
          status: 'unavailable',
          reason: result!.diagnostic,
        });
        expect(result!.callsDuringRun).toEqual([]);
      },
    );

    it('distinguishes a working SDK with an unreadable version from an unsupported host', () => {
      const project = installCligent();
      const target = AGENT_RUNTIME_TARGETS.claude[0]!;
      const files = runtimeFiles('claude', target.tested, 'vendored');
      const manifestPath = join(nodeModules, target.package, 'package.json');
      const manifest = JSON.parse(files[manifestPath]!);
      delete manifest.version;
      files[manifestPath] = JSON.stringify(manifest);
      const [working] = observe(project, 'claude', {
        write: files,
        checkRun: true,
      });
      expect(working).toMatchObject({
        available: true,
        state: 'unknown',
        resolvedFrom: join(project, nodeModules),
        used: { sdk: 'vendored' },
        callsDuringRun: ['vendored'],
      });
      expect(working!.installed).toBeUndefined();
      expect(working!.verdict.repair.guidance).toEqual({
        kind: 'none',
        reason: 'ready',
      });

      const [unsupported] = observe(project, 'claude', {
        remove: [join(nodeModules, claudeExecutableCandidates()[0]!)],
        write: {
          [manifestPath]: JSON.stringify({
            ...manifest,
            version: target.tested,
            optionalDependencies: { 'other-host-only': '*' },
          }),
        },
        checkRun: true,
      });
      expectVersion(
        unsupported!,
        target.tested,
        'missing',
        join(project, nodeModules),
      );
      expect(unsupported!.verdict.repair.guidance).toEqual({
        kind: 'none',
        reason: 'unsupported-host',
        platform: process.platform,
        arch: process.arch,
      });
      expect(unsupported!.diagnostic).toBe(
        `${target.package} publishes no native binary for ${process.platform}-${process.arch}.`,
      );
      expect(unsupported!.runError).toBe(`Error: ${unsupported!.diagnostic}`);
      expect(unsupported!.callsDuringRun).toEqual([]);
    });

    it.each(['claude', 'codex'] as const)(
      'reports the %s floor before a missing native binary',
      (agent) => {
        const project = installCligent();
        const target = AGENT_RUNTIME_TARGETS[agent][0]!;
        const files = runtimeFiles(agent, belowFloor, 'old');
        delete files[
          agent === 'claude'
            ? join(nodeModules, claudeExecutableCandidates()[0]!)
            : join(codexNested, codexExecutableCandidate()!.file)
        ];
        const [result] = observe(project, agent, {
          write: files,
          checkRun: true,
        });
        expectVersion(
          result!,
          belowFloor,
          'unsupported',
          join(project, nodeModules),
        );
        expect(result!.diagnostic).toContain(target.supportedFrom);
        expect(result!.diagnostic).not.toContain('native binary');
        expect(result!.runError).toBe(`Error: ${result!.diagnostic}`);
        expect(result!.callsDuringRun).toEqual([]);
      },
    );

    it.each(['version', 'location'])(
      'retains the Codex authority when its %s changes with the same SDK entry and version',
      (change) => {
        const project = installCligent();
        const tree = join(project, nodeModules);
        const target = AGENT_RUNTIME_TARGETS.codex[0]!;
        const firstVersion = target.supportedFrom;
        const newVersion =
          change === 'version' ? nextVersion(target.tested) : firstVersion;
        const sdk = sdkFiles('codex', belowFloor, 'same-sdk', {
          authorityVersion: firstVersion,
        });
        const firstStage = {
          write: { ...sdk, ...codexAuthorityFiles(firstVersion, 'first') },
        };
        const replacement =
          change === 'version'
            ? {
                write: {
                  // Keep the entry bytes and SDK version. Only its dependency declaration and authority change.
                  [join(codexSdk, 'package.json')]: sdkFiles(
                    'codex',
                    belowFloor,
                    'same-sdk',
                    { authorityVersion: newVersion },
                  )[join(codexSdk, 'package.json')]!,
                  ...codexAuthorityFiles(newVersion, 'replacement'),
                },
              }
            : {
                remove: [codexNested],
                write: codexAuthorityFiles(
                  newVersion,
                  'replacement',
                  join(nodeModules, codexAuthority),
                ),
              };
        const [first, replaced] = observe(project, 'codex', firstStage, {
          checkRun: true,
          ...replacement,
        });

        expectVersion(first!, firstVersion, 'satisfied', tree);
        expect(first!.used).toEqual({ sdk: 'same-sdk', authority: 'first' });
        expectVersion(replaced!, firstVersion, 'missing', tree);
        expectRestart(replaced!, firstVersion);

        const [fresh] = observe(project, 'codex', {});
        expectVersion(
          fresh!,
          newVersion,
          change === 'version' ? 'untested' : 'satisfied',
          tree,
        );
        expect(fresh!.used).toEqual({
          sdk: 'same-sdk',
          authority: 'replacement',
        });
      },
    );

    it.each(packageMarkers)(
      'uses the SDK-selected ancestor Codex authority beyond a %s',
      (marker) => {
        const project = installCligent();
        const target = AGENT_RUNTIME_TARGETS.codex[0]!;
        const tree = join(project, nodeModules);
        writePackageMarker(project, codexNested, marker);
        const [installed] = observe(project, 'codex', {
          write: {
            ...sdkFiles('codex', target.tested, 'sdk', {
              authorityVersion: belowFloor,
            }),
            ...codexAuthorityFiles(
              belowFloor,
              'ancestor',
              join(nodeModules, codexAuthority),
            ),
          },
          checkRun: true,
        });
        expectVersion(installed!, belowFloor, 'unsupported', tree);
        expect(installed!.diagnostic).toContain(
          `requires >=${target.supportedFrom}`,
        );
        expect(installed!.runError).toBe(`Error: ${installed!.diagnostic}`);
        expect(installed!.callsDuringRun).toEqual([]);
      },
    );

    it('retains the imported SDK tree when a nearer peer of the same version appears', () => {
      const project = installCligent();
      const target = AGENT_RUNTIME_TARGETS.claude[0]!;
      const version = target.supportedFrom;
      const firstTree = join(project, nodeModules);
      const replacementTree = join(cligent, nodeModules);
      const [first, replaced] = observe(
        project,
        'claude',
        { write: sdkFiles('claude', version, 'first') },
        {
          checkRun: true,
          write: sdkFiles('claude', version, 'nearer', {
            tree: replacementTree,
          }),
        },
      );

      expectVersion(first!, version, 'satisfied', firstTree);
      expect(first!.used?.sdk).toBe('first');
      expectVersion(replaced!, version, 'missing', firstTree);
      expectRestart(replaced!, version);

      const [fresh] = observe(project, 'claude', {});
      expectVersion(
        fresh!,
        version,
        'satisfied',
        join(project, replacementTree),
      );
      expect(fresh!.used?.sdk).toBe('nearer');
    });
  },
);
