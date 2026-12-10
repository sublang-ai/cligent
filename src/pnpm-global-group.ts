// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { parse } from 'yaml';
import { readJsonObject } from './npm-repair-command.js';

type JsonObject = Record<string, unknown>;

interface PnpmPackage {
  directory: string;
  manifest: JsonObject;
}

interface GlobalMember extends PnpmPackage {
  alias: string;
  bins: ReadonlyMap<string, string>;
}

export interface PnpmGlobalMember extends GlobalMember {
  specifier: string;
  locked: JsonObject;
  resolution?: JsonObject;
}

interface ActiveGroup {
  directory: string;
  link: string;
  members: readonly PnpmGlobalMember[];
}

export interface PnpmGlobalGroup extends ActiveGroup {
  root: string;
  bin: string;
  entry: PnpmGlobalMember;
  cligentPath: readonly PnpmPackage[];
  otherGroups: readonly {
    link: string;
    members: readonly GlobalMember[];
  }[];
}

const activeHash = /^[a-f0-9]{64}$/;
// pnpm 11 uses a PID and timestamp, with a random suffix in later releases.
// pnpm 12 adds a hexadecimal counter to its PID and nanosecond timestamp.
const installSlot = /^[a-f0-9]+-[a-f0-9]+(?:-[a-f0-9]+)?$/;
const packageName = /^(?:@[a-z0-9_~.-]+\/)?[a-z0-9~][a-z0-9_~.-]*$/i;

/** The shared virtual store can serve several unrelated installations. */
export function isPnpmSharedStore(directory: string): boolean {
  return (
    basename(directory) === 'links' && basename(dirname(directory)) === 'v11'
  );
}

function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function* ancestors(path: string): Iterable<string> {
  for (let directory = path; ; directory = dirname(directory)) {
    yield directory;
    if (dirname(directory) === directory) return;
  }
}

function inside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return (
    !!path && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
  );
}

function layoutSlot(path: string): string | undefined {
  for (const directory of ancestors(dirname(path))) {
    const slot = dirname(directory);
    const name = basename(slot);
    if (
      basename(directory) === 'node_modules' &&
      basename(dirname(slot)) === 'v11' &&
      (activeHash.test(name) || installSlot.test(name))
    ) {
      return slot;
    }
  }
}

function declaredBins(
  directory: string,
  manifest: JsonObject,
): Map<string, string> {
  const bins = new Map<string, string>();
  if (!manifest.bin && object(manifest.directories).bin) {
    throw new Error('Cannot verify directory-based bin ownership');
  }
  const entries =
    typeof manifest.bin === 'string'
      ? [[String(manifest.name), manifest.bin]]
      : Object.entries(object(manifest.bin));
  for (const [name, path] of entries) {
    const bin = name.startsWith('@') ? name.slice(name.indexOf('/') + 1) : name;
    if (
      bin &&
      bin !== '.' &&
      bin !== '..' &&
      (bin === '$' || encodeURIComponent(bin) === bin) &&
      typeof path === 'string' &&
      !isAbsolute(path) &&
      inside(directory, join(directory, path))
    ) {
      bins.set(bin, path);
    }
  }
  return bins;
}

function lockedResolution(
  lock: JsonObject,
  name: string,
  version: string,
): JsonObject | undefined {
  const packages = object(lock.packages);
  for (const reference of [`${name}@${version}`, version]) {
    // A snapshot may carry a peer suffix while packages records the source
    // without it. Use keys rather than splitting file names on parentheses.
    if (!Object.hasOwn(object(lock.snapshots), reference)) continue;
    const key = Object.keys(packages)
      .filter((key) => reference === key || reference.startsWith(`${key}(`))
      .sort((a, b) => b.length - a.length)[0];
    const resolution = key ? object(packages[key]).resolution : undefined;
    if (resolution !== undefined) return object(resolution);
  }
}

function groupMembers(
  directory: string,
): (GlobalMember & { specifier: string })[] {
  const manifest = readJsonObject(join(directory, 'package.json'));
  if (!manifest) throw new Error('Unknown pnpm global group');
  const dependencies = Object.entries(object(manifest.dependencies));
  return dependencies.map(([alias, specifier]) => {
    if (!packageName.test(alias) || typeof specifier !== 'string') {
      throw new Error('Unrecognized pnpm global member');
    }
    const installed = realpathSync(join(directory, 'node_modules', alias));
    const pkg = readJsonObject(join(installed, 'package.json'));
    if (
      !pkg ||
      typeof pkg.name !== 'string' ||
      typeof pkg.version !== 'string'
    ) {
      throw new Error('Unknown pnpm global member version');
    }
    return {
      alias,
      specifier,
      directory: installed,
      manifest: pkg,
      bins: declaredBins(installed, pkg),
    };
  });
}

