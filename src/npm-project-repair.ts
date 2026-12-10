// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix, relative, sep } from 'node:path';
import {
  CLAUDE_SDK_PACKAGE,
  claudeExecutableCandidates,
} from './adapters/claude-executable.js';
import { codexExecutableCandidate } from './adapters/codex-executable.js';
import { nodeVersionMismatch } from './node-version.js';
import {
  packageManagerCommand,
  packageManagerInvocation,
  readJsonObject,
} from './npm-repair-command.js';
import { compareVersions, type RuntimeTarget } from './runtime-targets.js';
import type { RuntimeRepairGuidance } from './runtime-verdict.js';

type JsonObject = Record<string, unknown>;
const { intersects, satisfies, valid, validRange } = createRequire(
  import.meta.url,
)('semver') as {
  intersects(left: string, right: string): boolean;
  satisfies(version: string, range: string): boolean;
  valid(version: unknown): string | null;
  validRange(range: unknown): string | null;
};

function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

// Arborist loads peer, production, optional, and then root development edges.
// A later edge with the same name replaces the earlier edge.
const dependencyFields = [
  'devDependencies',
  'optionalDependencies',
  'dependencies',
  'peerDependencies',
] as const;

type Declaration = {
  field: (typeof dependencyFields)[number];
  spec: unknown;
  optional: boolean;
};

function declarations(pkg: JsonObject, root = true): Map<string, Declaration> {
  const result = new Map<string, Declaration>();
  for (const field of root ? dependencyFields : dependencyFields.slice(1)) {
    for (const [name, spec] of Object.entries(object(pkg[field]))) {
      if (result.has(name)) continue;
      const optional =
        field === 'optionalDependencies' ||
        (field === 'peerDependencies' &&
          Boolean(object(object(pkg.peerDependenciesMeta)[name]).optional));
      result.set(name, { field, spec, optional });
    }
  }
  return result;
}

function legacyLockedPackages(
  lock: JsonObject,
  manifest: JsonObject,
): JsonObject {
  // v1 records the resolved tree but omits the root's declarations. npm
  // reads them from package.json and checks the root's locked selections.
  const packages: JsonObject = { '': manifest };
  const pending = new Map([['', lock]]);
  for (const [parent, node] of pending) {
    for (const [name, value] of Object.entries(object(node.dependencies))) {
      const entry = object(value);
      const location = `${parent ? `${parent}/` : ''}node_modules/${name}`;
      const alias = aliasSpec(entry.version);
      const version = alias?.range ?? entry.version;
      packages[location] = {
        ...entry,
        name: alias?.name ?? name,
        version: valid(version) ? version : undefined,
        dependencies: object(entry.requires),
      };
      pending.set(location, entry);
    }
  }
  return packages;
}

function readLock(project: string, manifest: JsonObject): JsonObject {
  for (const name of ['npm-shrinkwrap.json', 'package-lock.json']) {
    const file = join(project, name);
    if (!existsSync(file)) continue;
    const lock = readJsonObject(file);
    if (lock?.lockfileVersion === 1) {
      return legacyLockedPackages(lock, manifest);
    }
    if (lock?.lockfileVersion === 2 || lock?.lockfileVersion === 3) {
      return object(lock.packages);
    }
    return {};
  }
  return {};
}

type OverrideScope = { rules: JsonObject; path: string };
type Override = { scope: OverrideScope; spec: unknown };

function findOverride(
  scopes: readonly OverrideScope[],
  name: string,
  spec: unknown,
  direct: Map<string, Declaration>,
): Override | undefined {
  for (const { rules, path } of scopes) {
    for (const [key, rule] of Object.entries(rules)) {
      if (key !== name && !key.startsWith(`${name}@`)) continue;
      const selector = key === name ? '*' : key.slice(name.length + 1);
      if (
        selector !== '*' &&
        (!validRange(selector) ||
          (typeof spec === 'string' &&
            validRange(spec) &&
            !intersects(spec, selector)))
      ) {
        continue;
      }
      const nested = object(rule);
      let override: unknown =
        typeof rule === 'string' ? rule : (nested['.'] ?? selector);
      if (override === '' || override === '*') override = spec;
      if (typeof override === 'string' && override.startsWith('$')) {
        override = direct.get(override.slice(1))?.spec;
      }
      return {
        scope: { rules: nested, path: `${path}[${JSON.stringify(key)}]` },
        spec: override,
      };
    }
  }
  return undefined;
}

function aliasSpec(spec: unknown): { name: string; range: string } | undefined {
  if (typeof spec !== 'string') return undefined;
  const match = /^npm:((?:@[^/]+\/)?[^/@]+)(?:@(.+))?$/.exec(spec);
  return match ? { name: match[1]!, range: match[2] ?? '*' } : undefined;
}

