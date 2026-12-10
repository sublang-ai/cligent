// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Where the Codex adapter finds the CLI it runs: the launcher entry inside
// the SDK's tree (codex-12, codex-13) and the native binary that launcher
// spawns (codex-64). Kept apart from the adapter so the root entry's
// locateAgentExecutable can apply the same lookup without loading it.

import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownedChildPath } from '../node-child.js';
import { AGENT_RUNTIME_TARGETS } from '../runtime-targets.js';
import {
  dependencyTrees,
  resolveRuntimeDependency,
  sdkAbsentFromInstallation,
  sdkProbeRefusal,
} from '../runtime-version.js';

const modulePath = fileURLToPath(import.meta.url);

const CODEX_SDK_PACKAGE = '@openai/codex-sdk';
const SDK_TARGET = AGENT_RUNTIME_TARGETS.codex[0]!;
/** @internal */
export const CODEX_LAUNCHER_PACKAGE = '@openai/codex';
const CODEX_BIN_SUBPATH = 'bin/codex.js';
const CODEX_BIN_SPECIFIER = `${CODEX_LAUNCHER_PACKAGE}/${CODEX_BIN_SUBPATH}`;

/**
 * @internal The platform package the Codex launcher spawns from and the
 * binary's path inside that package, by the launcher's own table of target
 * triples (codex-64); undefined for a platform the launcher does not
 * support.
 */
export function codexExecutableCandidate(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): { package: string; file: string } | undefined {
  const os = platform === 'android' ? 'linux' : platform;
  const triple =
    os === 'linux'
      ? arch === 'x64'
        ? 'x86_64-unknown-linux-musl'
        : arch === 'arm64'
          ? 'aarch64-unknown-linux-musl'
          : undefined
      : os === 'darwin'
        ? arch === 'x64'
          ? 'x86_64-apple-darwin'
          : arch === 'arm64'
            ? 'aarch64-apple-darwin'
            : undefined
        : os === 'win32'
          ? arch === 'x64'
            ? 'x86_64-pc-windows-msvc'
            : arch === 'arm64'
              ? 'aarch64-pc-windows-msvc'
              : undefined
          : undefined;
  if (triple === undefined) return undefined;
  const exe = platform === 'win32' ? '.exe' : '';
  return {
    package: `${CODEX_LAUNCHER_PACKAGE}-${os}-${arch}`,
    file: join('vendor', triple, 'bin', `codex${exe}`),
  };
}

/**
 * @internal Locate the native binary the Codex launcher would spawn, by the
 * launcher's own rule (codex-64): the platform package resolved beside the
 * launcher, else the launcher package's own `vendor` directory. The
 * launcher is found by codex-12's routes unless `launcherPath` is given,
 * and an unresolvable launcher raises codex-13's diagnostic. `undefined`
 * means npm dropped the optional platform package — the SDK module and the
 * launcher still load, and a run would fail with "Missing optional
 * dependency".
 */
export function locateCodexExecutable(
  options: {
    launcherPath?: string;
    platform?: NodeJS.Platform;
    arch?: string;
  } = {},
): string | undefined {
  const candidate = codexExecutableCandidate(options.platform, options.arch);
  if (candidate === undefined) return undefined;
  const launcherPath = options.launcherPath ?? resolveCodexBinPath();
  let packageRoot: string;
  try {
    const manifest = resolveRuntimeDependency(
      launcherPath,
      candidate.package,
      'package.json',
    );
    packageRoot = dirname(manifest);
  } catch {
    packageRoot = join(dirname(launcherPath), '..');
  }
  const path = join(packageRoot, candidate.file);
  return existsSync(path) ? ownedChildPath(path) : undefined;
}

export interface CodexBinPathResolutionDeps {
  // Loader-provided ESM resolution; pass undefined to model runtimes that
  // predate import.meta.resolve (Node < 18.19).
  importMetaResolve?: ((specifier: string) => string) | undefined;
  // Module scope whose search paths anchor the lookup and whose resolution
  // serves as the final fallback.
  baseRequire?: Pick<NodeJS.Require, 'resolve'>;
}

