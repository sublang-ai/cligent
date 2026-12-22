// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
  authorizedCandidatePull,
  guardRelease,
  releaseChannel,
} from '../../scripts/release-source-guard.mjs';

interface Step {
  'continue-on-error'?: unknown;
  env?: Record<string, string>;
  id?: string;
  if?: string;
  name?: string;
  run?: string;
  shell?: string;
  uses?: string;
  with?: Record<string, unknown>;
}

interface Job {
  'continue-on-error'?: unknown;
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  'runs-on'?: string;
  secrets?: unknown;
  steps?: Step[];
  strategy?: { 'fail-fast'?: boolean; matrix?: Record<string, unknown[]> };
  uses?: string;
}

interface Workflow {
  on: Record<string, Record<string, unknown> | null>;
  concurrency?: Record<string, unknown>;
  env?: Record<string, string>;
  jobs: Record<string, Job>;
  permissions?: unknown;
}

const workflowDirectory = new URL('../../.github/workflows/', import.meta.url);
const workflow = (name: string) =>
  parse(readFileSync(new URL(name, workflowDirectory), 'utf8')) as Workflow;
const stepsOf = (job: Job | undefined) => job?.steps ?? [];
const commandsOf = (step: Step) =>
  (step.run ?? '').split('\n').map((line) => line.trim());

const onNode22 = 'matrix.node-version == 22';
const onWindows = "runner.os == 'Windows'";

/** Every check of the full set (release-28), as [command, step condition]. */
const fullChecks: Record<string, Array<[command: string, when?: string]>> = {
  ci: [
    ['node scripts/verify-license-headers.mjs'],
    ['npm run prepush', onNode22],
    ['npm run build'],
    ['node scripts/verify-default-model-catalogs.mjs'],
    ['npm run test:package'],
    ['npm run test:smoke'],
    ['npm run lint'],
    ['npm run typecheck'],
    // The pnpm cases of npm test skip without these versions.
    ...['11_0', '11_1', '11_29', '12'].map((version): [string, string] => [
      `echo "CLIGENT_TEST_PNPM_${version}=$prefix/node_modules/${
        {
          '11_0': 'pnpm-legacy/bin/pnpm.mjs',
          '11_1': 'pnpm-grouped/bin/pnpm.mjs',
          '11_29': 'pnpm-late/bin/pnpm.mjs',
          '12': '@pnpm/exe.linux-x64/pnpm',
        }[version]
      }" >> "$GITHUB_ENV"`,
      onNode22,
    ]),
    ['npm test'],
  ],
  distributable: [
    [
      'npm run test:acceptance -- src/app/tmux-play/packed-sdk-repair.acceptance.test.ts',
    ],
    ['npm run test:distributable'],
  ],
  browser: [
    ['npm run test:approvals'],
    [
      'npm test -- src/__tests__/npm-repair.test.ts src/__tests__/installed-runtime.test.ts src/__tests__/runtime-version.test.ts',
      onWindows,
    ],
    [
      'node node_modules/vitest/vitest.mjs run --config config/vitest.config.ts src/__tests__/dependency-remediation.test.ts -t package-40',
      onWindows,
    ],
    ['npm run test:browser'],
    ['npm run build'],
    ['node scripts/verify-codex-sdk.mjs'],
    ['xvfb-run -a node scripts/verify-electron-host.mjs'],
    ['xvfb-run -a node scripts/verify-electron-host.mjs --packaged'],
    ['node scripts/verify-electron-host.mjs'],
    ['node scripts/verify-electron-host.mjs --packaged'],
  ],
  acceptance: [
    ['node scripts/verify-agent-targets.mjs'],
    ['npm run test:acceptance'],
  ],
};

/** No failed, cancelled or skipped check may read as a pass. */
function auditFailuresCount(audited: Workflow): void {
  for (const [id, job] of Object.entries(audited.jobs)) {
    expect(job.if, `${id} runs unconditionally`).toBeUndefined();
    expect(job['continue-on-error'], id).toBeUndefined();
    for (const step of stepsOf(job)) {
      expect(step['continue-on-error'], step.name).toBeUndefined();
      if (/\b(?:always|failure|cancelled)\(\)/.test(step.if ?? ''))
        expect(step.uses, step.name).toMatch(/^actions\/upload-artifact@/);
    }
  }
}

