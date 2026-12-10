// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { cp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { claudeExecutableCandidates } from '../../adapters/claude-executable.js';
import { codexExecutableCandidate } from '../../adapters/codex-executable.js';
import type { AgentExecutable } from '../../native-executable.js';
import { packageManagerInvocation } from '../../npm-repair-command.js';
import { AGENT_RUNTIME_TARGETS } from '../../runtime-targets.js';
import type { AgentRuntimeReadiness } from '../../runtime-version.js';

export const hostPackage = 'cligent-repair-fixture-host';
export const companionPackage = 'cligent-repair-fixture-companion';
export const decoyPackage = 'cligent-repair-fixture-decoy';
export const fixturePackageVersion = '1.0.0';
export const hostWithSdkVersion = '1.0.1';
export const cligentPackage = '@sublang/cligent';

export interface NpmRepairManifest {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  [field: string]: unknown;
}

type RegistryManifest = NpmRepairManifest & { name: string; version: string };

interface RepairProbe {
  agent?: 'claude' | 'codex';
  global?: boolean;
}

interface RepairObservation {
  installed: string;
  verdict: AgentRuntimeReadiness;
  diagnostic: string;
  available: boolean;
  runError?: string;
  runCode?: string;
  runCauseCode?: string;
  callsDuringRun: string[];
  executable?: AgentExecutable;
}

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const executeFile = promisify(execFile);
const windows = process.platform === 'win32';
const nodeModules = 'node_modules';

const belowFloor = '0.0.1';
const claude = AGENT_RUNTIME_TARGETS.claude[0]!;
const claudeExecutable = claudeExecutableCandidates()[0]!;
const claudeNative = posix.dirname(claudeExecutable);
const codex = AGENT_RUNTIME_TARGETS.codex[0]!;
const codexExecutable = codexExecutableCandidate();

function writeManifest(directory: string, manifest: NpmRepairManifest) {
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify(manifest, null, 2),
  );
}

function remove(directory: string) {
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
}

export async function execute(
  program: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeout = 35_000,
) {
  try {
    const { stdout } = await executeFile(program, args, {
      cwd,
      env,
      timeout,
      maxBuffer: 2 * 1024 * 1024,
    });
    return stdout;
  } catch (cause) {
    const failure = cause as Error & { stdout?: string; stderr?: string };
    throw new Error(
      `${failure.message}\n${failure.stdout ?? ''}\n${failure.stderr ?? ''}`,
      { cause },
    );
  }
}

export function runShell(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeout?: number,
) {
  if (!windows) return execute('/bin/sh', ['-c', command], cwd, env, timeout);
  const script = `${command}\nif ($null -eq $LASTEXITCODE) { exit 1 }\nexit $LASTEXITCODE`;
  return execute(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Restricted',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    cwd,
    env,
    timeout,
  );
}

export function runNpm(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeout?: number,
) {
  const npm = packageManagerInvocation('npm');
  if (!npm) throw new Error('The test runner requires npm');
  const [program, ...prefix] = npm;
  return execute(program, [...prefix, ...args], cwd, env, timeout);
}

function cmdOnlyNpm(directory: string): string {
  const npm = packageManagerInvocation('npm');
  const cli = npm?.[1];
  if (!cli) throw new Error('The Windows test runner requires npm-cli.js');
  const bin = join(directory, 'npm tools & $x %X%');
  const modules = join(bin, 'node_modules');
  mkdirSync(modules, { recursive: true });
  symlinkSync(dirname(dirname(cli)), join(modules, 'npm'), 'junction');
  writeFileSync(
    join(bin, 'npm.cmd'),
    `@"${process.execPath}" "%~dp0node_modules\\npm\\bin\\npm-cli.js" %*\r\n`,
  );
  return bin;
}

