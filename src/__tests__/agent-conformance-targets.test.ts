// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
  inspectClaudeSdkSelectedBinary,
  verifySdkTargets,
} from '../../scripts/verify-agent-targets.mjs';
import { AGENT_RUNTIME_TARGETS } from '../runtime-targets.js';

const ciCliInstall = [
  'npm install -g',
  ...AGENT_RUNTIME_TARGETS.opencode
    .filter((target) => target.kind === 'cli')
    .map((target) => `${target.package}@${target.tested}`),
].join(' ');
const packedLauncherSuite =
  'src/app/tmux-play/packed-sdk-repair.acceptance.test.ts';

interface WorkflowStep {
  env?: Record<string, string>;
  if?: string;
  name?: string;
  run?: string;
}

interface Workflow {
  jobs: Record<string, { needs?: string | string[]; steps: WorkflowStep[] }>;
}

const workflow = parse(
  readFileSync(
    new URL('../../.github/workflows/ci.yml', import.meta.url),
    'utf8',
  ),
) as Workflow;

describe('agent SDK and CLI conformance targets', () => {
  it('declares the exact runtime targets for the built-in adapter set', () => {
    const packagesByAdapter = Object.fromEntries(
      Object.entries(AGENT_RUNTIME_TARGETS).map(([adapter, targets]) => [
        adapter,
        targets.map((target) => target.package).sort(),
      ]),
    );

    expect(packagesByAdapter).toEqual({
      claude: ['@anthropic-ai/claude-agent-sdk'],
      codex: ['@openai/codex-sdk'],
      opencode: ['@opencode-ai/sdk', 'opencode-ai'],
    });
  });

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

  it('rejects a manifest peer range that diverges from the SDK descriptor', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { peerDependencies: Record<string, string> };
    const codex = AGENT_RUNTIME_TARGETS.codex[0]!;
    manifest.peerDependencies[codex.package] = codex.supportedFrom;

    const root = mkdtempSync(join(tmpdir(), 'cligent-conformance-'));
    try {
      writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
      expect(() => verifySdkTargets(root)).toThrow(
        `package.json SDK floor for ${codex.package}: expected >=${codex.supportedFrom}, received ${codex.supportedFrom}`,
      );
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('installs exactly the external OpenCode CLI pin in the jobs that use it', () => {
    const globalInstalls: Record<string, string[]> = {};
    for (const [job, { steps }] of Object.entries(workflow.jobs)) {
      const commands = steps.flatMap((step) => step.run?.split('\n') ?? []);
      const installs = commands
        .map((command) => command.trim())
        .filter((command) => /^npm install (?:-g|--global)\b/.test(command));
      if (installs.length > 0) globalInstalls[job] = installs;
    }

    expect(globalInstalls).toEqual({
      acceptance: [ciCliInstall],
      browser: [ciCliInstall],
      distributable: [ciCliInstall],
    });
  });

  it.each([
    ['acceptance', 'node scripts/verify-agent-targets.mjs'],
    ['browser', 'npm run test:browser'],
    ['distributable', 'npm run test:distributable'],
  ])('installs OpenCode before the %s verification step', (job, verify) => {
    const steps = workflow.jobs[job]?.steps ?? [];
    const installIndex = steps.findIndex((step) => step.run === ciCliInstall);
    const verifyIndex = steps.findIndex((step) => step.run === verify);

    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(verifyIndex).toBeGreaterThan(installIndex);
  });

  it('gates acceptance on isolated distributable verification and CLI conformance', () => {
    expect(workflow.jobs.acceptance?.needs).toEqual([
      'ci',
      'distributable',
      'browser',
    ]);
    const steps = workflow.jobs.acceptance?.steps ?? [];
    const verifyIndex = steps.findIndex(
      (step) => step.run === 'node scripts/verify-agent-targets.mjs',
    );
    const suiteIndex = steps.findIndex(
      (step) => step.run === 'npm run test:acceptance',
    );
    expect(verifyIndex).toBeGreaterThanOrEqual(0);
    expect(suiteIndex).toBeGreaterThan(verifyIndex);
    const setup = steps
      .slice(0, suiteIndex)
      .map((step) => step.run)
      .join('\n');
    expect(setup).toContain('tmux -V');
    expect(setup).toContain('expect -v');
    expect(setup).toContain('glow --version');
  });

  it('runs credential-free packed launcher acceptance on pull requests', () => {
    const steps = workflow.jobs.distributable?.steps ?? [];
    const pullRequest = "github.event_name == 'pull_request'";
    const buildIndex = steps.findIndex((step) => step.run === 'npm run build');
    const prerequisitesIndex = steps.findIndex(
      (step) => step.name === 'Install packed launcher prerequisites',
    );
    const verifyIndex = steps.findIndex(
      (step) =>
        step.run === `npm run test:acceptance -- ${packedLauncherSuite}`,
    );
    const cliIndex = steps.findIndex((step) => step.run === ciCliInstall);

    expect(buildIndex).toBeGreaterThanOrEqual(0);
    expect(prerequisitesIndex).toBeGreaterThan(buildIndex);
    expect(steps[prerequisitesIndex]?.if).toBe(pullRequest);
    expect(steps[prerequisitesIndex]?.run).toContain('tmux -V');
    expect(steps[prerequisitesIndex]?.run).toContain('expect -v');
    expect(steps[prerequisitesIndex]?.run).toContain('glow --version');
    expect(verifyIndex).toBeGreaterThan(prerequisitesIndex);
    expect(steps[verifyIndex]?.if).toBe(pullRequest);
    expect(steps[verifyIndex]?.env).toBeUndefined();
    expect(cliIndex).toBeGreaterThan(verifyIndex);
  });

  it('passes provider credentials to the acceptance suite', () => {
    const step = workflow.jobs.acceptance?.steps.find(
      (candidate) => candidate.name === 'Run acceptance tests',
    );

    expect(step?.env).toEqual({
      ANTHROPIC_API_KEY: '${{ secrets.ANTHROPIC_API_KEY }}',
      CODEX_API_KEY: '${{ secrets.CODEX_API_KEY }}',
      MOONSHOT_API_KEY: '${{ secrets.MOONSHOT_API_KEY }}',
    });
  });
});