function permitsVersion(spec: unknown, version: string): boolean {
  if (typeof spec !== 'string') return false;
  const alias = aliasSpec(spec);
  if (spec.startsWith('npm:') && !alias) return false;
  const range = alias?.range ?? spec;
  // A lock can resolve a tag or an explicit source. Check version
  // constraints when the declaration expresses a registry range.
  return !validRange(range) || satisfies(version, range);
}

function allowsHost(value: unknown, current: string): boolean {
  const entries = typeof value === 'string' ? [value] : value;
  if (entries === undefined) return true;
  if (!Array.isArray(entries)) return false;
  return (
    !entries.includes(`!${current}`) &&
    ((entries.length === 1 && entries[0] === 'any') ||
      entries.includes(current) ||
      entries.every(
        (entry) => typeof entry === 'string' && entry.startsWith('!'),
      ))
  );
}

function supportsHost(pkg: JsonObject): boolean {
  const libc =
    process.platform === 'linux' && pkg.libc !== undefined
      ? claudeExecutableCandidates()[0]?.includes('-musl/')
        ? 'musl'
        : 'glibc'
      : undefined;
  return (
    allowsHost(pkg.os, process.platform) &&
    allowsHost(pkg.cpu, process.arch) &&
    (pkg.libc === undefined ||
      (libc !== undefined && allowsHost(pkg.libc, libc))) &&
    !nodeVersionMismatch(object(pkg.engines).node)
  );
}

function lockedPackage(packages: JsonObject, from: string, name: string) {
  // Use the nearest locked copy on the consumer's node_modules search path.
  for (let directory = from; ; directory = posix.dirname(directory)) {
    const location = posix.join(directory, 'node_modules', name);
    if (
      posix.basename(directory) !== 'node_modules' &&
      Object.hasOwn(packages, location)
    ) {
      return { metadata: object(packages[location]), location };
    }
    if (!directory || directory === '.') return undefined;
  }
}

function lockedSelection(
  packages: JsonObject,
  from: string,
  name: string,
  spec: unknown,
  packageName = name,
) {
  const selected = lockedPackage(packages, from, name);
  if (!selected) return undefined;
  const pkg = selected.metadata;
  if (
    pkg.link === true ||
    (aliasSpec(spec)?.name ?? packageName) !== packageName ||
    (pkg.name !== undefined && pkg.name !== packageName) ||
    typeof pkg.version !== 'string' ||
    !valid(pkg.version) ||
    !permitsVersion(spec, pkg.version) ||
    !supportsHost(pkg)
  ) {
    return undefined;
  }
  return { ...selected, version: pkg.version };
}

function dependencyScopes(scopes: readonly OverrideScope[], parent?: Override) {
  return parent ? [parent.scope, ...scopes] : scopes;
}

function nativePackageNames(target: RuntimeTarget): string[] {
  if (target.package === CLAUDE_SDK_PACKAGE) {
    return claudeExecutableCandidates().map((candidate) =>
      candidate.slice(0, candidate.lastIndexOf('/')),
    );
  }
  const codex = target.bundles && codexExecutableCandidate();
  return codex ? [codex.package] : [];
}

function synchronizedRoot(
  packages: JsonObject,
  direct: Map<string, Declaration>,
): boolean {
  if (!Object.hasOwn(packages, '')) return false;
  const root = declarations(object(packages['']));
  if (root.size !== direct.size) return false;
  for (const [name, declaration] of direct) {
    const locked = root.get(name);
    if (
      locked?.field !== declaration.field ||
      locked.spec !== declaration.spec ||
      locked.optional !== declaration.optional
    ) {
      return false;
    }
    const selected = lockedPackage(packages, '', name)?.metadata;
    if (!selected) {
      if (declaration.optional) continue;
      return false;
    }
    if (selected.link === true) {
      if (
        typeof selected.resolved !== 'string' ||
        !Object.hasOwn(packages, selected.resolved)
      )
        return false;
    } else if (
      typeof selected.version !== 'string' ||
      !permitsVersion(declaration.spec, selected.version)
    ) {
      return false;
    }
  }
  return true;
}

function declaredLauncher(sdk: JsonObject, name: string): unknown {
  return (
    object(sdk.dependencies)[name] ?? object(sdk.optionalDependencies)[name]
  );
}