function probeSource(entry: string): string {
  return `
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

${entry}
const { agent = 'claude' } = JSON.parse(input);
const { exports: entryPoints } = JSON.parse(readFileSync(resolve(installed, 'package.json')));
const load = (key) => import(pathToFileURL(resolve(installed, entryPoints[key].import)).href);
const { describeRuntimeReadiness, getAgentRuntimeReadiness, locateAgentExecutable } = await load('.');
const adapter = {
  claude: async () => new (await load('./adapters/claude-code')).ClaudeCodeAdapter(),
  codex: async () => new (await load('./adapters/codex')).CodexAdapter(),
};

globalThis.fixtureSdkCalls = [];
const [verdict] = await getAgentRuntimeReadiness(agent);
const diagnostic = describeRuntimeReadiness(verdict);
const direct = await adapter[agent]();
const available = await direct.isAvailable();
const executable = locateAgentExecutable(agent);
let runError;
let runCode;
let runCauseCode;
if (!available) {
  try {
    for await (const event of direct.run('fixture', { cwd: process.cwd() })) {
      if (event.type === 'error') runError = event.payload.message;
    }
  } catch (cause) {
    runError = String(cause);
    runCode = cause?.code;
    runCauseCode = cause?.cause?.code;
  }
}
process.stdout.write(JSON.stringify({
  installed, verdict, diagnostic, available, executable, runError, runCode, runCauseCode,
  callsDuringRun: globalThis.fixtureSdkCalls,
}));
`;
}

const probeScript = probeSource(
  'const [installed, input] = process.argv.slice(1);',
);
const hostScript = `#!/usr/bin/env node\n${probeSource(`
const [, , input = '{}'] = process.argv;
const installed = fileURLToPath(new URL('../', import.meta.resolve('${cligentPackage}')));
`)}`;
const decoyScript = `#!/usr/bin/env node\n${probeSource(`
const [, , installed, input = '{}'] = process.argv;
if (!installed) {
  console.log('${decoyPackage}@${fixturePackageVersion}');
  process.exit(0);
}
`)}`;

const unexpectedSdkCall = `
  globalThis.fixtureSdkCalls.push('fixture SDK was called');
  throw new Error('fixture SDK was called');
`;
const unexpectedNativeCall = '#!/bin/sh\nexit 99\n';

async function buildPackages(root: string, env: NodeJS.ProcessEnv) {
  const packages: { directory: string; manifest: RegistryManifest }[] = [];
  function add(manifest: RegistryManifest, files: Record<string, string> = {}) {
    const directory = join(root, 'packages', String(packages.length));
    mkdirSync(directory, { recursive: true });
    writeManifest(directory, manifest);
    for (const [relativePath, contents] of Object.entries(files)) {
      const parts = relativePath.split(/[/\\]/);
      mkdirSync(join(directory, ...parts.slice(0, -1)), { recursive: true });
      writeFileSync(join(directory, relativePath), contents, {
        mode: contents.startsWith('#!') ? 0o755 : 0o644,
      });
    }
    packages.push({ directory, manifest });
    return directory;
  }

  const published = JSON.parse(
    readFileSync(join(repo, 'package.json'), 'utf8'),
  );
  // Supply runtime libraries from the scratch ancestor so the fixture
  // registry only carries its own packages.
  const directory = add({
    name: cligentPackage,
    version: published.version,
    type: published.type,
    main: published.main,
    exports: published.exports,
    files: ['dist'],
    engines: published.engines,
    peerDependencies: published.peerDependencies,
    peerDependenciesMeta: published.peerDependenciesMeta,
  });
  await cp(join(repo, 'dist'), join(directory, 'dist'), { recursive: true });
  for (const name of ['semver', 'smol-toml', 'yaml']) {
    await cp(join(repo, nodeModules, name), join(root, nodeModules, name), {
      dereference: true,
      recursive: true,
    });
  }

  add(
    {
      name: hostPackage,
      version: fixturePackageVersion,
      type: 'module',
      bin: { [hostPackage]: 'index.js' },
      dependencies: { [cligentPackage]: published.version },
    },
    { 'index.js': hostScript },
  );
  add({
    name: hostPackage,
    version: hostWithSdkVersion,
    dependencies: {
      [cligentPackage]: published.version,
      [claude.package]: belowFloor,
    },
  });
  for (const name of [companionPackage, decoyPackage]) {
    add(
      {
        name,
        version: fixturePackageVersion,
        type: 'module',
        bin: { [name]: 'index.js' },
      },
      {
        'index.js':
          name === decoyPackage
            ? decoyScript
            : `#!/usr/bin/env node\nconsole.log('${name}@${fixturePackageVersion}');\n`,
      },
    );
  }

  for (const version of new Set([
    belowFloor,
    claude.supportedFrom,
    claude.tested,
  ])) {
    add(
      {
        name: claude.package,
        version,
        type: 'module',
        exports: './index.js',
        optionalDependencies: { [claudeNative]: version },
      },
      { 'index.js': `export function query() { ${unexpectedSdkCall} }` },
    );
    add(
      {
        name: claudeNative,
        version,
        os: [process.platform],
        cpu: [process.arch],
      },
      { [posix.basename(claudeExecutable)]: unexpectedNativeCall },
    );
  }

  const codexAuthority = codex.bundles!;
  add(
    {
      name: codex.package,
      version: codex.tested,
      type: 'module',
      exports: './index.js',
      dependencies: { [codexAuthority]: codex.tested },
    },
    {
      'index.js': `export class Codex { constructor() { ${unexpectedSdkCall} } }`,
    },
  );
  const platformVersion = codexExecutable
    ? `${codex.tested}${codexExecutable.package.slice(codexAuthority.length)}`
    : undefined;
  if (codexExecutable && platformVersion) {
    add(
      {
        name: codexAuthority,
        version: platformVersion,
        os: [process.platform],
        cpu: [process.arch],
      },
      { [codexExecutable.file]: unexpectedNativeCall },
    );
  }
  // Publish the launcher last so the registry's latest tag names its release.
  add(
    {
      name: codexAuthority,
      version: codex.tested,
      optionalDependencies:
        codexExecutable && platformVersion
          ? {
              [codexExecutable.package]: `npm:${codexAuthority}@${platformVersion}`,
            }
          : undefined,
    },
    { 'bin/codex.js': '#!/usr/bin/env node\nprocess.exit(99);\n' },
  );

  const output = JSON.parse(
    await runNpm(
      ['pack', '--json', ...packages.map(({ directory }) => directory)],
      root,
      env,
    ),
  ) as {
    name: string;
    version: string;
    filename: string;
    integrity: string;
    shasum: string;
  }[];
  return {
    cligentVersion: published.version as string,
    packages: packages.map(({ manifest }) => {
      const packed = output.find(
        ({ name, version }) =>
          name === manifest.name && version === manifest.version,
      )!;
      const { filename, integrity, shasum } = packed;
      const tarballPath = join(root, filename);
      return {
        manifest,
        integrity,
        shasum,
        tarball: readFileSync(tarballPath),
        tarballPath,
      };
    }),
  };
}

