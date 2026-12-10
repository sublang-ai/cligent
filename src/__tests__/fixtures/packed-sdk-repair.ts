// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  unlinkSync,
} from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execute, runNpm, runShell } from './npm-repair.js';
import type { AgentExecutable } from '../../native-executable.js';
import type { AgentRuntimeName } from '../../runtime-targets.js';
import type { AgentRuntimeReadiness } from '../../runtime-version.js';

const registryTimeout = 180_000;
const repository = fileURLToPath(new URL('../../..', import.meta.url));
const probe = fileURLToPath(
  new URL('./packed-sdk-repair-probe.mjs', import.meta.url),
);
const windows = process.platform === 'win32';

interface Manifest {
  path: string;
  name: string;
  version: string;
}

interface NativeCandidate {
  path: string;
  present: boolean;
  manifest: Manifest;
}

interface PackedRuntime {
  peer?: { entry: string; manifest: string; version: string };
  verdicts: readonly AgentRuntimeReadiness[];
  available: boolean;
  native?: AgentExecutable;
  nativeCandidates: readonly NativeCandidate[];
}

export interface PackedInstallation {
  tree: string;
  installed: string;
  bin: string;
}

function npmEnv(cache: string): NodeJS.ProcessEnv {
  mkdirSync(cache, { recursive: true });
  return {
    PATH: [dirname(process.execPath), process.env.PATH]
      .filter(Boolean)
      .join(delimiter),
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    PATHEXT: process.env.PATHEXT,
    HOME: cache,
    USERPROFILE: cache,
    TMPDIR: cache,
    TEMP: cache,
    HTTP_PROXY: process.env.HTTP_PROXY ?? process.env.http_proxy,
    HTTPS_PROXY: process.env.HTTPS_PROXY ?? process.env.https_proxy,
    NO_PROXY: process.env.NO_PROXY ?? process.env.no_proxy,
    NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
    npm_config_cache: cache,
    npm_config_userconfig: join(cache, 'user.npmrc'),
    npm_config_globalconfig: join(cache, 'global.npmrc'),
    npm_config_ignore_scripts: 'false',
    npm_config_legacy_peer_deps: 'false',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
  };
}

export async function packCligent(directory: string): Promise<string> {
  mkdirSync(directory, { recursive: true });
  // Pack the explicit acceptance build without rerunning the prepack build,
  // which removes dist while other acceptance suites can be reading it.
  const [packed] = JSON.parse(
    await runNpm(
      ['pack', '--json', '--ignore-scripts', '--pack-destination', directory],
      repository,
      npmEnv(join(directory, 'cache')),
      registryTimeout,
    ),
  ) as { filename: string; name: string }[];
  assert.equal(packed?.name, '@sublang/cligent');
  return realpathSync(join(directory, packed.filename));
}

export async function installPackedCligent(
  tarballPath: string,
  prefix: string,
  cwd: string,
  cache: string,
): Promise<PackedInstallation> {
  mkdirSync(prefix, { recursive: true });
  assert.deepEqual(
    readdirSync(prefix),
    [],
    'the global prefix must start empty',
  );
  await runNpm(
    [
      'install',
      '--global',
      '--prefix',
      prefix,
      '--omit=dev',
      '--include=prod',
      '--include=optional',
      '--include=peer',
      tarballPath,
    ],
    cwd,
    npmEnv(cache),
    registryTimeout,
  );
  const tree = realpathSync(
    join(prefix, ...(windows ? [] : ['lib']), 'node_modules'),
  );
  return {
    tree,
    installed: realpathSync(join(tree, '@sublang/cligent')),
    bin: windows
      ? join(prefix, 'tmux-play.cmd')
      : join(prefix, 'bin/tmux-play'),
  };
}

export async function inspectPackedCligent(
  installation: PackedInstallation,
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<Record<AgentRuntimeName, PackedRuntime>> {
  const script = join(
    installation.installed,
    'dist/adapters',
    `probe-${randomUUID()}.mjs`,
  );
  copyFileSync(probe, script);
  try {
    return JSON.parse(await execute(process.execPath, [script], cwd, env));
  } finally {
    unlinkSync(script);
  }
}

export async function damagePackedNative(
  installation: PackedInstallation,
  agent: 'claude' | 'codex',
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<readonly string[]> {
  const { [agent]: before } = await inspectPackedCligent(
    installation,
    cwd,
    env,
  );
  assert.equal(before.native?.state, 'present');
  const removal = before.nativeCandidates.filter(({ present }) => present);
  assert(
    removal.length > 0,
    `no installed ${agent} native executable to remove`,
  );
  const manifests = new Map<string, string>();
  for (const { path, manifest } of removal) {
    for (const filename of [path, manifest.path]) {
      const entry = relative(installation.tree, realpathSync(filename));
      assert(
        entry &&
          entry !== '..' &&
          !entry.startsWith(`..${sep}`) &&
          !isAbsolute(entry),
        `${filename} is outside the isolated global tree ${installation.tree}`,
      );
    }
    manifests.set(manifest.path, readFileSync(manifest.path, 'utf8'));
  }
  // Unlink only the executable directory entries. npm must repair the files
  // while the actual SDK, launcher, and platform package manifests still exist.
  for (const { path } of removal) unlinkSync(path);
  for (const [path, contents] of manifests)
    assert.equal(readFileSync(path, 'utf8'), contents);
  const { [agent]: after } = await inspectPackedCligent(installation, cwd, env);
  assert.equal(after.native?.state, 'missing');
  assert(after.nativeCandidates.every(({ path }) => !existsSync(path)));
  return removal.map(({ path }) => path);
}

export async function runLauncherRepair(
  command: string,
  cwd: string,
  cache: string,
): Promise<void> {
  await runShell(command, cwd, npmEnv(cache), registryTimeout);
}