function usableSdkLock(
  packages: JsonObject,
  direct: Map<string, Declaration>,
  target: RuntimeTarget,
  sdkSpec: unknown,
  scopes: readonly OverrideScope[],
): boolean {
  const sdk = lockedSelection(packages, '', target.package, sdkSpec);
  if (!sdk) return false;
  const launcherSpec = target.bundles
    ? declaredLauncher(sdk.metadata, target.bundles)
    : undefined;
  const launcherOverride = target.bundles
    ? findOverride(scopes, target.bundles, launcherSpec, direct)
    : undefined;
  const launcher = target.bundles
    ? lockedSelection(
        packages,
        sdk.location,
        target.bundles,
        launcherOverride ? launcherOverride.spec : launcherSpec,
      )
    : sdk;
  if (
    !launcher ||
    (target.bundles && launcher.version !== launcherSpec) ||
    compareVersions(launcher.version, target.supportedFrom) < 0
  ) {
    return false;
  }

  const nativePackages = nativePackageNames(target);
  if (!nativePackages.length) return !target.bundles;
  const dependencies = declarations(launcher.metadata, false);
  return nativePackages.some((name) => {
    const spec = dependencies.get(name)?.spec;
    const packageName = aliasSpec(spec)?.name ?? name;
    const override = findOverride(
      dependencyScopes(scopes, launcherOverride),
      name,
      spec,
      direct,
    );
    const native = lockedSelection(
      packages,
      launcher.location,
      name,
      override ? override.spec : spec,
      packageName,
    );
    return native && permitsVersion(spec, native.version);
  });
}

