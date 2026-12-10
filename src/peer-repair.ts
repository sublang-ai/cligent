// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  realpathSync,
} from 'node:fs';
import { devNull } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  packageManagerCommand,
  packageManagerInvocation,
  readJsonObject,
} from './npm-repair-command.js';
import { npmProjectRepair } from './npm-project-repair.js';
import { isPnpmSharedStore } from './pnpm-global-group.js';
import { pnpmPeerRepair } from './pnpm-peer-repair.js';
import type { RuntimeTarget } from './runtime-targets.js';
import type { RuntimeRepairGuidance } from './runtime-verdict.js';
import type { SdkObservation } from './runtime-version.js';

/** This package's root as seen by the running loader. */
export function cligentRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

function ancestors(path: string): string[] {
  const dirs = [path];
  while (dirname(path) !== path) {
    path = dirname(path);
    dirs.push(path);
  }
  return dirs;
}

function inside(root: string, path: string): boolean {
  const entry = relative(root, path);
  return (
    !!entry &&
    entry !== '..' &&
    !entry.startsWith(`..${sep}`) &&
    !isAbsolute(entry)
  );
}

function isDependencyTree(path: string): boolean {
  const name = basename(path);
  return (
    (process.platform === 'win32' ? name.toLowerCase() : name) ===
    'node_modules'
  );
}

function manual(
  target: RuntimeTarget,
  location: string,
  fault?: 'absent' | 'floor' | 'native' | 'probe',
): RuntimeRepairGuidance {
  return {
    kind: 'manual',
    location,
    instruction:
      fault === 'probe'
        ? `Inspect ${target.package} and the dependencies it loads in the installation at ${location}.`
        : `Use the package manager for the installation at ${location} to supply ${target.repairSpec} in a dependency tree its Cligent can resolve.`,
  };
}

function host(
  path: string,
  manifest = readJsonObject(join(path, 'package.json')),
): RuntimeRepairGuidance {
  const name = manifest?.productName ?? manifest?.name;
  return {
    kind: 'host',
    owner: typeof name === 'string' ? name : basename(path),
    path,
  };
}

/** Electron applications can ship dependencies in an archive, its unpacked
 * companion, or the unpackaged app directory under process.resourcesPath. */
function packagedHost(modulePath: string): RuntimeRepairGuidance | undefined {
  const archive = ancestors(modulePath).find((p) =>
    /\.asar(?:\.unpacked)?$/i.test(basename(p)),
  );
  if (archive) {
    const app = archive.replace(/\.unpacked$/i, '');
    return host(
      existsSync(app) ? app : archive,
      readJsonObject(join(app, 'package.json')) ??
        readJsonObject(join(archive, 'package.json')),
    );
  }
  const resources = (process as NodeJS.Process & { resourcesPath?: string })
    .resourcesPath;
  if (process.versions.electron && resources) {
    const app = join(resources, 'app');
    if (inside(app, modulePath)) return host(app);
  }
}

function declaresPeer(
  manifest: Record<string, unknown>,
  name: string,
): boolean {
  // Published dev dependencies and optional peers do not install a private
  // runtime. A host's ordinary and optional dependencies do.
  return ['dependencies', 'optionalDependencies'].some((field) => {
    const entries = manifest[field];
    return (
      entries !== null &&
      typeof entries === 'object' &&
      Object.hasOwn(entries, name)
    );
  });
}

function isInstalledPackage(directory: string): boolean {
  const parent = dirname(directory);
  return (
    (isDependencyTree(parent) && !/^[@.]/.test(basename(directory))) ||
    (basename(parent).startsWith('@') && isDependencyTree(dirname(parent)))
  );
}

function managedProject(
  root: string,
  manifest: Record<string, unknown>,
): boolean {
  const manager = manifest.packageManager;
  if (typeof manager === 'string') return !/^npm(?:@|$)/.test(manager);
  const devEngines = manifest.devEngines as
    { packageManager?: { name?: unknown } } | undefined;
  const required = devEngines?.packageManager?.name;
  if (typeof required === 'string' && required !== 'npm') return true;
  // A repository may intentionally support both npm and pnpm with two
  // lockfiles. The installed tree and an explicit manager take precedence.
  if (
    existsSync(join(root, 'npm-shrinkwrap.json')) ||
    existsSync(join(root, 'package-lock.json'))
  )
    return false;
  return [
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'yarn.lock',
    'bun.lock',
    'bun.lockb',
  ].some((name) => existsSync(join(root, name)));
}

function managedTree(root: string, dirs: readonly string[]): boolean {
  return (
    dirs.some(
      (p) =>
        ['.pnpm', '.pnpm-store', '.yarn', '.bun', '_npx', '_cacache'].includes(
          basename(p),
        ) ||
        (basename(p) === '.store' && isDependencyTree(dirname(p))),
    ) ||
    [
      'node_modules/.modules.yaml',
      'node_modules/.pnpm',
      'node_modules/.store',
      'node_modules/.yarn-state.yml',
      'node_modules/.bun',
      '.pnp.cjs',
    ].some((name) => existsSync(join(root, name)))
  );
}

