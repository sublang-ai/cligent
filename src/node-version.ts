// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createRequire } from 'node:module';

const { Range } = createRequire(import.meta.url)('semver') as {
  Range: new (
    range: string,
    options: { includePrerelease: boolean },
  ) => { test(version: string): boolean };
};

export function nodeVersionMismatch(
  range: unknown,
  version = process.versions.node,
): boolean {
  if (typeof range !== 'string') return false;

  try {
    // Use the same prerelease handling as npm's engines check.
    return !new Range(range, { includePrerelease: true }).test(version);
  } catch {
    return false;
  }
}
