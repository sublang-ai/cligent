// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareVersions, type RuntimeTarget } from './runtime-targets.js';
import { nodeVersionMismatch } from './node-version.js';

// The three SDK imports originate in this directory. Walk only its ESM
// ancestor roots: CommonJS resolve.paths() can also include NODE_PATH and
// unrelated global packages that a bare import would never reach.
const adapterDirectory = fileURLToPath(new URL('./adapters', import.meta.url));

interface PackageManifest {
  readonly name?: unknown;
  readonly version?: unknown;
  readonly engines?: { readonly node?: unknown };
  readonly dependencies?: Readonly<Record<string, unknown>>;
  readonly optionalDependencies?: Readonly<Record<string, unknown>>;
}

interface InstalledPackage {
  readonly directory: string;
  readonly tree: string;
  readonly manifest?: PackageManifest;
  readonly version?: string;
}

function* dependencyTrees(from: string, resolution: 'import' | 'require') {
  for (let directory = from; ; directory = dirname(directory)) {
    // The CommonJS lookup used by the Codex launcher skips a duplicate
    // node_modules segment. Node's ESM package lookup includes that root.
    if (resolution === 'import' || basename(directory) !== 'node_modules') {
      yield join(directory, 'node_modules');
    }
    if (dirname(directory) === directory) return;
  }
}

function findPackage(
  packageName: string,
  from: string,
  resolution: 'import' | 'require' = 'import',
): InstalledPackage | undefined {
  for (const tree of dependencyTrees(from, resolution)) {
    const candidate = join(tree, packageName);
    let directory: string;
    try {
      if (!statSync(candidate, { throwIfNoEntry: false })?.isDirectory())
        continue;
      directory = realpathSync(candidate);
    } catch {
      return undefined;
    }
    let manifest: PackageManifest | undefined;
    try {
      const parsed: PackageManifest = JSON.parse(
        readFileSync(join(directory, 'package.json'), 'utf8'),
      );
      if (parsed?.name === packageName) manifest = parsed;
    } catch {
      // An unreadable manifest does not rule out a usable vendored SDK.
    }
    return {
      directory,
      tree,
      manifest,
      version:
        typeof manifest?.version === 'string' ? manifest.version : undefined,
    };
  }
  return undefined;
}

interface SdkObservation {
  readonly sdk?: InstalledPackage;
  readonly authority?: InstalledPackage;
  readonly installed?: string;
}

export function observeSdk(
  target: RuntimeTarget,
  from = adapterDirectory,
): SdkObservation {
  const sdk = findPackage(target.package, from);
  if (!sdk || !target.bundles) return { sdk, installed: sdk?.version };
  const name = target.bundles;
  const declared =
    sdk.manifest?.dependencies?.[name] ??
    sdk.manifest?.optionalDependencies?.[name];
  const authority = findPackage(name, sdk.directory, 'require');
  // Readiness attributes a version only to an exact SDK-selected package.
  // Keep the actual path and version as well: replacing just that package
  // can leave the SDK declaration stale while changing what it would spawn.
  return {
    sdk,
    authority,
    installed: authority?.version === declared ? authority?.version : undefined,
  };
}

const importedSdks = new Map<string, SdkObservation>();

/** A miss in the shipped loader's physical tree is definitive. A bundled
 * loader can supply an inlined SDK without a separately observable directory. */
export function sdkAbsentFromInstallation(
  target: RuntimeTarget,
  observation = observeSdk(target),
): boolean {
  return (
    !observation.sdk && existsSync(join(adapterDirectory, 'sdk-imports.js'))
  );
}

export function readPackageVersion(packageName: string): string | undefined {
  return findPackage(packageName, adapterDirectory)?.version;
}

/** Report the imported SDK's authority, or the version a first load would observe. */
export function readRuntimeVersion(target: RuntimeTarget): string | undefined {
  if (target.kind === 'cli') return readCommandVersion(target.command);
  return (importedSdks.get(target.package) ?? observeSdk(target)).installed;
}

/**
 * The version an executable on `PATH` reports. Every adapter with a CLI
 * runtime already spawns `<command> --version` to answer `isAvailable()` and
 * discards the output; this reads the same answer instead of throwing it
 * away. A command that cannot be run is an unknown version, never an
 * unsupported one.
 */
export function readCommandVersion(command: string): string | undefined {
  const probe = spawnSync(command, ['--version'], {
    stdio: 'pipe',
    encoding: 'utf8',
    timeout: 5_000,
  });
  if (probe.error !== undefined || probe.status !== 0) return undefined;
  return parseCliVersion(`${probe.stdout ?? ''}${probe.stderr ?? ''}`);
}

/** The version an executable reports, or `undefined` when it cannot be run. */
export function parseCliVersion(
  output: string | undefined,
): string | undefined {
  if (!output) return undefined;
  const match = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(output);
  return match?.[1];
}

