// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';

export const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
export const productionInstallOptions = [
  '--omit=dev',
  '--include=prod',
  '--include=optional',
  '--include=peer',
  '--ignore-scripts=false',
  '--legacy-peer-deps=false',
  '--no-audit',
  '--no-fund',
];

export function runPrintedRepair(run, observation, options) {
  const { guidance } = observation.verdict.repair;
  assert.equal(guidance.kind, 'command', observation.directError);
  assert.ok(guidance.commands.length > 0);
  const printed = observation.directError
    .split(/\r?\n/)
    .filter((line) => guidance.commands.includes(line));
  assert.deepEqual(printed, guidance.commands);
  for (const command of printed) {
    if (process.platform === 'win32') {
      const script =
        command +
        '\nif ($null -eq $LASTEXITCODE) { exit 1 }\nexit $LASTEXITCODE';
      run(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-EncodedCommand',
          Buffer.from(script, 'utf16le').toString('base64'),
        ],
        options,
      );
    } else {
      run('/bin/sh', ['-c', command], options);
    }
  }
}
