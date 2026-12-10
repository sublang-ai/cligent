// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, relative, sep } from 'node:path';
import { packageManagerCommand } from './npm-repair-command.js';
import {
  findPnpmGlobalGroup,
  type PnpmGlobalGroup,
  type PnpmGlobalMember,
} from './pnpm-global-group.js';
import type { RuntimeTarget } from './runtime-targets.js';
import type { RuntimeRepairGuidance } from './runtime-verdict.js';
import type { SdkObservation } from './runtime-version.js';

const { satisfies, valid, validRange } = createRequire(import.meta.url)(
  'semver',
) as {
  satisfies(version: string, range: string): boolean;
  valid(version: string): string | null;
  validRange(range: string): string | null;
};

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function inside(root: string, path: string): boolean {
  const entry = relative(root, path);
  return (
    entry === '' ||
    (entry !== '..' && !entry.startsWith(`..${sep}`) && !isAbsolute(entry))
  );
}

function readPnpm(root: string, args: readonly string[]): string | undefined {
  const operands = ['--dir', root, ...args];
  const result =
    process.platform === 'win32'
      ? spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-EncodedCommand',
            Buffer.from(
              `${packageManagerCommand('pnpm', operands)}\nexit $LASTEXITCODE`,
              'utf16le',
            ).toString('base64'),
          ],
          probeOptions(root),
        )
      : spawnSync('pnpm', operands, probeOptions(root));
  if (result.status === 0 && !result.error) return result.stdout.trim();
}

function probeOptions(root: string) {
  return {
    cwd: root,
    encoding: 'utf8' as const,
    // Allow cold startup of the real CLI even when other processes are busy.
    timeout: 10_000,
    maxBuffer: 64 * 1024,
    env: {
      ...process.env,
      COREPACK_ENABLE_AUTO_PIN: '0',
      COREPACK_ENABLE_NETWORK: '0',
      npm_config_offline: 'true',
      pnpm_config_offline: 'true',
    },
  };
}