/** Whether an installed version sits below a target's supported floor. */
export function isBelowFloor(
  installed: string | undefined,
  target: RuntimeTarget,
): boolean {
  if (installed === undefined) return false;
  return compareVersions(installed, target.supportedFrom) < 0;
}

/** Whether an installed version sits above the version this release tested. */
export function isAboveTested(
  installed: string | undefined,
  target: RuntimeTarget,
): boolean {
  if (installed === undefined) return false;
  return compareVersions(installed, target.tested) > 0;
}

/**
 * The error raised when a resolved runtime is older than the adapter
 * supports. It names the runtime identity, what is installed and required,
 * the peer tree when applicable, and the command that repairs it, because the
 * alternative is the vendor's own capability error with no apparent version
 * connection.
 */
export function unsupportedRuntimeError(
  target: RuntimeTarget,
  installed: string,
  repair: string,
): Error {
  const named = runtimeIdentity(target);
  const tree =
    target.kind === 'peer' ? resolvedTreeOf(target.package) : undefined;
  return compatibilityError(
    `${named} ${installed} is older than this release of @sublang/cligent supports ` +
      `(requires >=${target.supportedFrom}, tested at ${target.tested})` +
      `${tree ? `, resolved from ${tree}` : ''}. ` +
      `Repair: ${repair}`,
  );
}

const UNSUPPORTED_RUNTIME = Symbol.for('cligent.unsupportedRuntime');

function compatibilityError(message: string): Error {
  return Object.assign(new Error(message), { [UNSUPPORTED_RUNTIME]: true });
}

/** The adapter's selected tree, including the original tree after replacement. */
export function resolvedTreeOf(packageName: string): string | undefined {
  const imported = importedSdks.get(packageName);
  return (imported ? imported.sdk : findPackage(packageName, adapterDirectory))
    ?.tree;
}

/** This package's own root, for reporting the tree a repair must target. */
export function cligentRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

function packageChanged(
  original?: InstalledPackage,
  current?: InstalledPackage,
): boolean {
  return (
    original?.directory !== current?.directory ||
    (original?.version !== undefined &&
      current?.version !== undefined &&
      original.version !== current.version)
  );
}

function assertSdkSupported(
  target: RuntimeTarget,
  observed: SdkObservation,
  repair: string,
  replaced = false,
): void {
  const installed = observed.installed;
  const restart = 'Restart the process to load the replacement.';
  if (installed !== undefined && isBelowFloor(installed, target)) {
    throw unsupportedRuntimeError(
      target,
      installed,
      replaced ? restart : repair,
    );
  }
  if (replaced) {
    throw compatibilityError(
      `${runtimeIdentity(target)}${installed ? ' ' + installed : ''} changed on disk. ${restart}`,
    );
  }
  const required = observed.sdk?.manifest?.engines?.node;
  if (nodeVersionMismatch(required)) {
    throw compatibilityError(
      `${target.package} requires Node ${required}. Running Node ${process.versions.node}. Use a compatible Node runtime and restart.`,
    );
  }
}

/** One lazy loader per SDK, shared by every Cligent caller of that module. */
export function createSdkLoader<T>(
  target: RuntimeTarget,
  importer: () => Promise<T>,
): () => Promise<T> {
  let module: Promise<T> | undefined;
  return async () => {
    if (!module) {
      const observation = observeSdk(target);
      const repair = `npm install ${target.repairSpec}`;
      // Node can cache an absent package.json and miss newly installed
      // exports. Native probes also avoid priming the resolver on a miss.
      if (sdkAbsentFromInstallation(target, observation)) {
        throw Object.assign(
          new Error(`Cannot find package '${target.package}'`),
          {
            code: 'ERR_MODULE_NOT_FOUND',
          },
        );
      }
      // An incompatible Node can fail during module evaluation. Report the
      // SDK's manifest fault (or its earlier floor fault) before importing.
      if (nodeVersionMismatch(observation.sdk?.manifest?.engines?.node)) {
        assertSdkSupported(target, observation, repair);
      }
      module = importer().then(
        (sdk) => {
          // Even a module we later refuse at the floor is in Node's cache.
          importedSdks.set(target.package, observation);
          return sdk;
        },
        (error: unknown) => {
          module = undefined;
          assertSdkSupported(target, observation, repair);
          throw error;
        },
      );
    }
    const sdk = await module;
    assertRuntimeSupported(target);
    return sdk;
  };
}