function readActiveGroup(directory: string, link: string): ActiveGroup {
  const dependencies = groupMembers(directory);
  const lock = object(
    parse(readFileSync(join(directory, 'pnpm-lock.yaml'), 'utf8')),
  );
  const locked = object(object(object(lock.importers)['.']).dependencies);
  if (
    !dependencies.length ||
    Object.keys(locked).length !== dependencies.length
  ) {
    throw new Error('Inconsistent pnpm global manifest and lock');
  }
  const members = dependencies.map((member): PnpmGlobalMember => {
    const selected = object(locked[member.alias]);
    if (
      selected.specifier !== member.specifier ||
      typeof selected.version !== 'string'
    ) {
      throw new Error('Unrecognized pnpm global member');
    }
    return {
      ...member,
      locked: selected,
      resolution: lockedResolution(
        lock,
        String(member.manifest.name),
        selected.version,
      ),
    };
  });
  return { directory, link, members };
}

function installedDependency(
  directory: string,
  name: string,
): string | undefined {
  for (const parent of ancestors(directory)) {
    if (basename(parent) === 'node_modules') continue;
    const candidate = join(parent, 'node_modules', name);
    if (statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) {
      return realpathSync(candidate);
    }
  }
}

function owningPath(
  entry: PnpmPackage,
  adapter: string,
): PnpmPackage[] | 'ambiguous' | undefined {
  const packages = new Map([[entry.directory, entry]]);
  const parents = new Map<string, Set<string>>();
  for (const [directory, { manifest }] of packages) {
    if (directory === adapter) continue;
    const names = Object.keys({
      ...object(manifest.dependencies),
      ...object(manifest.optionalDependencies),
      ...object(manifest.peerDependencies),
    });
    for (const name of names) {
      if (!packageName.test(name)) continue;
      const selected = installedDependency(directory, name);
      if (!selected || selected === entry.directory) continue;
      if (!packages.has(selected)) {
        const child = readJsonObject(join(selected, 'package.json'));
        if (!child) return 'ambiguous';
        packages.set(selected, { directory: selected, manifest: child });
      }
      const previous = parents.get(selected) ?? new Set<string>();
      previous.add(directory);
      parents.set(selected, previous);
    }
  }
  if (!packages.has(adapter)) return;
  const path: PnpmPackage[] = [];
  const seen = new Set<string>();
  for (let directory = adapter; ;) {
    const pkg = packages.get(directory);
    if (!pkg || seen.has(directory)) return 'ambiguous';
    path.push(pkg);
    if (directory === entry.directory) return path.reverse();
    const previous = parents.get(directory);
    if (previous?.size !== 1) return 'ambiguous';
    seen.add(directory);
    directory = [...previous][0]!;
  }
}

function slashes(path: string): string {
  return sep === '\\' ? path.replaceAll('\\', '/') : path;
}

function originalEntry(entry: string): string | undefined {
  // Node normalizes argv[1]. Its report retains the original operand,
  // including the shim's bin directory before any `..` segments.
  const report = object(process.report?.getReport());
  const commandLine = object(report.header).commandLine;
  if (!Array.isArray(commandLine)) return;
  const raw = commandLine.at(1 - process.argv.length);
  if (typeof raw !== 'string') return;
  if (isAbsolute(raw)) return resolve(raw) === entry ? slashes(raw) : undefined;
  for (const cwd of [process.cwd(), process.env.PWD]) {
    if (cwd && isAbsolute(cwd) && resolve(cwd, raw) === entry) {
      return `${slashes(cwd)}/${slashes(raw)}`;
    }
  }
}