interface CodexSdkAnchor {
  anchor: string;
  route: string;
}

function firstErrorLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split('\n', 1)[0] ?? text;
}

function toRealPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

// @openai/codex is a dependency of @openai/codex-sdk, not of cligent, so
// anchors must sit inside the installed SDK tree for layouts that do not
// hoist it (npm global prefixes, nested-strategy consumers). Anchors are
// realpath-canonicalized so pnpm-style symlinked layouts resolve from the
// SDK's physical tree, matching how Node resolves the SDK's own imports.
function codexSdkAnchors(
  importMetaResolve: ((specifier: string) => string) | undefined,
  baseRequire: Pick<NodeJS.Require, 'resolve'> | undefined,
  failures: string[],
): CodexSdkAnchor[] {
  const anchors: CodexSdkAnchor[] = [];

  if (importMetaResolve) {
    try {
      const resolvedUrl = new URL(importMetaResolve(CODEX_SDK_PACKAGE));
      if (resolvedUrl.protocol === 'file:') {
        anchors.push({
          anchor: toRealPath(fileURLToPath(resolvedUrl)),
          route: `loader-resolved ${CODEX_SDK_PACKAGE}`,
        });
      } else {
        failures.push(
          `loader resolved ${CODEX_SDK_PACKAGE} to a non-file URL ${resolvedUrl.href}`,
        );
      }
    } catch (error) {
      failures.push(
        `loader resolution of ${CODEX_SDK_PACKAGE} failed: ${firstErrorLine(error)}`,
      );
    }
  }

  const searchPaths = baseRequire
    ? (baseRequire.resolve.paths(CODEX_SDK_PACKAGE) ?? [])
    : [...dependencyTrees(dirname(modulePath), 'require')];
  const manifest = searchPaths
    .map((searchPath) =>
      join(searchPath, ...CODEX_SDK_PACKAGE.split('/'), 'package.json'),
    )
    .find((candidate) => existsSync(candidate));
  if (manifest) {
    anchors.push({
      anchor: toRealPath(manifest),
      route: `search-path ${CODEX_SDK_PACKAGE} manifest`,
    });
  } else {
    failures.push(
      `no ${CODEX_SDK_PACKAGE} package manifest on module search paths ` +
        `(${searchPaths.join(', ')})`,
    );
  }

  return anchors;
}

function codexResolutionScope(deps: CodexBinPathResolutionDeps): {
  baseRequire?: Pick<NodeJS.Require, 'resolve'>;
  importMetaResolve: ((specifier: string) => string) | undefined;
} {
  // An injected baseRequire scopes resolution to a caller-chosen tree, so the
  // ambient loader is only auto-detected when no scope was injected; letting
  // it through would silently resolve against this module's own tree instead.
  const importMetaResolve =
    'importMetaResolve' in deps
      ? deps.importMetaResolve
      : deps.baseRequire === undefined &&
          typeof import.meta.resolve === 'function' &&
          !sdkAbsentFromInstallation(SDK_TARGET)
        ? (specifier: string) => import.meta.resolve(specifier)
        : undefined;
  return { baseRequire: deps.baseRequire, importMetaResolve };
}