/** Check the captured module against the files its next SDK or native call would use. */
export function assertRuntimeSupported(
  target: RuntimeTarget,
  repair = `npm install ${target.repairSpec}`,
): void {
  if (target.kind === 'cli') {
    if (process.env.CLIGENT_RUNTIME_GATE === 'off') return;
    const installed = readCommandVersion(target.command);
    if (installed !== undefined && isBelowFloor(installed, target)) {
      throw unsupportedRuntimeError(target, installed, repair);
    }
    return;
  }
  const current = observeSdk(target);
  const imported = importedSdks.get(target.package);
  const replaced =
    imported !== undefined &&
    (packageChanged(imported.sdk, current.sdk) ||
      packageChanged(imported.authority, current.authority));
  assertSdkSupported(target, imported ?? current, repair, replaced);
}

/** The state of one runtime an adapter requires, per engine-26. */
export type RuntimeReadinessState =
  | 'satisfied'
  | 'missing'
  | 'unsupported'
  | 'untested'
  | 'unknown';

export interface RuntimeReadiness {
  readonly state: RuntimeReadinessState;
  readonly target: RuntimeTarget;
  /** The version found, absent when not installed or unreadable. */
  readonly installed?: string;
  /**
   * The `node_modules` tree a peer runtime resolved from, when known. A CLI's
   * portable identity remains `target.command`; native spawning does not
   * expose the host-selected absolute executable path.
   */
  readonly resolvedFrom?: string;
  /**
   * What repairs this runtime: the package specifier to install, and any
   * one-time step no install performs. The surrounding command depends on the
   * install tree, which only the caller knows, so the caller renders it — but
   * it never has to know which package an adapter needs.
   */
  readonly repair: {
    readonly spec: string;
    readonly steps: readonly string[];
  };
}

/**
 * Classifies one already-probed runtime.
 *
 * `available` is the adapter's own availability answer, so a caller cannot
 * produce a verdict that disagrees with the load. The version is read here
 * rather than inferred, which is what separates *installed but too old* from
 * *absent* — a distinction a boolean cannot carry and consumers were
 * previously forced to collapse into "not installed".
 */
export function classifyRuntime(
  target: RuntimeTarget,
  available: boolean,
  installed: string | undefined = readRuntimeVersion(target),
): RuntimeReadiness {
  const resolvedFrom =
    target.kind === 'peer' ? resolvedTreeOf(target.package) : undefined;
  const base = {
    target,
    repair: { spec: target.repairSpec, steps: target.steps ?? [] },
    ...(resolvedFrom ? { resolvedFrom } : {}),
  };
  if (installed === undefined) {
    // An adapter that loads without a readable version is working; only an
    // adapter that also fails to load is missing.
    return available
      ? { state: 'unknown', ...base }
      : { state: 'missing', ...base };
  }
  if (isBelowFloor(installed, target)) {
    return { state: 'unsupported', installed, ...base };
  }
  // At or above the floor, an adapter that still cannot load is missing a
  // piece the version cannot show, such as the native executable its SDK
  // spawns; no version, however new, makes that runtime usable.
  if (!available) {
    return { state: 'missing', installed, ...base };
  }
  return isAboveTested(installed, target)
    ? { state: 'untested', installed, ...base }
    : { state: 'satisfied', installed, ...base };
}

/** A one-line human summary of a verdict, for a caller that renders text. */
export function describeRuntimeReadiness(readiness: RuntimeReadiness): string {
  const { target, installed, state } = readiness;
  const named = runtimeIdentity(target);
  switch (state) {
    case 'satisfied':
      return `${named} ${installed} is supported`;
    case 'missing':
      return installed === undefined
        ? `${named} is not installed (requires >=${target.supportedFrom})`
        : `${named} ${installed} is installed but unavailable`;
    case 'unsupported':
      return `${named} ${installed} is too old (requires >=${target.supportedFrom}, tested at ${target.tested})`;
    case 'untested':
      return `${named} ${installed} is newer than this release tested (${target.tested})`;
    case 'unknown':
      return `${named} is installed at an unreadable version`;
  }
}

/** The stable runtime identity a readiness result can honestly report. */
export function runtimeIdentity(target: RuntimeTarget): string {
  if (target.kind === 'cli') return target.command;
  return target.bundles ?? target.package;
}

/**
 * Whether an error is a runtime version refusal rather than an absent
 * runtime. An adapter's `run()` replaces a load failure with installation
 * guidance, which is the wrong advice for a runtime that is installed and
 * merely too old — so that guidance must not swallow this.
 */
export function isUnsupportedRuntimeError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as Record<PropertyKey, unknown>)[UNSUPPORTED_RUNTIME] === true
  );
}

/**
 * Whether a CLI runtime on `PATH` meets its floor.
 *
 * The adapters already spawn `<command> --version` to answer
 * `isAvailable()`; this reuses the same reader and rule as readiness so the
 * same observed version receives the same classification.
 * An unreadable version stays available, matching the peer-side fail-open.
 */
export function isCliRuntimeSupported(target: RuntimeTarget): boolean {
  if (process.env.CLIGENT_RUNTIME_GATE === 'off') return true;
  return !isBelowFloor(readRuntimeVersion(target), target);
}
