// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { RuntimeTarget } from './runtime-targets.js';
import {
  admitted,
  classify,
  isBelowFloor,
  refused,
  RuntimeRefusal,
  runtimeRefusal,
  type NativeProbe,
  type RuntimeFault,
  type RuntimeCheck,
  type RuntimeVersionClassification,
} from './runtime-verdict.js';
export {
  cligentRoot,
  describeRuntimeReadiness,
  isAboveTested,
  isBelowFloor,
  isUnsupportedRuntimeError,
  requireRuntime,
  runtimeIdentity,
  type RuntimeCheck,
  type AgentRuntimeReadiness,
  type RuntimeReadiness,
  type RuntimeReadinessState,
  type RuntimeRepairGuidance,
  type RuntimeVersionClassification,
} from './runtime-verdict.js';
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

export function* dependencyTrees(
  from: string,
  resolution: 'import' | 'require',
) {
  for (let directory = from; ; directory = dirname(directory)) {
    // The CommonJS lookup used by the Codex launcher skips a duplicate
    // node_modules segment. Node's ESM package lookup includes that root.
    if (resolution === 'import' || basename(directory) !== 'node_modules') {
      yield join(directory, 'node_modules');
    }
    if (dirname(directory) === directory) return;
  }
}

function packageDirectory(candidate: string): string | undefined {
  try {
    // Like Node's package lookup, follow symlinks and skip non-directories.
    if (statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) {
      return realpathSync(candidate);
    }
  } catch (error) {
    // A directory can disappear or turn into a dangling link after stat.
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
  }
}

/** Apply package exports and native lookup order within the anchor's tree. */
export function resolveRuntimeDependency(
  anchor: string,
  packageName: string,
  subpath: string,
): string {
  const specifier = `${packageName}/${subpath}`;
  const path = createRequire(anchor).resolve(specifier);
  const realPath = realpathSync(path);
  for (const tree of dependencyTrees(dirname(anchor), 'require')) {
    const directory = packageDirectory(join(tree, packageName));
    if (!directory) continue;
    const entry = relative(directory, realPath);
    if (entry !== '..' && !entry.startsWith(`..${sep}`) && !isAbsolute(entry)) {
      return path;
    }
  }
  throw Object.assign(
    new Error(
      `Cannot resolve '${specifier}' from the installed tree at ${anchor}`,
    ),
    { code: 'MODULE_NOT_FOUND' },
  );
}

function findPackage(
  packageName: string,
  from: string,
  resolution: 'import' | 'require' = 'import',
): InstalledPackage | null | undefined {
  for (const tree of dependencyTrees(from, resolution)) {
    let directory: string | undefined;
    try {
      directory = packageDirectory(join(tree, packageName));
    } catch {
      return null;
    }
    if (!directory) continue;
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
        typeof manifest?.version === 'string' &&
        /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(manifest.version)
          ? manifest.version
          : undefined,
    };
  }
  return undefined;
}

export interface SdkObservation {
  readonly sdk?: InstalledPackage;
  readonly sdkLookupIncomplete?: true;
  readonly authority?: InstalledPackage;
  readonly installed?: string;
}