function isolatedEnv(root: string, registry: string): NodeJS.ProcessEnv {
  const home = join(root, 'home');
  const temp = join(root, 'tmp');
  mkdirSync(home);
  mkdirSync(temp);
  const userConfig = join(home, 'user.npmrc');
  const globalConfig = join(home, 'global.npmrc');
  writeFileSync(userConfig, '');
  writeFileSync(globalConfig, '');
  return {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    PATHEXT: process.env.PATHEXT,
    USERPROFILE: home,
    HOME: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home,
    TMPDIR: temp,
    TMP: temp,
    TEMP: temp,
    npm_config_registry: registry,
    npm_config_cache: join(root, 'npm-cache'),
    npm_config_prefix: join(root, 'npm-prefix'),
    npm_config_userconfig: userConfig,
    npm_config_globalconfig: globalConfig,
    npm_config_ignore_scripts: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_fetch_retries: '0',
    npm_config_update_notifier: 'false',
  };
}

export async function createNpmRepairFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cligent-npm-repair-')));
  const packuments = new Map<
    string,
    {
      name: string;
      'dist-tags': { latest: string };
      versions: Record<string, object>;
    }
  >();
  const tarballs = new Map<string, Buffer>();
  const server = createServer((request, response) => {
    const path = decodeURIComponent(
      new URL(request.url!, 'http://127.0.0.1').pathname,
    );
    const tarball = tarballs.get(path);
    const packument = packuments.get(path.slice(1));
    if (tarball) {
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      response.end(tarball);
    } else if (packument) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(packument));
    } else {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({ error: `fixture registry has no ${path}` }),
      );
    }
  });
  async function close() {
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    remove(root);
  }

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('missing fixture registry address');
    const registry = `http://127.0.0.1:${address.port}`;
    const env = isolatedEnv(root, registry);
    const { packages, cligentVersion } = await buildPackages(root, env);
    for (const [
      index,
      { manifest, tarball, integrity, shasum },
    ] of packages.entries()) {
      const path = `/tarballs/${index}.tgz`;
      tarballs.set(path, tarball);
      const packument = packuments.get(manifest.name) ?? {
        name: manifest.name,
        'dist-tags': { latest: manifest.version },
        versions: {},
      };
      packument['dist-tags'].latest = manifest.version;
      packument.versions[manifest.version] = {
        ...manifest,
        dist: {
          tarball: `${registry}${path}`,
          integrity,
          shasum,
        },
      };
      packuments.set(manifest.name, packument);
    }

    function createCase({ batchNpm = false } = {}) {
      const directory = mkdtempSync(join(root, 'case-'));
      const suffix = windows ? "'‘’‚‛ & $x %X%" : "' & $HOME space";
      const cwd = join(directory, 'unrelated working directory');
      const project = join(directory, `project ${suffix}`);
      const prefix = join(directory, `global ${suffix}`);
      const decoyPrefix = join(directory, 'wrong prefix');
      for (const location of [cwd, project, prefix, decoyPrefix])
        mkdirSync(location);
      const clean = isolatedEnv(directory, registry);
      const npmBin = batchNpm && windows ? cmdOnlyNpm(directory) : undefined;
      if (npmBin) {
        clean.PATH = [
          npmBin,
          join(clean.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0'),
        ].join(delimiter);
      }
      const hostile: NodeJS.ProcessEnv = {
        ...clean,
        npm_config_global: 'true',
        npm_config_location: 'global',
        npm_config_prefix: decoyPrefix,
        npm_config_omit: 'dev\n\noptional',
        npm_config_save_exact: 'true',
        npm_config_save_prefix: '~',
      };
      const opposing = (global: boolean) =>
        global
          ? {
              ...hostile,
              npm_config_global: 'false',
              npm_config_location: 'project',
            }
          : hostile;
      const npm = (args: string[], from = project) => runNpm(args, from, clean);
      const installed = (tree: string, nested: boolean) =>
        realpathSync(
          join(
            nested ? join(tree, hostPackage, nodeModules) : tree,
            cligentPackage,
          ),
        );

      return {
        root: directory,
        cwd,
        env: clean,
        npmBin,
        project,
        prefix,
        decoyPrefix,
        close: () => remove(directory),
        npm,
        async run(commands: readonly string[], { global = false } = {}) {
          for (const command of commands) {
            await runShell(command, cwd, opposing(global));
          }
        },
        async installProject(
          manifest: NpmRepairManifest = {},
          {
            nested = false,
            args = [],
          }: { nested?: boolean; args?: string[] } = {},
        ) {
          writeManifest(project, {
            name: 'cligent-repair-project',
            version: fixturePackageVersion,
            private: true,
            ...manifest,
            dependencies: {
              [nested ? hostPackage : cligentPackage]: nested
                ? fixturePackageVersion
                : cligentVersion,
              ...manifest.dependencies,
            },
          });
          if (nested)
            writeFileSync(join(project, '.npmrc'), 'install-strategy=nested\n');
          await npm(['install', ...args]);
          return installed(join(project, nodeModules), nested);
        },
        async installGlobal({
          nested = false,
          specs = [],
        }: { nested?: boolean; specs?: string[] } = {}) {
          const subject = nested
            ? `${hostPackage}@${fixturePackageVersion}`
            : `${cligentPackage}@${cligentVersion}`;
          await npm(
            ['install', '--global', '--prefix', prefix, subject, ...specs],
            cwd,
          );
          return installed(
            join(prefix, ...(windows ? [] : ['lib']), nodeModules),
            nested,
          );
        },
        async probe(
          cligent: string,
          options: RepairProbe = {},
        ): Promise<RepairObservation> {
          return JSON.parse(
            await execute(
              process.execPath,
              [
                '--input-type=module',
                '-e',
                probeScript,
                '--',
                cligent,
                JSON.stringify(options),
              ],
              cwd,
              opposing(options.global ?? false),
            ),
          );
        },
      };
    }

    return {
      claude: { belowFloor, nativePackage: claudeNative },
      companionTarball: packages.find(
        ({ manifest }) => manifest.name === companionPackage,
      )!.tarballPath,
      close,
      createCase,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