function lockedHost(
  packages: JsonObject,
  project: string,
  lockedAdapter: string,
  target: RuntimeTarget,
): RuntimeRepairGuidance | undefined {
  const nearest = lockedPackage(packages, lockedAdapter, target.package);
  const suffix = `/node_modules/${target.package}`;
  if (!nearest?.location.endsWith(suffix)) return undefined;
  const location = nearest.location.slice(0, -suffix.length);
  const owner = object(packages[location]);
  if (!Object.keys(owner).length) return undefined;
  const path = join(project, location);
  const manifest = readJsonObject(join(path, 'package.json'));
  const name = manifest?.productName ?? manifest?.name ?? owner.name;
  return {
    kind: 'host',
    owner:
      typeof name === 'string'
        ? name
        : location.split(/(?:^|\/)node_modules\//).at(-1)!,
    path,
  };
}

function nativeOverrideConstraint(
  target: RuntimeTarget,
  scopes: readonly OverrideScope[],
  direct: Map<string, Declaration>,
  versions: string,
): string | undefined {
  const names = nativePackageNames(target);
  let constraint: string | undefined;
  for (const name of names) {
    const override = findOverride(scopes, name, versions, direct);
    if (!override) return undefined;
    const range = aliasSpec(override.spec)?.range ?? override.spec;
    // Codex native package aliases put the platform after their exact version.
    const fixed = valid(range)?.split('-')[0];
    if (
      typeof range === 'string' &&
      validRange(range) &&
      (fixed ? satisfies(fixed, versions) : intersects(range, versions))
    )
      return undefined;
    constraint ??= override.scope.path;
  }
  return constraint;
}

export function npmProjectRepair(
  project: string,
  manifest: JsonObject,
  target: RuntimeTarget,
  nativeDamage: boolean,
  adapter = project,
): RuntimeRepairGuidance {
  const direct = declarations(manifest);
  const sdk = direct.get(target.package);
  const rootScopes = [{ rules: object(manifest.overrides), path: 'overrides' }];
  const sdkOverride = findOverride(
    rootScopes,
    target.package,
    sdk?.spec ?? target.tested,
    direct,
  );
  const scopes = dependencyScopes(rootScopes, sdkOverride);
  const manual = (constraint: string): RuntimeRepairGuidance => ({
    kind: 'manual',
    location: project,
    instruction:
      `npm cannot verify a compatible repair for ${target.package} at ${project} with ${constraint}. ` +
      `Use a compatible project declaration and lockfile for the required runtime >=${target.supportedFrom} (tested with ${target.repairSpec}).`,
  });
  for (const [name, declaration] of direct) {
    const override = findOverride(rootScopes, name, declaration.spec, direct);
    if (override && override.spec !== declaration.spec) {
      return manual(
        `${override.scope.path} conflicts with ${declaration.field}[${JSON.stringify(name)}] (${String(declaration.spec)})`,
      );
    }
  }
  if (!sdk) {
    const savedRange = `>=${target.tested}`;
    const savedOverride = findOverride(
      rootScopes,
      target.package,
      savedRange,
      direct,
    );
    if (sdkOverride && sdkOverride.spec !== target.tested) {
      return manual(sdkOverride.scope.path);
    }
    if (savedOverride && savedOverride.spec !== savedRange) {
      return manual(savedOverride.scope.path);
    }
  }
  const packages = readLock(project, manifest);
  // A lock can match the root's dependencies while missing the running
  // Cligent nested under one of them. A clean install needs that entry too.
  const lockedAdapter = relative(project, adapter).split(sep).join('/');
  const synchronized =
    Object.hasOwn(packages, lockedAdapter) &&
    synchronizedRoot(packages, direct);
  if (synchronized) {
    const host = lockedHost(packages, project, lockedAdapter, target);
    if (host) return host;
  }
  const floor = `>=${target.supportedFrom}`;
  const hasUsableLock =
    sdk &&
    synchronized &&
    usableSdkLock(packages, direct, target, sdk.spec, scopes);
  const sdkAlias = aliasSpec(sdk?.spec);
  const sdkRange =
    sdkAlias?.name === target.package ? sdkAlias.range : sdk?.spec;
  if (!hasUsableLock) {
    const compatible =
      typeof sdkRange === 'string' && validRange(sdkRange)
        ? sdkRange
            .split('||')
            .map((range) => `${range.trim()} ${floor}`)
            .join(' || ')
        : target.tested;
    const pinnedSdk =
      sdk && valid(sdkRange)
        ? lockedSelection(packages, '', target.package, sdk.spec)
        : undefined;
    const pinnedLauncher = target.bundles
      ? !sdk
        ? target.tested
        : pinnedSdk && declaredLauncher(pinnedSdk.metadata, target.bundles)
      : undefined;
    const launcherOverride = target.bundles
      ? findOverride(
          scopes,
          target.bundles,
          pinnedLauncher ?? compatible,
          direct,
        )
      : undefined;
    const launcherRange =
      launcherOverride?.spec ?? pinnedLauncher ?? compatible;
    if (
      launcherOverride &&
      (typeof launcherOverride.spec !== 'string' ||
        !validRange(launcherOverride.spec) ||
        !intersects(launcherOverride.spec, floor) ||
        (typeof pinnedLauncher === 'string' &&
          !satisfies(pinnedLauncher, launcherOverride.spec)))
    ) {
      return manual(launcherOverride.scope.path);
    }
    if (typeof launcherRange === 'string') {
      const constraint = nativeOverrideConstraint(
        target,
        dependencyScopes(scopes, launcherOverride),
        direct,
        launcherRange,
      );
      if (constraint) return manual(constraint);
    }
  }

  const flags = ['--global=false', '--location=project', '--prefix', project];
  // A clean install also replaces the installed host and its dependencies.
  // Include the project's omittable classes so hostile defaults retain them.
  if (
    target.bundles ||
    target.package === CLAUDE_SDK_PACKAGE ||
    Object.keys(object(manifest.optionalDependencies)).length
  ) {
    flags.push('--include=optional');
  }
  if (Object.keys(object(manifest.devDependencies)).length)
    flags.push('--include=dev');
  if (Object.keys(object(manifest.peerDependencies)).length)
    flags.push('--include=peer');
  const npm = packageManagerInvocation('npm');
  if (!npm) {
    return {
      kind: 'manual',
      location: project,
      instruction: `A usable npm CLI could not be identified. Restore npm and repair ${target.package} in the project at ${project} (requires >=${target.supportedFrom}, tested with ${target.repairSpec}). Preserve any existing SDK declaration.`,
    };
  }
  const command = (verb: string, ...args: string[]) =>
    packageManagerCommand(npm, [verb, ...flags, ...args]);
  const guidance = (...commands: string[]): RuntimeRepairGuidance => ({
    kind: 'command',
    location: project,
    destinationTree: join(project, 'node_modules'),
    commands,
  });
  const repair = (verb: string, ...args: string[]) =>
    nativeDamage
      ? guidance(command(verb, ...args), command('ci'))
      : guidance(command(verb, ...args));

  if (!sdk) {
    return repair(
      'install',
      '--save=true',
      '--save-prod',
      '--save-exact=false',
      '--save-prefix=>=',
      ...(nativeDamage ? ['--package-lock=true'] : []),
      target.repairSpec,
    );
  }
  if (hasUsableLock) {
    return guidance(command('ci'));
  }
  if (
    typeof sdkRange === 'string' &&
    validRange(sdkRange) &&
    intersects(sdkRange, floor) &&
    !(sdk.field === 'peerDependencies' && sdk.optional)
  ) {
    return repair(
      'update',
      '--save=false',
      '--package-lock=true',
      target.package,
    );
  }
  return manual(
    `${sdk.field}[${JSON.stringify(target.package)}] (${String(sdk.spec)})`,
  );
}