export function observeSdk(
  target: RuntimeTarget,
  from = adapterDirectory,
): SdkObservation {
  const sdk = findPackage(target.package, from);
  if (sdk === null) return { sdkLookupIncomplete: true };
  if (!sdk || !target.bundles) return { sdk, installed: sdk?.version };
  const name = target.bundles;
  const declared =
    sdk.manifest?.dependencies?.[name] ??
    sdk.manifest?.optionalDependencies?.[name];
  const authority = findPackage(name, sdk.directory, 'require') ?? undefined;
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
    !observation.sdk &&
    !observation.sdkLookupIncomplete &&
    existsSync(join(adapterDirectory, 'sdk-imports.js'))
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

/** Read the command's reported version for callers of the synchronous version API. */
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

/** The adapter's selected tree, including the original tree after replacement. */
export function resolvedTreeOf(packageName: string): string | undefined {
  const imported = importedSdks.get(packageName);
  return (imported ? imported.sdk : findPackage(packageName, adapterDirectory))
    ?.tree;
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
  replaced = false,
): void {
  const required = observed.sdk?.manifest?.engines?.node;
  if (isBelowFloor(observed.installed, target) || replaced) {
    throw runtimeRefusal(
      target,
      { kind: replaced ? 'restart' : 'floor' },
      observed,
    );
  }
  if (typeof required === 'string' && nodeVersionMismatch(required)) {
    throw runtimeRefusal(target, { kind: 'node-version', required }, observed);
  }
}

function isDirectPackageMiss(
  error: unknown,
  packageName: string,
  importerUrl: string,
): error is Error {
  if (
    !(error instanceof Error) ||
    !('code' in error) ||
    error.code !== 'ERR_MODULE_NOT_FOUND'
  ) {
    return false;
  }
  const message = `Cannot find package '${packageName}' imported from ${fileURLToPath(importerUrl)}`;
  // Match the full importer path before any extra lines Node appends.
  return error.message === message || error.message.startsWith(`${message}\n`);
}

/** One lazy loader per SDK, shared by every Cligent caller of that module. */
export function createSdkLoader<T>(
  target: RuntimeTarget,
  importer: () => Promise<T>,
  importerUrl: string,
): () => Promise<T> {
  let module: Promise<T> | undefined;
  return async () => {
    if (!module) {
      const observation = observeSdk(target);
      // Node can cache an absent package.json and miss newly installed
      // exports. Native probes also avoid priming the resolver on a miss.
      if (sdkAbsentFromInstallation(target, observation)) {
        throw runtimeRefusal(target, { kind: 'absent' }, observation);
      }
      // An incompatible Node can fail during module evaluation. Report the
      // SDK's manifest fault (or its earlier floor fault) before importing.
      if (nodeVersionMismatch(observation.sdk?.manifest?.engines?.node)) {
        assertSdkSupported(target, observation);
      }
      module = importer().then(
        (sdk) => {
          // Even a module we later refuse at the floor is in Node's cache.
          importedSdks.set(target.package, observation);
          return sdk;
        },
        (error: unknown) => {
          module = undefined;
          assertSdkSupported(target, observation);
          // Without a separate loader file, the import itself is the evidence
          // of absence. An SDK entry or its dependency can fail with this code
          // too, so require the missing package and its direct importer.
          if (
            !observation.sdk &&
            !observation.sdkLookupIncomplete &&
            isDirectPackageMiss(error, target.package, importerUrl)
          ) {
            throw runtimeRefusal(
              target,
              { kind: 'absent' },
              observation,
              error,
            );
          }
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
export function assertRuntimeSupported(target: RuntimeTarget): void {
  const current = observeSdk(target);
  const imported = importedSdks.get(target.package);
  const replaced =
    imported !== undefined &&
    (packageChanged(imported.sdk, current.sdk) ||
      packageChanged(imported.authority, current.authority));
  assertSdkSupported(target, imported ?? current, replaced);
}

/** Legacy classification for callers that supply their own availability signal.
 * Use getAgentRuntimeReadiness for the adapter's probes and repair guidance. */
export function classifyRuntime(
  target: RuntimeTarget,
  available: boolean,
  installed: string | undefined = readRuntimeVersion(target),
): RuntimeVersionClassification {
  const tree =
    target.kind === 'peer' ? resolvedTreeOf(target.package) : undefined;
  return classify(target, available, installed, tree);
}

function loadedObservation(target: RuntimeTarget): SdkObservation {
  return importedSdks.get(target.package) ?? observeSdk(target);
}

export function sdkProbeRefusal(
  target: RuntimeTarget,
  probe: Exclude<NativeProbe, { state: 'present' }>,
  observation = loadedObservation(target),
): Error {
  if (probe.state === 'no-sdk')
    return runtimeRefusal(target, { kind: 'absent' }, {});
  return runtimeRefusal(
    target,
    { kind: 'native', probe },
    observation,
    probe.state === 'no-entry' ? probe.error : undefined,
  );
}

/** Load the adapter's SDK and, when required, find its native executable.
 * Retain the admitted values for the caller that is about to use them. */
export async function assessSdk<T>(
  target: RuntimeTarget,
  load: () => Promise<T>,
  probe?: () => NativeProbe,
  observeInstallation = true,
): Promise<
  RuntimeCheck<{ sdk: T; executable?: string; launcherPath?: string }>
> {
  const observation = () =>
    observeInstallation ? loadedObservation(target) : {};
  try {
    const sdk = await load();
    const native = probe?.();
    if (observeInstallation) assertRuntimeSupported(target);
    if (native && native.state !== 'present')
      throw sdkProbeRefusal(target, native, observation());
    const value = {
      sdk,
      executable: native?.path,
      launcherPath:
        native && 'launcherPath' in native ? native.launcherPath : undefined,
    };
    return admitted(target, value, observation());
  } catch (error) {
    if (error instanceof RuntimeRefusal) return refused(error);
    const detail = error instanceof Error ? error.message : String(error);
    return refused(
      runtimeRefusal(target, { kind: 'probe', detail }, observation(), error),
    );
  }
}

const execFileAsync = promisify(execFile);

// execve also reports ENOENT for a present script with a missing interpreter.
// Check that case only after a failed native launch. The command remains the
// public identity, and the native spawn decides what actually runs.
function hasPosixCommand(
  command: string,
  cwd: string,
  path: string | undefined,
): boolean {
  if (process.platform === 'win32') return false;
  if (command.includes('/')) return existsSync(resolve(cwd, command));
  return (path ?? '/usr/bin:/bin')
    .split(delimiter)
    .some((directory) => existsSync(resolve(cwd, directory, command)));
}

/** Probe exactly the command and environment that will launch the CLI. */
export async function probeCliRuntime(
  target: RuntimeTarget,
  options: {
    cwd?: string;
    env?: Readonly<Record<string, string | undefined>>;
    signal?: AbortSignal;
    probe?: () => Promise<boolean>;
  } = {},
): Promise<RuntimeCheck<void>> {
  if (target.kind !== 'cli') throw new TypeError('Expected a CLI target');
  const env = { ...process.env, ...options.env };
  let installed: string | undefined;
  try {
    if (options.probe) {
      if (!(await options.probe()))
        throw new Error('CLI availability probe failed');
    } else {
      options.signal?.throwIfAborted();
      const pending = execFileAsync(target.command, ['--version'], {
        cwd: options.cwd,
        env,
        timeout: 5000,
        killSignal: 'SIGKILL',
        maxBuffer: 64 * 1024,
      });
      // execFile's AbortSignal sends SIGTERM even with a different killSignal.
      // Await the owned child's exit, including for a CLI ignoring SIGTERM.
      const abort = () => {
        pending.child.kill('SIGKILL');
        pending.child.stdout?.destroy();
        pending.child.stderr?.destroy();
      };
      options.signal?.addEventListener('abort', abort, { once: true });
      const output = await pending.finally(() =>
        options.signal?.removeEventListener('abort', abort),
      );
      installed = parseCliVersion(`${output.stdout}\n${output.stderr}`);
    }
  } catch (error) {
    const failure = error as { code?: unknown; signal?: unknown };
    // execFile includes the child's stderr in its error message. A provider
    // may print private configuration there; report the actual exit instead.
    const invalidCwd =
      failure?.code === 'ENOENT' &&
      options.cwd !== undefined &&
      !existsSync(options.cwd);
    const detail = invalidCwd
      ? `working directory not found: ${options.cwd}`
      : failure?.signal
        ? `terminated by ${failure.signal}`
        : typeof failure?.code === 'number'
          ? `exited with code ${failure.code}`
          : typeof failure?.code === 'string'
            ? failure.code
            : error instanceof Error
              ? error.message
              : String(error);
    const fault: RuntimeFault =
      failure?.code === 'ENOENT' &&
      !invalidCwd &&
      !hasPosixCommand(target.command, options.cwd ?? process.cwd(), env.PATH)
        ? { kind: 'absent' }
        : { kind: 'probe', detail };
    return refused(runtimeRefusal(target, fault, {}, error));
  }
  if (isBelowFloor(installed, target))
    return refused(runtimeRefusal(target, { kind: 'floor' }, { installed }));
  return admitted(target, undefined, { installed });
}