function resolveCodexEntry(deps: CodexBinPathResolutionDeps = {}): string {
  const { baseRequire, importMetaResolve } = codexResolutionScope(deps);

  const failures: string[] = [];
  for (const { anchor, route } of codexSdkAnchors(
    importMetaResolve,
    baseRequire,
    failures,
  )) {
    try {
      return ownedChildPath(
        resolveRuntimeDependency(
          anchor,
          CODEX_LAUNCHER_PACKAGE,
          CODEX_BIN_SUBPATH,
        ),
      );
    } catch (error) {
      failures.push(`${route} (${anchor}): ${firstErrorLine(error)}`);
    }
  }

  try {
    return ownedChildPath(
      baseRequire
        ? baseRequire.resolve(CODEX_BIN_SPECIFIER)
        : resolveRuntimeDependency(
            modulePath,
            CODEX_LAUNCHER_PACKAGE,
            CODEX_BIN_SUBPATH,
          ),
    );
  } catch (error) {
    failures.push(`cligent module scope: ${firstErrorLine(error)}`);
    // Keep Node's module-resolution code so callers can degrade on a missing
    // optional CLI by testing error.code.
    throw Object.assign(
      new Error(
        `CodexAdapter could not resolve '${CODEX_BIN_SPECIFIER}', the Codex CLI ` +
          `entry owned by the '${CODEX_SDK_PACKAGE}' peer dependency.\n` +
          `Attempted:\n${failures.map((failure) => `  - ${failure}`).join('\n')}`,
        { cause: error },
      ),
      { code: 'MODULE_NOT_FOUND' },
    );
  }
}

export function resolveCodexBinPath(
  deps: CodexBinPathResolutionDeps = {},
): string {
  try {
    return resolveCodexEntry(deps);
  } catch (error) {
    throw sdkProbeRefusal(
      SDK_TARGET,
      codexEntryFailure(error, process.platform, process.arch),
      deps.baseRequire === undefined && !('importMetaResolve' in deps)
        ? undefined
        : {},
    );
  }
}

/** @internal Where a Codex executable lookup runs; each member defaults
 * to this host and codex-12's routes from this module. */
export interface CodexExecutableLookup {
  resolution?: CodexBinPathResolutionDeps;
  platform?: NodeJS.Platform;
  arch?: string;
}

/**
 * @internal What a Codex executable lookup found, with the host it looked
 * on wherever the executable is not there. `no-entry` carries codex-13's
 * diagnostic for a launcher entry no codex-12 route resolves.
 */
export type CodexExecutableProbe =
  | {
      readonly state: 'present';
      readonly path: string;
      readonly launcherPath?: string;
    }
  | {
      readonly state: 'missing';
      readonly package: string;
      readonly platform: NodeJS.Platform;
      readonly arch: string;
    }
  | {
      readonly state: 'unsupported';
      readonly platform: NodeJS.Platform;
      readonly arch: string;
    }
  | {
      readonly state: 'no-entry';
      readonly error: Error;
      readonly platform: NodeJS.Platform;
      readonly arch: string;
    };

function codexEntryFailure(
  error: unknown,
  platform: NodeJS.Platform,
  arch: string,
): Extract<CodexExecutableProbe, { state: 'no-entry' }> {
  return {
    state: 'no-entry',
    error: error instanceof Error ? error : new Error(String(error)),
    platform,
    arch,
  };
}

/**
 * @internal Whether the Codex SDK resolves from one of codex-12's SDK
 * anchors, apart from its final fallback to this module's own scope.
 */
export function codexSdkResolves(
  resolution: CodexBinPathResolutionDeps = {},
): boolean {
  const { baseRequire, importMetaResolve } = codexResolutionScope(resolution);
  return codexSdkAnchors(importMetaResolve, baseRequire, []).length > 0;
}

/**
 * @internal Look for the native binary the Codex SDK's launcher would
 * spawn: the launcher must support this platform (else `unsupported`), its
 * entry must resolve by codex-12's routes (else `no-entry`), and codex-64's
 * lookup must find the binary (else its platform package is `missing`).
 */
export function probeCodexExecutable(
  lookup: CodexExecutableLookup = {},
): CodexExecutableProbe {
  const platform = lookup.platform ?? process.platform;
  const arch = lookup.arch ?? process.arch;
  const candidate = codexExecutableCandidate(platform, arch);
  if (candidate === undefined) return { state: 'unsupported', platform, arch };
  let launcherPath: string;
  try {
    launcherPath = resolveCodexEntry(lookup.resolution);
  } catch (error) {
    return codexEntryFailure(error, platform, arch);
  }
  const path = locateCodexExecutable({ launcherPath, platform, arch });
  return path === undefined
    ? { state: 'missing', package: candidate.package, platform, arch }
    : { state: 'present', path, launcherPath };
}