function managerSyntax(
  reported: string | undefined,
): { major: '11' | '12'; grouped: boolean } | undefined {
  // Installer metadata can describe an older CLI than the one that will
  // interpret these arguments. Probe the CLI in the repair's directory.
  const version = /^(11|12)\.(0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.exec(
    reported ?? '',
  );
  if (!version || Number(version[2]) > 29) return;
  const major = version[1] === '11' ? '11' : '12';
  return { major, grouped: major === '12' || version[2] !== '0' };
}

function registryRoutes(
  group: PnpmGlobalGroup,
  major: '11' | '12',
): [string, string][] | undefined {
  const config = readPnpm(group.root, [
    '--global',
    `--config.global-dir=${group.root}`,
    `--config.global-bin-dir=${group.bin}`,
    'config',
    'list',
    '--json',
  ]);
  if (!config) return undefined;
  try {
    const settings = object(JSON.parse(config));
    if (typeof settings.registry !== 'string') return undefined;
    const defaultRoute: [string, string] = ['default', settings.registry];
    const routes = [defaultRoute];
    for (const [key, value] of Object.entries(settings)) {
      if (key.startsWith('@') && key.endsWith(':registry')) {
        if (typeof value !== 'string') return undefined;
        // pnpm 12 displays the built-in route but only hashes declared scopes.
        if (
          major === '12' &&
          key === '@jsr:registry' &&
          value === 'https://npm.jsr.io/'
        )
          continue;
        routes.push([key.slice(0, -':registry'.length), value]);
      }
    }
    routes.sort(([left], [right]) =>
      left > right ? 1 : left < right ? -1 : 0,
    );
    const aliases = group.members.map(({ alias }) => alias);
    // pnpm 12 can hash its configured default as a separate scope entry
    // while config list displays that same route only once.
    const candidates =
      major === '12' ? [routes, [...routes, defaultRoute]] : [routes];
    return candidates.find(
      (candidate) => groupHash(aliases, candidate) === basename(group.link),
    );
  } catch {
    return undefined;
  }
}

function groupHash(
  aliases: Iterable<string>,
  routes: [string, string][],
): string {
  // pnpm uses the registry routes and direct aliases as the activation key.
  return createHash('sha256')
    .update(JSON.stringify([[...aliases].sort(), routes]))
    .digest('hex');
}

function registryVersion(member: PnpmGlobalMember): string | undefined {
  const { alias, manifest, specifier, locked, resolution } = member;
  const version = manifest.version;
  if (
    manifest.name !== alias ||
    !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(alias) ||
    alias === 'pnpm' ||
    alias === '@pnpm/exe' ||
    typeof version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version) ||
    !valid(version) ||
    typeof specifier !== 'string' ||
    !(validRange(specifier)
      ? satisfies(version, specifier)
      : /^[a-z][a-z\d._-]*$/i.test(specifier)) ||
    locked.specifier !== specifier ||
    typeof locked.version !== 'string' ||
    locked.version.split('(')[0] !== version ||
    locked.version.includes('(patch_hash=') ||
    typeof resolution?.integrity !== 'string' ||
    !/^sha(?:1|256|384|512)-[A-Za-z0-9+/]+={0,2}$/.test(resolution.integrity) ||
    Object.keys(resolution).some(
      (key) => key !== 'integrity' && key !== 'tarball',
    ) ||
    (resolution.tarball !== undefined &&
      (typeof resolution.tarball !== 'string' ||
        !/^https?:\/\//i.test(resolution.tarball)))
  )
    return undefined;
  return version;
}

function suppliesSdk(manifest: JsonObject, name: string): boolean {
  const dependencies = {
    ...object(manifest.dependencies),
    ...object(manifest.optionalDependencies),
  };
  // pnpm recognizes providers under both their alias and real name.
  return (
    Object.hasOwn(dependencies, name) ||
    Object.values(dependencies).some(
      (spec) =>
        typeof spec === 'string' &&
        (spec === `npm:${name}` || spec.startsWith(`npm:${name}@`)),
    )
  );
}

function declaringHost(
  group: PnpmGlobalGroup,
  name: string,
  observation: SdkObservation,
): RuntimeRepairGuidance | undefined {
  for (const { directory, manifest } of group.cligentPath
    .slice(0, -1)
    .reverse()) {
    if (
      suppliesSdk(manifest, name) ||
      (observation.sdk && inside(directory, observation.sdk.tree))
    ) {
      const owner = manifest.productName ?? manifest.name;
      return {
        kind: 'host',
        owner: typeof owner === 'string' ? owner : basename(directory),
        path: directory,
      };
    }
  }
}

function reachesPeer(
  group: PnpmGlobalGroup,
  target: RuntimeTarget,
  observation: SdkObservation,
  previous: PnpmGlobalMember | undefined,
): boolean {
  // Below-floor repairs must replace the actual peer in this group. A store
  // location alone does not make an older SDK one of the group's members.
  if (previous?.directory !== observation.sdk?.directory) return false;
  const adapter = group.cligentPath.at(-1)?.manifest;
  if (!adapter || suppliesSdk(adapter, target.package)) return false;
  const peer = object(adapter.peerDependencies)[target.package];
  if (typeof peer !== 'string' || !satisfies(target.tested, peer)) return false;
  return group.cligentPath.every(({ manifest }) => {
    const range = object(manifest.peerDependencies)[target.package];
    return (
      range === undefined ||
      (typeof range === 'string' && satisfies(target.tested, range))
    );
  });
}

function hasCollision(
  group: PnpmGlobalGroup,
  names: ReadonlySet<string>,
): boolean {
  const binName = (value: string) =>
    process.platform === 'win32' ? value.toLowerCase() : value;
  const ownBins = group.members.flatMap(({ bins }) =>
    [...bins.keys()].map(binName),
  );
  const bins = new Set(ownBins);
  return (
    bins.size !== ownBins.length ||
    group.otherGroups.some(({ members }) =>
      members.some(
        (member) =>
          names.has(member.alias) ||
          [...member.bins.keys()].some((name) => bins.has(binName(name))),
      ),
    )
  );
}

export function pnpmPeerRepair(
  adapter: string,
  target: RuntimeTarget,
  fault: 'absent' | 'floor' | 'native' | 'probe',
  observation: SdkObservation,
): RuntimeRepairGuidance | undefined {
  const group = findPnpmGlobalGroup(adapter);
  if (!group) return undefined;
  const ambiguous = 'ambiguous' in group;
  const entry = ambiguous ? 'the global entry' : group.entry.alias;
  const host = ambiguous
    ? undefined
    : declaringHost(group, target.package, observation);
  if (host) return host;
  if (fault === 'probe') {
    return {
      kind: 'manual',
      location: group.root,
      instruction: `Inspect ${target.package} and its dependencies in the pnpm installation at ${group.root}. The SDK probe did not establish an absent or unsupported version.`,
    };
  }
  const manual = (reason: string): RuntimeRepairGuidance => ({
    kind: 'manual',
    location: group.root,
    instruction: `Reinstall ${entry} and its SDKs together through pnpm at ${group.root}, including ${target.repairSpec}. ${reason}`,
  });
  if (ambiguous)
    return manual('The active installation group could not be established.');
  if (fault === 'native')
    return manual('The installed SDK has a missing native component.');

  const members = new Map<string, string>();
  for (const member of group.members) {
    const version = registryVersion(member);
    if (!version)
      return manual(
        `The installed source of ${member.alias} could not be verified.`,
      );
    members.set(member.alias, `${member.alias}@${version}`);
  }
  const current = group.members.find(({ alias }) => alias === target.package);
  if (
    (fault === 'floor' && !current) ||
    !reachesPeer(group, target, observation, current)
  )
    return manual(
      `Cligent's access to ${target.package} after the group reinstall could not be established.`,
    );
  members.set(target.package, target.repairSpec);
  if (hasCollision(group, new Set(members.keys())))
    return manual(
      'An installed package or executable name collides with this group.',
    );
  try {
    for (const path of [dirname(group.directory), group.bin])
      accessSync(path, constants.W_OK | constants.X_OK);
  } catch {
    return manual(
      'The global package or executable directory is not writable.',
    );
  }
  const reported = readPnpm(group.root, ['--version']);
  const syntax = managerSyntax(reported);
  if (!syntax) {
    const manager =
      reported && /^\d+\.\d+\.\d+$/.test(reported)
        ? `pnpm ${reported}`
        : 'pnpm';
    return manual(
      `The available ${manager} could not verify its global grouping syntax. Supported releases are 11.0–11.29 and 12.0–12.29.`,
    );
  }
  const routes = registryRoutes(group, syntax.major);
  if (!routes)
    return manual(
      'The available pnpm could not verify the original group registry settings.',
    );
  const destinationHash = groupHash(members.keys(), routes);
  if (group.otherGroups.some(({ link }) => basename(link) === destinationHash))
    return manual('The replacement matches a different active group.');
  const operands = [...members.values()];
  return {
    kind: 'command',
    location: group.root,
    commands: [
      packageManagerCommand('pnpm', [
        '--dir',
        group.root,
        '--global',
        '--global-dir',
        group.root,
        `--config.global-bin-dir=${group.bin}`,
        'add',
        '--save-exact',
        ...(syntax.grouped ? [operands.join(',')] : operands),
      ]),
    ],
  };
}