function auditFullSet(full: Workflow): void {
  auditFailuresCount(full);
  expect(Object.keys(full.jobs)).toEqual(Object.keys(fullChecks));
  expect(full.jobs.ci?.['runs-on']).toBe('ubuntu-latest');
  expect(full.jobs.ci?.strategy?.matrix).toEqual({
    'node-version': [20, 22, 24, 25],
  });
  expect(full.jobs.browser?.['runs-on']).toBe('${{ matrix.os }}');
  expect(full.jobs.browser?.strategy?.matrix).toEqual({
    os: ['ubuntu-latest', 'macos-latest', 'windows-latest'],
  });
  for (const [id, checks] of Object.entries(fullChecks))
    for (const [command, when] of checks)
      expect(
        stepsOf(full.jobs[id]).some(
          (step) => commandsOf(step).includes(command) && step.if === when,
        ),
        `${id} runs ${command}`,
      ).toBe(true);
}

/** Every step of every merge job runs unchanged in the full set's Node 22 leg. */
function auditMergeSubset(merge: Workflow, full: Workflow): void {
  auditFailuresCount(merge);
  const leg = full.jobs.ci;
  for (const job of Object.values(merge.jobs)) {
    expect(job['runs-on']).toBe(leg?.['runs-on']);
    expect(job.strategy).toBeUndefined();
    expect(job.uses).toBeUndefined();
    for (const step of stepsOf(job)) {
      const { if: condition, ...check } = step;
      expect(condition, step.name).toBeUndefined();
      if (step.uses?.startsWith('actions/setup-node@')) {
        expect(step.with?.['node-version']).toBe(22);
        expect(leg?.strategy?.matrix?.['node-version']).toContain(22);
        continue;
      }
      expect(
        stepsOf(leg)
          .filter((other) => other.if === undefined || other.if === onNode22)
          .map(({ if: _, ...other }) => other),
        'the full checks hold every merge check',
      ).toContainEqual(check);
    }
  }
}

describe('merge and full checks', () => {
  const ci = workflow('ci.yml');
  const full = workflow('full-checks.yml');

  it('runs one run per pull-request head, never cancelling main (release-22)', () => {
    expect(ci.on).toEqual({
      push: { branches: ['main'] },
      pull_request: { branches: ['main'] },
    });
    expect(ci.concurrency).toEqual({
      group:
        'ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.run_id }}',
      'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
    });
    expect(full.concurrency).toBeUndefined();
  });

  it('ends a pull request in the one required check (release-22)', () => {
    expect(Object.keys(ci.jobs)).toEqual(['checks']);
    expect(
      stepsOf(ci.jobs.checks).flatMap((step) => step.run ?? []),
    ).toEqual([
      'npm ci',
      'node scripts/verify-license-headers.mjs',
      'npm run prepush',
      'npm run build',
      'npm run lint',
      'npm test',
    ]);
  });

  it('starts the full checks nightly, on demand and from a release (release-22)', () => {
    expect(Object.keys(full.on).sort()).toEqual([
      'schedule',
      'workflow_call',
      'workflow_dispatch',
    ]);
    expect(full.on.schedule).toEqual([
      { cron: expect.stringMatching(/^\S+ \S+ \* \* \*$/) as string },
    ]);
  });

  it('holds every check and every merge check in the full set (release-22)', () => {
    auditFullSet(full);
    auditMergeSubset(ci, full);
  });

  it('fails when the merge set outgrows the full set (release-22)', () => {
    const outgrown = structuredClone(ci);
    outgrown.jobs.checks!.steps!.push({ run: 'npm run merge-only' });
    expect(() => auditMergeSubset(outgrown, full)).toThrow(
      'the full checks hold every merge check',
    );
    const second = structuredClone(ci);
    second.jobs.extra = {
      'runs-on': 'ubuntu-latest',
      steps: [{ run: 'npm run merge-only' }],
    };
    expect(() => auditMergeSubset(second, full)).toThrow();
  });

  it('fails when the full set drops, skips or forgives any check (release-22)', () => {
    for (const [id, checks] of Object.entries(fullChecks)) {
      const withoutJob = structuredClone(full);
      delete withoutJob.jobs[id];
      expect(() => auditFullSet(withoutJob), id).toThrow();

      const conditional = structuredClone(full);
      conditional.jobs[id]!.if = "github.event_name == 'schedule'";
      expect(() => auditFullSet(conditional), id).toThrow();

      for (const [command, when] of checks) {
        const holds = (step: Step) =>
          commandsOf(step).includes(command) && step.if === when;
        const dropped = structuredClone(full);
        dropped.jobs[id]!.steps = stepsOf(dropped.jobs[id]).filter(
          (step) => !holds(step),
        );
        expect(() => auditFullSet(dropped), command).toThrow();

        const forgiven = structuredClone(full);
        stepsOf(forgiven.jobs[id]).find(holds)!['continue-on-error'] = true;
        expect(() => auditFullSet(forgiven), command).toThrow();
      }
    }
    const narrowed = structuredClone(full);
    narrowed.jobs.browser!.strategy!.matrix!.os = ['ubuntu-latest'];
    expect(() => auditFullSet(narrowed)).toThrow();
  });
});

