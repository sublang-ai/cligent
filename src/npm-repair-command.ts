// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { shellQuote } from './app/shared/shell.js';

const { satisfies } = createRequire(import.meta.url)('semver') as {
  satisfies(version: string, range: string): boolean;
};

export function readJsonObject(
  file: string,
): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    // A manifest or lock we cannot read cannot establish repair ownership.
  }
  return undefined;
}

export type PackageManagerInvocation = readonly [
  program: string,
  ...prefix: string[],
];

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Use a real Windows CLI file, independent of batch parsing and script policy. */
export function packageManagerInvocation(
  manager: 'npm' | 'pnpm',
): PackageManagerInvocation | undefined {
  if (process.platform !== 'win32') return [manager];
  const node = process.execPath;
  const standaloneNode =
    !process.versions.electron && basename(node).toLowerCase() === 'node.exe';
  const path = (process.env.PATH ?? process.env.Path ?? '')
    .split(delimiter)
    .map((directory) => directory.replace(/^"(.*)"$/, '$1'))
    .filter(isAbsolute);
  if (standaloneNode) path.push(dirname(node));
  const binEntries =
    manager === 'npm' ? ['bin/npm-cli.js'] : ['bin/pnpm.cjs', 'bin/pnpm.mjs'];
  for (const directory of new Set(path)) {
    if (manager === 'pnpm') {
      const exe = join(directory, 'pnpm.exe');
      if (isFile(exe)) return [exe];
    }
    if (!standaloneNode) continue;
    const root = join(directory, 'node_modules', manager);
    const manifest = readJsonObject(join(root, 'package.json'));
    if (manifest?.name !== manager) continue;
    const bins = manifest.bin as Record<string, unknown> | undefined;
    const engines = manifest.engines as Record<string, unknown> | undefined;
    const entry = binEntries.find((candidate) => bins?.[manager] === candidate);
    if (
      !entry ||
      (typeof engines?.node === 'string' &&
        !satisfies(process.versions.node, engines.node))
    )
      continue;
    const cli = join(root, entry);
    if (isFile(cli)) return [node, cli];
  }
}

function powerShellLiteral(arg: string): string {
  // PowerShell treats these four typographic characters as single quotes.
  return "'" + arg.replace(/['‘’‚‛]/g, '$&$&') + "'";
}

/** Operands for the native POSIX shell or Windows PowerShell. */
export function packageManagerCommand(
  [program, ...prefix]: PackageManagerInvocation,
  args: readonly string[],
): string {
  if (process.platform === 'win32') {
    const operands = args.map((arg) => {
      if (/^[a-zA-Z0-9_./:=\\-]+$/.test(arg)) return arg;
      // The only operands that can end in a backslash are directory paths.
      // A final dot preserves the directory without escaping a native quote.
      return powerShellLiteral(arg.endsWith('\\') ? `${arg}.` : arg);
    });
    return [
      '&',
      powerShellLiteral(program),
      ...prefix.map(powerShellLiteral),
      ...operands,
    ].join(' ');
  }
  const quote = (arg: string) => {
    if (arg === '--save-prefix=>=') return '--save-prefix=">="';
    return shellQuote(arg);
  };
  return [program, ...prefix.map(quote), ...args.map(quote)].join(' ');
}