/** Ask the installed npm for its manifest-based local prefix. The command
 * leaves the tree and its lockfiles untouched, and honors npm's own glob and
 * exclusion rules even when an ancestor lock describes an older workspace. */
function npmLocalPrefix(project: string): string | undefined {
  const npm = packageManagerInvocation('npm');
  if (!npm) return;
  const [program, ...entry] = npm;
  const result = spawnSync(
    program,
    [
      ...entry,
      'prefix',
      '--global=false',
      '--location=project',
      '--offline',
      '--ignore-scripts',
      '--logs-max=0',
      '--update-notifier=false',
      '--userconfig',
      join(devNull, 'user.npmrc'),
      '--globalconfig',
      join(devNull, 'global.npmrc'),
    ],
    {
      cwd: project,
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 64 * 1024,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) => !/^npm_config_/i.test(name),
          ),
        ),
        COREPACK_ENABLE_AUTO_PIN: '0',
        COREPACK_ENABLE_NETWORK: '0',
      },
    },
  );
  if (result.status !== 0 || result.error) return;
  const prefix = result.stdout.replace(/\r?\n$/, '');
  if (!isAbsolute(prefix)) return;
  try {
    return realpathSync(prefix);
  } catch {
    return;
  }
}

function workspaceRepair(
  project: string,
  manifest: Record<string, unknown>,
  adapter: string,
  target: RuntimeTarget,
): RuntimeRepairGuidance | undefined {
  let workspace = project;
  if (manifest.workspaces === undefined) {
    const candidates = ancestors(project)
      .slice(1)
      .filter(
        (dir) =>
          readJsonObject(join(dir, 'package.json'))?.workspaces !== undefined,
      );
    if (!candidates.length) return;
    const prefix = npmLocalPrefix(project);
    if (prefix && !relative(project, prefix)) return;
    const owner = prefix && candidates.find((dir) => !relative(dir, prefix));
    if (!owner) return manual(target, project);
    workspace = owner;
  }
  return {
    kind: 'manual',
    location: workspace,
    instruction: `Use the package manager for the workspace at ${workspace} to supply ${target.repairSpec} to the project that uses Cligent at ${adapter}.`,
  };
}

/** npm can prune an extraneous Cligent or its enclosing host. Establish that
 * the defining manifest actually installs the adapter, including hoisted
 * transitive dependencies in a project without a lockfile. */
function projectIncludesAdapter(
  project: string,
  manifest: Record<string, unknown>,
  adapter: string,
): boolean {
  const pending = new Map([[project, manifest]]);
  for (const [directory, pkg] of pending) {
    const fields = ['dependencies', 'optionalDependencies', 'peerDependencies'];
    if (directory === project) fields.push('devDependencies');
    const search = ancestors(directory).filter(
      (p) => (p === project || inside(project, p)) && !isDependencyTree(p),
    );
    for (const field of fields) {
      const entries = pkg[field];
      if (!entries || typeof entries !== 'object') continue;
      for (const name of Object.keys(entries)) {
        if (!/^(?:@[^./\\\s][^/\\\s]*\/)?[^@./\\\s][^/\\\s]*$/.test(name))
          continue;
        const tree = search.find((p) =>
          existsSync(join(p, 'node_modules', name)),
        );
        if (!tree) continue;
        const selected = join(tree, 'node_modules', name);
        if (selected === adapter) return true;
        if (pending.has(selected)) continue;
        // A linked workspace or vendored package resolves from its own
        // physical directory. Never follow an unrelated global install.
        let physical: string;
        try {
          physical = realpathSync(selected);
        } catch {
          continue;
        }
        if (physical === adapter) return true;
        if (pending.has(physical) || !inside(project, physical)) continue;
        const child = readJsonObject(join(physical, 'package.json'));
        if (child) pending.set(physical, child);
      }
    }
  }
  return false;
}

/** A dangling link or unreadable entry cannot establish a clean prefix. */
function hasEntry(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}

/** Reject links into another installation and unwritable npm destinations,
 * including a read-only manifest or lock beside a writable node_modules. */
function writable(path: string): boolean {
  try {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return true;
    if (info.isSymbolicLink() || !(info.mode & 0o222)) return false;
    accessSync(
      path,
      constants.W_OK | (info.isDirectory() ? constants.X_OK : 0),
    );
    return true;
  } catch {
    return false;
  }
}