describe('release workflow', () => {
  const release = workflow('release.yml');
  const full = workflow('full-checks.yml');
  const publish = stepsOf(release.jobs.publish);
  const named = (job: string, name: string, source = release) => {
    const step = stepsOf(source.jobs[job]).find((item) => item.name === name);
    if (!step) throw new Error(`${job} has no step named ${name}`);
    return step;
  };

  it('starts only by dispatch, and nothing starts from a tag (release-11)', () => {
    expect(release.on).toEqual({
      workflow_dispatch: {
        inputs: {
          tag: {
            description: expect.any(String) as string,
            required: true,
            type: 'string',
          },
        },
      },
    });
    for (const name of readdirSync(workflowDirectory)) {
      const { on } = workflow(name);
      expect(on, name).not.toHaveProperty('create');
      if ('push' in on)
        expect(on.push, name).toEqual({ branches: ['main'] });
    }
    expect(release.concurrency).toEqual({
      group: 'release',
      'cancel-in-progress': false,
    });
  });

  it('publishes only after the guard and every full check pass (release-11)', () => {
    auditFailuresCount(release);
    expect(Object.keys(release.jobs)).toEqual([
      'prepare',
      'full-checks',
      'publish',
    ]);
    expect(release.jobs.prepare?.needs).toBeUndefined();
    expect(stepsOf(release.jobs.prepare).map((step) => step.run)).toContain(
      'node scripts/release-source-guard.mjs',
    );
    expect(release.jobs['full-checks']).toEqual({
      needs: 'prepare',
      uses: './.github/workflows/full-checks.yml',
      secrets: Object.fromEntries(
        ['ANTHROPIC_API_KEY', 'CODEX_API_KEY', 'MOONSHOT_API_KEY'].map(
          (name) => [name, `\${{ secrets.${name} }}`],
        ),
      ),
    });
    expect(release.jobs.publish?.needs).toEqual(['prepare', 'full-checks']);
    for (const job of Object.values(release.jobs))
      for (const step of stepsOf(job))
        expect(step.if, step.name ?? step.uses).toBeUndefined();
  });

  it('checks and publishes the dispatched commit and one tarball (release-11)', () => {
    for (const source of [release, full])
      for (const job of Object.values(source.jobs))
        for (const step of stepsOf(job))
          if (step.uses?.startsWith('actions/checkout@'))
            expect(step.with ?? {}).not.toHaveProperty('ref');

    const distributable = full.jobs.distributable;
    const verified = stepsOf(distributable).findIndex(
      (step) => step.run === 'npm run test:distributable',
    );
    const recorded = stepsOf(distributable).findIndex(
      (step) => step.id === 'package',
    );
    expect(verified).toBeGreaterThanOrEqual(0);
    expect(recorded).toBeGreaterThan(verified);
    expect(stepsOf(distributable)[recorded]?.if).toBeUndefined();
    expect(distributable?.outputs).toEqual({
      'tarball-sha256': '${{ steps.package.outputs.sha256 }}',
    });
    expect(full.on.workflow_call?.outputs).toMatchObject({
      'tarball-sha256': {
        value: '${{ jobs.distributable.outputs.tarball-sha256 }}',
      },
    });
    expect(named('publish', 'Verify the checked tarball').env).toEqual({
      TARBALL_SHA256: '${{ needs.full-checks.outputs.tarball-sha256 }}',
    });
    expect(
      publish
        .filter((step) => step.uses?.startsWith('actions/download-artifact@'))
        .map((step) => step.with),
    ).toEqual(
      ['npm-package', 'release-notes'].map((name) => ({
        name,
        path: '${{ runner.temp }}',
      })),
    );
    expect(
      named('distributable', 'Upload the verified tarball', full).with,
    ).toMatchObject({
      name: 'npm-package',
      path: '${{ runner.temp }}/cligent.tgz',
    });
    expect(publish.map((step) => step.run ?? '').join('\n')).not.toMatch(
      /npm (?:ci|pack|run|test)\b/,
    );
  });

  it('tags, then publishes with provenance, then releases (release-11)', () => {
    expect(
      publish.flatMap((step) => (step.run === undefined ? [] : [step.name])),
    ).toEqual([
      'Upgrade npm for trusted-publisher OIDC support',
      'Verify the checked tarball',
      'Create the release tag',
      'Publish package',
      'Create GitHub Release',
    ]);
    expect(commandsOf(named('publish', 'Publish package'))).toContain(
      'npm publish "$tarball" --provenance --access public --tag "$CHANNEL"',
    );
    expect(release.jobs.prepare?.outputs).toEqual({
      channel: '${{ steps.guard.outputs.channel }}',
    });
    expect(named('prepare', 'Verify the tag, version and source').id).toBe(
      'guard',
    );
    expect(named('publish', 'Publish package').env).toEqual({
      CHANNEL: '${{ needs.prepare.outputs.channel }}',
    });
  });

  it('confines write authority and dispatch input (release-11)', () => {
    expect(release.permissions).toEqual({ contents: 'read' });
    expect(full.permissions).toEqual({ contents: 'read' });
    expect(release.jobs.prepare?.permissions).toEqual({
      contents: 'read',
      'pull-requests': 'read',
    });
    expect(release.jobs.publish?.permissions).toEqual({
      contents: 'write',
      'id-token': 'write',
    });
    for (const job of Object.values(full.jobs))
      expect(job.permissions).toBeUndefined();
    expect(release.env).toEqual({ RELEASE_TAG: '${{ inputs.tag }}' });
    for (const job of Object.values(release.jobs))
      for (const step of stepsOf(job)) expect(step.run ?? '').not.toContain('${{');
    expect(JSON.stringify(release)).not.toMatch(
      /\b(?:NODE_AUTH_TOKEN|NPM_TOKEN)\b/,
    );
  });

  // The steps run on ubuntu-latest and use its tools.
  describe.skipIf(process.platform !== 'linux')('steps', () => {
    const tag = 'v1.2.3';
    let root: string;
    let calls: string;

    /** Runs a step as GitHub does, with stubs of the named commands first. */
    function runStep(
      step: Step,
      env: Record<string, string> = {},
      stubs: Record<string, string> = {},
    ) {
      const bin = join(root, 'bin');
      mkdirSync(bin, { recursive: true });
      for (const [name, body] of Object.entries(stubs)) {
        writeFileSync(
          join(bin, name),
          `#!/usr/bin/env bash\nprintf '%s\\n' "${name} $*" >> '${calls}'\n${body}\n`,
        );
        chmodSync(join(bin, name), 0o755);
      }
      return spawnSync('bash', ['-e', '-c', step.run ?? 'false'], {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          RUNNER_TEMP: root,
          RELEASE_TAG: tag,
          ...env,
        },
      });
    }
    const called = () =>
      existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'cligent-release-steps-'));
      calls = join(root, 'calls.log');
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('creates the tag once and never moves it (release-11)', () => {
      const git = (...args: string[]) =>
        execFileSync(
          'git',
          ['-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', ...args],
          {
            cwd: root,
            encoding: 'utf8',
            env: {
              ...process.env,
              GIT_AUTHOR_NAME: 'Release Audit',
              GIT_AUTHOR_EMAIL: 'release-audit@example.invalid',
              GIT_COMMITTER_NAME: 'Release Audit',
              GIT_COMMITTER_EMAIL: 'release-audit@example.invalid',
            },
          },
        ).trim();
      const origin = join(root, 'origin.git');
      git('init', '-q', '--bare', origin);
      git('init', '-q');
      git('remote', 'add', 'origin', origin);
      git('commit', '-q', '--allow-empty', '-m', 'first');
      const first = git('rev-parse', 'HEAD');
      git('commit', '-q', '--allow-empty', '-m', 'second');
      const second = git('rev-parse', 'HEAD');
      git('push', '-q', 'origin', 'HEAD:refs/heads/main');
      const step = named('publish', 'Create the release tag');
      const tagged = () => git('--git-dir', origin, 'rev-parse', `${tag}^{}`);

      expect(runStep(step, { GITHUB_SHA: first }).status).toBe(0);
      expect(tagged()).toBe(first);
      expect(runStep(step, { GITHUB_SHA: first }).status).toBe(0);
      const moved = runStep(step, { GITHUB_SHA: second });
      expect(moved.status).toBe(1);
      expect(moved.stdout).toContain(`already names ${first}`);
      expect(tagged()).toBe(first);

      git('--git-dir', origin, 'tag', '-d', tag);
      git('--git-dir', origin, 'tag', '-a', '-m', tag, tag, first);
      expect(runStep(step, { GITHUB_SHA: first }).status).toBe(0);
      expect(runStep(step, { GITHUB_SHA: second }).status).toBe(1);

      rmSync(origin, { recursive: true, force: true });
      expect(runStep(step, { GITHUB_SHA: first }).status).not.toBe(0);
    });

    it('publishes only the checked bytes, once (release-11)', () => {
      const tarball = join(root, 'cligent.tgz');
      mkdirSync(join(root, 'evidence'));
      writeFileSync(join(root, 'evidence/sublang-cligent-1.2.3.tgz'), 'bytes');
      const output = join(root, 'output');
      const record = named('distributable', 'Record the verified tarball', full);
      expect(
        runStep(record, {
          EVIDENCE_DIR: join(root, 'evidence'),
          GITHUB_OUTPUT: output,
        }).status,
      ).toBe(0);
      const sha256 = createHash('sha256').update('bytes').digest('hex');
      expect(readFileSync(output, 'utf8')).toBe(`sha256=${sha256}\n`);
      const verify = named('publish', 'Verify the checked tarball');
      expect(runStep(verify, { TARBALL_SHA256: sha256 }).status).toBe(0);
      expect(runStep(verify, { TARBALL_SHA256: '' }).status).not.toBe(0);
      writeFileSync(tarball, 'other');
      expect(runStep(verify, { TARBALL_SHA256: sha256 }).status).not.toBe(0);
      writeFileSync(tarball, 'bytes');

      const step = named('publish', 'Publish package');
      const env = { CHANNEL: 'rc-global-cli' };
      const view = 'npm view @sublang/cligent@1.2.3 dist.integrity';
      const npm = (viewed: string) => ({
        npm: `[ "$1" != view ] || { ${viewed}; }`,
      });
      const publishes = `npm publish ${tarball} --provenance --access public --tag rc-global-cli`;
      const integrity = createHash('sha512').update('bytes').digest('base64');

      const missing = npm('echo "npm error code E404" >&2; exit 1');
      expect(runStep(step, env, missing).status).toBe(0);
      expect(called()).toEqual([view, publishes]);

      rmSync(calls);
      const same = npm(`echo 'sha512-${integrity}'`);
      expect(runStep(step, env, same).status).toBe(0);
      expect(called()).toEqual([view]);

      for (const viewed of [
        "echo 'sha512-other'",
        'echo "npm error code ENOTFOUND" >&2; exit 1',
      ]) {
        rmSync(calls);
        expect(runStep(step, env, npm(viewed)).status).toBe(1);
        expect(called()).toEqual([view]);
      }
    });

    it('creates the GitHub release once from the extracted notes (release-11)', () => {
      const step = named('publish', 'Create GitHub Release');
      const notes = `--notes-file ${join(root, 'release-notes.md')}`;
      const absent = { gh: '[ "$2" != view ]' };
      expect(runStep(step, {}, absent).status).toBe(0);
      expect(called()).toEqual([
        `gh release view ${tag}`,
        `gh release create ${tag} --verify-tag --title ${tag} ${notes}`,
      ]);
      rmSync(calls);
      expect(runStep(step, {}, { gh: 'exit 0' }).status).toBe(0);
      expect(called()).toEqual([`gh release view ${tag}`]);
      rmSync(calls);
      runStep(step, { RELEASE_TAG: 'v1.2.3-rc.1' }, absent);
      expect(called()[1]).toContain('--verify-tag --prerelease');
    });

    it('extracts the matching changelog section and checks it (release-11)', () => {
      const step = named('prepare', 'Extract release notes from CHANGELOG.md');
      writeFileSync(
        join(root, 'CHANGELOG.md'),
        '## [Unreleased]\n\n## [1.2.3] - 2026-12-22\n\n- `$(id)` fix.\n\n## [1.2.2] - 2026-12-01\n\n- Old.\n\n## [1.2.1] - 2026-11-01\n',
      );
      expect(runStep(step).status).toBe(0);
      expect(readFileSync(join(root, 'release-notes.md'), 'utf8')).toBe(
        '\n- `$(id)` fix.\n\n',
      );
      for (const missing of ['v1.2.1', 'v1.2.4'])
        expect(runStep(step, { RELEASE_TAG: missing }).status).toBe(1);

      const prepare = stepsOf(release.jobs.prepare);
      const policy = prepare.findIndex(
        (item) =>
          item.run ===
          'node scripts/artifact-policy.mjs release-file "$GITHUB_SHA" "$RUNNER_TEMP/release-notes.md"',
      );
      expect(policy).toBeGreaterThan(prepare.indexOf(step));
      expect(prepare[policy + 1]?.with).toMatchObject({
        name: 'release-notes',
        path: '${{ runner.temp }}/release-notes.md',
      });
    });
  });
});

