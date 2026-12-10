// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { shellQuote } from './app/shared/shell.js';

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

/** Operands for the native POSIX shell or Windows PowerShell. */
export function packageManagerCommand(
  manager: 'npm' | 'pnpm',
  args: readonly string[],
): string {
  if (process.platform === 'win32') {
    // PowerShell treats these four typographic characters as single quotes.
    const operands = args.map((arg) =>
      /^[a-zA-Z0-9_./:=\\-]+$/.test(arg)
        ? arg
        : "'" + arg.replace(/['‘’‚‛]/g, '$&$&') + "'",
    );
    // A .cmd shim would pass PowerShell's arguments through cmd.exe again.
    return [manager + '.ps1', ...operands].join(' ');
  }
  const quote = (arg: string) => {
    if (arg === '--save-prefix=>=') return '--save-prefix=">="';
    return shellQuote(arg);
  };
  return [manager, ...args.map(quote)].join(' ');
}

export function npmCommand(args: readonly string[]): string {
  return packageManagerCommand('npm', args);
}