function shimPointsAt(file: string, groupSlot: string, entry: string): boolean {
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info?.isSymbolicLink()) {
    return entryInGroup(
      resolve(dirname(file), readlinkSync(file)),
      groupSlot,
      entry,
    );
  }
  if (!info?.isFile() || info.size > 8192) return false;
  const script = readFileSync(file, 'utf8');
  const target = /^# cmd-shim-target=([^\r\n]+)\r?$/m.exec(script)?.[1];
  if (
    !script.startsWith('#!/bin/sh\n') ||
    !target ||
    !isAbsolute(target) ||
    !entryInGroup(target, groupSlot, entry)
  )
    return false;
  const invocations = script
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('#') && /\s"\$@"$/.test(line));
  return (
    invocations.length > 0 &&
    invocations.every((line) => {
      const legacy =
        /"\$basedir(?:_abs|_win)?\/([^"\\$`]+)"\s+"\$@"$/.exec(line)?.[1];
      // Recent shims concatenate the real bin directory and a single-quoted
      // relative path, escaping an embedded apostrophe with '\''.
      const quoted =
        /"\$basedir_(?:abs|win)"\/'((?:[^']|'\\'')*)'\s+"\$@"$/.exec(line)?.[1];
      const argument = legacy ?? quoted?.replaceAll("'\\''", "'");
      return (
        !!argument &&
        !isAbsolute(argument) &&
        entryInGroup(resolve(dirname(file), argument), groupSlot, entry)
      );
    })
  );
}

function entryInGroup(
  target: string,
  groupSlot: string,
  entry: string,
): boolean {
  const slot = layoutSlot(target);
  return (
    !!slot &&
    realpathSync(slot) === realpathSync(groupSlot) &&
    realpathSync(target) === realpathSync(entry)
  );
}

function originalBin(
  entry: string,
  slot: string,
  name: string,
): string | undefined {
  const clean = (value: string) =>
    value.replaceAll('/./', '/').replaceAll(/(?<=.)\/{2,}/g, '/');
  const original = originalEntry(entry);
  const raw = original && clean(original);
  if (!raw) return;
  const [prefix] = raw.split(/\/\.\.(?:\/|$)/, 1);
  const start = prefix === raw ? dirname(slot) : prefix!;
  const matches = new Set<string>();
  for (const candidate of ancestors(start)) {
    const bin = resolve(candidate);
    const argument = `${slashes(bin)}/${slashes(relative(bin, entry))}`;
    if (clean(argument) !== raw) continue;
    if (shimPointsAt(join(bin, name), slot, entry))
      matches.add(realpathSync(bin));
  }
  if (matches.size === 1) return [...matches][0];
}

function ownBinSlots(bin: string, group: ActiveGroup): boolean {
  for (const { alias, bins } of group.members) {
    for (const [name, path] of bins) {
      const file = join(bin, name);
      const target = join(group.directory, 'node_modules', alias, path);
      if (
        lstatSync(file, { throwIfNoEntry: false }) &&
        !shimPointsAt(file, group.directory, target)
      )
        return false;
      if (process.platform !== 'win32') continue;
      if (lstatSync(`${file}.exe`, { throwIfNoEntry: false })) return false;
      for (const extension of ['.cmd', '.ps1']) {
        const shim = file + extension;
        const info = lstatSync(shim, { throwIfNoEntry: false });
        if (!info) continue;
        if (!info.isFile() || info.size > 8192) return false;
        const script = readFileSync(shim, 'utf8');
        const argumentsPattern =
          extension === '.cmd'
            ? /"%~dp0\\([^"\r\n]+)"(?=[^\r\n]*%\*)/g
            : /"\$basedir\/([^"\r\n]+)"(?=[^\r\n]*\$args)/g;
        if (
          ![...script.matchAll(argumentsPattern)].some((match) =>
            entryInGroup(resolve(bin, match[1]!), group.directory, target),
          )
        )
          return false;
      }
    }
  }
  return true;
}

/** Early pnpm 11 shims point at physical group directories. Newer shims
 * point through active hash links. Either identifies the group even when
 * the package itself resolves into the shared virtual store. */
export function findPnpmGlobalGroup(
  adapter: string,
): PnpmGlobalGroup | { root: string; ambiguous: true } | undefined {
  const entry = process.argv[1];
  const slot = entry && isAbsolute(entry) ? layoutSlot(entry) : undefined;
  const adapterSlot = layoutSlot(adapter);
  const hint = slot ?? adapterSlot;
  if (!hint) return;
  const ambiguous = { root: dirname(dirname(hint)), ambiguous: true as const };
  if (!slot || !entry) return ambiguous;
  try {
    const root = realpathSync(dirname(dirname(slot)));
    const layout = realpathSync(dirname(slot));
    const directory = realpathSync(slot);
    const physicalEntry = realpathSync(entry);
    const groups = readdirSync(layout, { withFileTypes: true })
      .filter((candidate) => candidate.isSymbolicLink())
      .map((candidate) => {
        const link = join(layout, candidate.name);
        const directory = realpathSync(link);
        if (
          dirname(directory) !== layout ||
          !installSlot.test(basename(directory))
        ) {
          throw new Error('Unrecognized pnpm global group');
        }
        return { link, directory };
      });
    const matching = groups.filter((group) => group.directory === directory);
    const [registration] = matching;
    if (
      matching.length !== 1 ||
      !registration ||
      !activeHash.test(basename(registration.link)) ||
      (activeHash.test(basename(slot)) &&
        basename(slot) !== basename(registration.link))
    )
      return ambiguous;

    const group = readActiveGroup(directory, registration.link);
    const owners = group.members.flatMap((member) =>
      [...member.bins].flatMap(([name, file]) =>
        join(slot, 'node_modules', member.alias, file) === entry &&
        inside(member.directory, physicalEntry)
          ? [{ member, name }]
          : [],
      ),
    );
    const [owner] = owners;
    if (!owner || owners.length !== 1) return ambiguous;
    const bin = originalBin(entry, slot, owner.name);
    if (!bin) return ambiguous;
    const cligentPath = owningPath(owner.member, adapter);
    if (cligentPath === 'ambiguous') return ambiguous;
    if (!cligentPath) {
      // A launcher can load a separate project's Cligent by absolute path.
      // Keep ownership uncertain for copies physically tied to a pnpm tree.
      const sharedStore = [...ancestors(adapter)].some(isPnpmSharedStore);
      const memberCopy = group.members.some(
        ({ directory }) => directory === adapter || inside(directory, adapter),
      );
      return adapterSlot || sharedStore || memberCopy ? ambiguous : undefined;
    }
    if (!ownBinSlots(bin, group)) return ambiguous;
    return {
      ...group,
      root,
      bin,
      entry: owner.member,
      cligentPath,
      otherGroups: groups
        .filter((other) => other !== registration)
        .map(({ link, directory }) => ({
          link,
          members: groupMembers(directory),
        })),
    };
  } catch {
    return ambiguous;
  }
}
