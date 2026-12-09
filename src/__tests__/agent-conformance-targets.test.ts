// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { inspectClaudeSdkSelectedBinary } from '../../scripts/verify-agent-targets.mjs';
import { AGENT_RUNTIME_TARGETS } from '../runtime-targets.js';

const ciCliInstall = [
  'npm install -g',
  ...[...AGENT_RUNTIME_TARGETS.gemini, ...AGENT_RUNTIME_TARGETS.opencode]
    .filter((target) => target.kind === 'cli')
    .map((target) => `${target.package}@${target.tested}`),
].join(' ');

interface WorkflowStep {
  env?: Record<string, string>;
  name?: string;
  run?: string;
}

interface Workflow {
  jobs?: {
    acceptance?: {
      needs?: string | string[];
      steps?: WorkflowStep[];
    };
    distributable?: {
      steps?: WorkflowStep[];
    };
  };
}

describe('agent SDK and CLI conformance targets', () => {
  it('does not invent a Claude binary identity from anonymous SDK metadata', () => {
    expect(
      inspectClaudeSdkSelectedBinary(
        { claudeCodeVersion: 'reported-version' },
        { version: 'reported-version' },
      ),
    ).toEqual({
      identity: 'unreported',
      version: 'reported-version',
      consistency: 'verified',
    });
    expect(
      inspectClaudeSdkSelectedBinary(
        { claudeCodeVersion: 'reported-version' },
        {
          version: 'reported-version',
          platforms: {
            'linux-x64': { binary: 'claude' },
            'linux-x64-musl': { binary: 'different-binary' },
          },
        },
        { platform: 'linux', arch: 'x64' },
      ).identity,
    ).toBe('unreported');
  });

  it('rejects disagreeing Claude SDK-selected binary versions', () => {
    expect(() =>
      inspectClaudeSdkSelectedBinary(
        { claudeCodeVersion: 'package-version' },
        { version: 'manifest-version' },
      ),
    ).toThrow(
      'Claude SDK selected-binary manifest: expected package-version, received manifest-version',
    );
  });

  it('reports each absent Claude version datum without fabrication', () => {
    expect(
      inspectClaudeSdkSelectedBinary({ claudeCodeVersion: 'package-only' }, {}),
    ).toEqual({
      identity: 'unreported',
      version: 'package-only',
      consistency: 'unreported',
    });
    expect(
      inspectClaudeSdkSelectedBinary({}, { version: 'manifest-only' }),
    ).toEqual({
      identity: 'unreported',
      version: 'manifest-only',
      consistency: 'unreported',
    });
    expect(inspectClaudeSdkSelectedBinary({}, {})).toEqual({
      identity: 'unreported',
      version: 'unreported',
      consistency: 'unreported',
    });
  });

  it('verifies exact manifest, lock, and installed SDK versions', () => {
    const result = spawnSync(
      process.execPath,
      ['scripts/verify-agent-targets.mjs', '--sdk-only'],
      {
        cwd: new URL('../..', import.meta.url),
        encoding: 'utf8',
      },
    );

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    const claudeSdkManifest = JSON.parse(
      readFileSync(
        new URL(
          '../../node_modules/@anthropic-ai/claude-agent-sdk/package.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as Record<string, unknown>;
    const claudeBinaryManifest = JSON.parse(
      readFileSync(
        new URL(
          '../../node_modules/@anthropic-ai/claude-agent-sdk/manifest.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as Record<string, unknown>;
    const selectedBinary = inspectClaudeSdkSelectedBinary(
      claudeSdkManifest,
      claudeBinaryManifest,
    );
    expect(result.stdout).toContain(
      `Claude SDK selected binary: identity=${selectedBinary.identity}, version=${selectedBinary.version}, consistency=${selectedBinary.consistency}.`,
    );
    expect(result.stdout).toContain('Agent conformance targets verified.');
  });

  it('runs the executable verifier after installing exact CI CLIs', () => {
    const workflow = parse(
      readFileSync(
        new URL('../../.github/workflows/ci.yml', import.meta.url),
        'utf8',
      ),
    ) as Workflow;
    const steps = workflow.jobs?.acceptance?.steps ?? [];
    const installIndex = steps.findIndex(
      (step) => step.name === 'Install agent CLIs',
    );
    const verifyIndex = steps.findIndex(
      (step) => step.name === 'Verify agent CLI targets',
    );

    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(steps[installIndex]?.run).toBe(ciCliInstall);
    expect(verifyIndex).toBeGreaterThan(installIndex);
    expect(steps[verifyIndex]?.run).toBe(
      'node scripts/verify-agent-targets.mjs',
    );
  });

  it('gates acceptance on isolated distributable verification', () => {
    const workflow = parse(
      readFileSync(
        new URL('../../.github/workflows/ci.yml', import.meta.url),
        'utf8',
      ),
    ) as Workflow;
    const steps = workflow.jobs?.distributable?.steps ?? [];
    const installIndex = steps.findIndex(
      (step) => step.name === 'Install exact agent CLIs',
    );
    const verifyIndex = steps.findIndex(
      (step) => step.name === 'Verify distributable',
    );

    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(steps[installIndex]?.run).toBe(ciCliInstall);
    expect(verifyIndex).toBeGreaterThan(installIndex);
    expect(steps[verifyIndex]?.run).toBe('npm run test:distributable');
    expect(workflow.jobs?.acceptance?.needs).toEqual([
      'ci',
      'distributable',
      'browser',
    ]);
  });

  it('passes provider credentials to the acceptance suite', () => {
    const workflow = parse(
      readFileSync(
        new URL('../../.github/workflows/ci.yml', import.meta.url),
        'utf8',
      ),
    ) as Workflow;
    const step = workflow.jobs?.acceptance?.steps?.find(
      (candidate) => candidate.name === 'Run acceptance tests',
    );

    expect(step?.env).toEqual({
      ANTHROPIC_API_KEY: '${{ secrets.ANTHROPIC_API_KEY }}',
      CODEX_API_KEY: '${{ secrets.CODEX_API_KEY }}',
      GEMINI_API_KEY: '${{ secrets.GEMINI_API_KEY }}',
      MOONSHOT_API_KEY: '${{ secrets.MOONSHOT_API_KEY }}',
    });
  });
});