export function peerRepair(
  target: RuntimeTarget,
  fault: 'absent' | 'floor' | 'native' | 'probe',
  observation: SdkObservation,
): RuntimeRepairGuidance {
  const packaged = packagedHost(fileURLToPath(import.meta.url));
  if (packaged) return packaged;
  const moduleRoot = cligentRoot();
  let adapter: string;
  try {
    adapter = realpathSync(moduleRoot);
  } catch {
    return manual(target, moduleRoot, fault);
  }
  if (relative(adapter, moduleRoot)) {
    // A loader preserving symlinks can search from a different tree. Only
    // advise a command when the physical destination is demonstrably visible.
    return packagedHost(adapter) ?? manual(target, adapter, fault);
  }
  const dirs = ancestors(adapter);
  const trees = dirs.filter(isDependencyTree);
  const outerTree = trees.at(-1);
  const root = outerTree ? dirname(outerTree) : adapter;
  const manifestPath = join(root, 'package.json');
  const manifest = readJsonObject(manifestPath);
  const projectTree = join(root, 'node_modules');
  const localLocks = [
    join(root, 'package-lock.json'),
    join(root, 'npm-shrinkwrap.json'),
    join(projectTree, '.package-lock.json'),
  ];

  // The nearest installed package that owns a private copy or declares the
  // SDK must be repaired by the host. Skip Cligent's own descriptor: an
  // optional peer there is precisely what a consuming installation supplies.
  for (const dir of dirs) {
    if (dir === root || dir === outerTree) break;
    if (!isInstalledPackage(dir)) continue;
    const owner = readJsonObject(join(dir, 'package.json'));
    if (!owner) return manual(target, root, fault);
    if (
      (dir === adapter && owner.name !== '@sublang/cligent') ||
      (dir !== adapter && declaresPeer(owner, target.package)) ||
      (observation.sdk && inside(dir, observation.sdk.tree))
    ) {
      return host(dir, owner);
    }
  }

  const pnpm = pnpmPeerRepair(adapter, target, fault, observation);
  if (pnpm) return pnpm;
  if (fault === 'probe') return manual(target, root, fault);
  if (dirs.some(isPnpmSharedStore)) {
    return {
      kind: 'manual',
      location: adapter,
      instruction: `Cligent at ${adapter} is in a shared pnpm store. Supply ${target.repairSpec} through the consuming project, or reinstall its global entry and SDKs together through pnpm.`,
    };
  }
  if (managedTree(root, dirs) || (manifest && managedProject(root, manifest)))
    return manual(target, root);
  if (manifest) {
    const workspace = workspaceRepair(root, manifest, adapter, target);
    if (workspace) return workspace;
  }
  if (observation.sdk) {
    const { directory, tree } = observation.sdk;
    const atDestination = relative(projectTree, tree) === '';
    // A nearer SDK may live outside the destination tree, for example in a
    // checkout's src/node_modules. Adding a root SDK won't shadow that copy.
    if (
      (!atDestination && inside(root, tree)) ||
      (atDestination && relative(directory, join(tree, target.package)))
    )
      return manual(target, root);
  }

  const scope = target.package.startsWith('@')
    ? dirname(join(projectTree, target.package))
    : projectTree;
  if (
    ![root, projectTree, scope, join(projectTree, target.package)].every(
      writable,
    )
  )
    return manual(target, root);

  if (manifest) {
    if (
      !outerTree &&
      (manifest.name !== '@sublang/cligent' ||
        !existsSync(join(root, 'src', 'adapters')))
    )
      return manual(target, root);
    if (![manifestPath, ...localLocks].every(writable))
      return manual(target, root);
    if (outerTree && !projectIncludesAdapter(root, manifest, adapter))
      return manual(target, root);
    return npmProjectRepair(
      root,
      manifest,
      target,
      fault === 'native',
      adapter,
    );
  }

  // npm leaves local locks and local bin links out of a global installation.
  // In particular, a detached local tree on Windows has the same path shape.
  if (
    !outerTree ||
    [manifestPath, ...localLocks, join(projectTree, '.bin')].some(hasEntry)
  )
    return manual(target, root);
  const prefix =
    process.platform === 'win32'
      ? root
      : basename(root) === 'lib'
        ? dirname(root)
        : undefined;
  if (!prefix || !writable(prefix)) return manual(target, root);
  const npm = packageManagerInvocation('npm');
  if (!npm) {
    return {
      kind: 'manual',
      location: prefix,
      instruction: `A usable npm CLI could not be identified. Restore npm and install ${target.repairSpec} globally in the prefix at ${prefix}.`,
    };
  }
  const optional =
    target.package === '@anthropic-ai/claude-agent-sdk' ||
    target.package === '@openai/codex-sdk';
  return {
    kind: 'command',
    location: prefix,
    destinationTree: projectTree,
    commands: [
      packageManagerCommand(npm, [
        'install',
        '-g',
        '--prefix',
        prefix,
        ...(optional ? ['--include=optional'] : []),
        target.repairSpec,
      ]),
    ],
  };
}