describe('release source guard', () => {
  const repo = 'sublang-ai/cligent';
  const evidencePath = 'docs/releases/1.2.3-preparation.md';
  const evidence = (auditedHead: string) =>
    [
      '# Preparation',
      `- Audited head: \`${auditedHead}\``,
      '- [x] All unit tests pass — `npm test`: passed.',
      '- [x] `npm run smoke:release` passes locally: passed.',
      '',
    ].join('\n');
  let root: string;
  let origin: string;
  let audited: string;
  let prepared: string;

  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const commit = (message: string, files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const manifest = (version: string) => ({
    'package.json': JSON.stringify({ name: '@sublang/cligent', version }),
  });

  /** The guard with only the listed URLs answering, each with its body. */
  const guard = (
    env: Record<string, string> = {},
    answers: Record<string, unknown> = {},
  ) =>
    guardRelease({
      repository: root,
      env: {
        RELEASE_TAG: 'v1.2.3',
        GITHUB_REPOSITORY: repo,
        GITHUB_REF: 'refs/heads/main',
        GITHUB_SHA: prepared,
        GH_TOKEN: 'token',
        ...env,
      },
      fetch: (url: string) =>
        Promise.resolve(
          url in answers
            ? Response.json(answers[url])
            : new Response(null, { status: 404 }),
        ),
    });
  const npmVersion = 'https://registry.npmjs.org/%40sublang%2Fcligent/1.2.3';
  const githubRelease = `https://api.github.com/repos/${repo}/releases/tags/v1.2.3`;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cligent-release-guard-'));
    origin = mkdtempSync(join(tmpdir(), 'cligent-release-origin-'));
    git('init', '-q', '--bare', origin);
    git('init', '-q');
    git('config', 'user.name', 'Release Audit');
    git('config', 'user.email', 'release-audit@example.invalid');
    git('config', 'commit.gpgSign', 'false');
    git('config', 'tag.gpgSign', 'false');
    git('remote', 'add', 'origin', origin);
    audited = commit('audited', manifest('1.2.2'));
    prepared = commit('prepared', {
      ...manifest('1.2.3'),
      [evidencePath]: evidence(audited),
    });
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(origin, { recursive: true, force: true });
  });

  it('admits an unreleased stable preparation commit from main (release-11)', async () => {
    await expect(guard()).resolves.toMatchObject({
      sha: prepared,
      tag: 'v1.2.3',
      channel: 'latest',
    });
    await expect(guard({ GITHUB_REF: 'refs/heads/topic' })).rejects.toThrow(
      'must be dispatched from main',
    );
  });

  it.each(['v1.2.4', '1.2.3', 'v1.2', 'v1.2.3-beta.1', 'v01.2.3', ''])(
    'refuses the tag %j for version 1.2.3 (release-11)',
    async (tag) => {
      await expect(guard({ RELEASE_TAG: tag })).rejects.toThrow(
        'must exactly match package version',
      );
    },
  );

  it('refuses a stable commit that is not its audited preparation (release-15)', async () => {
    const later = commit('later', {});
    await expect(guard({ GITHUB_SHA: later })).rejects.toThrow(
      'must be dispatched on its preparation commit',
    );
    const stale = commit('stale', { [evidencePath]: evidence(audited) + '\n' });
    await expect(guard({ GITHUB_SHA: stale })).rejects.toThrow(
      `must record ${later} as its audited head`,
    );
    const pending = commit('pending', {
      [evidencePath]: evidence(stale).replace('- [x] `npm', '- [ ] `npm'),
    });
    await expect(guard({ GITHUB_SHA: pending })).rejects.toThrow(
      'must record as passed: `npm run smoke:release`',
    );
    git('checkout', '-q', '-b', 'side', audited);
    commit('side', {});
    git('merge', '-q', '--no-ff', '--no-edit', pending);
    await expect(
      guard({ GITHUB_SHA: git('rev-parse', 'HEAD') }),
    ).rejects.toThrow('has one parent');
  });

  it('resumes a partial release and refuses any other state (release-11)', async () => {
    await expect(guard({}, { [npmVersion]: {} })).rejects.toThrow(
      'already published to npm without its tag',
    );
    git('push', '-q', 'origin', `${prepared}:refs/tags/v1.2.3`);
    await expect(guard()).resolves.toBeDefined();
    await expect(guard({}, { [npmVersion]: {} })).resolves.toBeDefined();
    await expect(
      guard({}, { [npmVersion]: {}, [githubRelease]: {} }),
    ).rejects.toThrow('v1.2.3 is already released');

    git('push', '-q', 'origin', ':refs/tags/v1.2.3');
    git('tag', '-a', '-m', 'v1.2.3', 'v1.2.3', prepared);
    git('push', '-q', 'origin', 'v1.2.3');
    await expect(guard()).resolves.toBeDefined();

    git('tag', '-d', 'v1.2.3');
    git('push', '-q', '--force', 'origin', `${audited}:refs/tags/v1.2.3`);
    await expect(guard()).rejects.toThrow(`already names ${audited}`);
  });

  it('fails when GitHub or npm cannot answer (release-11)', async () => {
    await expect(
      guardRelease({
        repository: root,
        env: {
          RELEASE_TAG: 'v1.2.3',
          GITHUB_REPOSITORY: repo,
          GITHUB_REF: 'refs/heads/main',
          GITHUB_SHA: prepared,
          GH_TOKEN: 'token',
        },
        fetch: () => Promise.resolve(new Response(null, { status: 503 })),
      }),
    ).rejects.toThrow('HTTP 503');
  });

  it('admits a candidate only at an open same-repository PR head (release-11)', async () => {
    const candidate = commit('candidate', manifest('1.3.0-rc.1'));
    const pull = {
      number: 101,
      state: 'open',
      base: { ref: 'main', repo: { full_name: repo } },
      head: { sha: candidate, ref: 'branch', repo: { full_name: repo } },
    };
    const env = {
      RELEASE_TAG: 'v1.3.0-rc.1',
      GITHUB_REF: 'refs/heads/branch',
      GITHUB_SHA: candidate,
    };
    const pulls = `https://api.github.com/repos/${repo}/commits/${candidate}/pulls?per_page=100`;
    await expect(guard(env, { [pulls]: [pull] })).resolves.toEqual({
      sha: candidate,
      tag: 'v1.3.0-rc.1',
      channel: 'rc-global-cli',
      pullRequest: 101,
    });
    await expect(guard(env)).rejects.toThrow('open same-repository PR');
    for (const refused of [
      { ...pull, state: 'closed' },
      { ...pull, base: { ...pull.base, ref: 'topic' } },
      { ...pull, head: { ...pull.head, sha: prepared } },
      { ...pull, head: { ...pull.head, repo: { full_name: 'fork/cligent' } } },
    ])
      expect(
        authorizedCandidatePull([refused], repo, candidate),
      ).toBeUndefined();
    expect(releaseChannel('v0.40.0-rc.3', '0.40.0-rc.3')).toBe('rc-global-cli');
  });
});
