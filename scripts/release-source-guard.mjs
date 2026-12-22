// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// The gate a dispatched release passes before its full checks start
// (release-7, release-23, release-29): the tag, the source and what an
// earlier attempt left behind.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The checklist lines a stable preparation record must carry as passed.
export const requiredPreparationChecks = [
  'All unit tests pass — `npm test`:',
  '`npm run smoke:release` passes locally:',
];

export function releaseChannel(tag, version) {
  if (
    !/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-rc\.(?:0|[1-9]\d*))?$/.test(
      tag,
    ) ||
    tag !== `v${version}`
  )
    throw new Error(
      'release tag must exactly match package version (stable or rc.N)',
    );
  return tag.includes('-rc.') ? 'rc-global-cli' : 'latest';
}
export function authorizedCandidatePull(pulls, repo, sha) {
  return pulls.find(
    (pr) =>
      pr.state === 'open' &&
      pr.base?.ref === 'main' &&
      pr.base?.repo?.full_name === repo &&
      pr.head?.repo?.full_name === repo &&
      pr.head?.sha === sha,
  );
}
function git(repository, ...args) {
  return execFileSync('git', args, { cwd: repository, encoding: 'utf8' });
}
/** The checks run before the tag exists, so its preparation is judged here. */
export function requirePreparationCommit(repository, commit, version) {
  const path = `docs/releases/${version}-preparation.md`;
  const parents = git(repository, 'rev-list', '--parents', '-n', '1', commit)
    .trim()
    .split(' ')
    .slice(1);
  const changed = git(repository, 'diff-tree', '--name-only', '-r', commit);
  if (parents.length !== 1 || !changed.split('\n').includes(path))
    throw new Error(
      `a stable release must be dispatched on its preparation commit, which has one parent and changes ${path}`,
    );
  const evidence = git(repository, 'show', `${commit}:${path}`);
  if (!evidence.includes(`\n- Audited head: \`${parents[0]}\`\n`))
    throw new Error(`${path} must record ${parents[0]} as its audited head`);
  for (const check of requiredPreparationChecks)
    if (!evidence.includes(`\n- [x] ${check}`))
      throw new Error(`${path} must record as passed: ${check}`);
}
/** Refuse a finished release; admit one that stopped after its tag. */
export function requireUnreleased({ tag, commit, tagged, npm, github }) {
  if (tagged && tagged !== commit)
    throw new Error(`${tag} already names ${tagged}, not ${commit}`);
  if (github) throw new Error(`${tag} is already released`);
  if (npm && !tagged)
    throw new Error(`${tag} is already published to npm without its tag`);
}
/** The commit a tag names at origin; an annotated tag lists it last. */
export function remoteTagCommit(repository, tag) {
  const ref = `refs/tags/${tag}`;
  return git(repository, 'ls-remote', 'origin', ref, `${ref}^{}`)
    .trim()
    .split('\n')
    .at(-1)
    .split('\t')[0];
}
export async function guardRelease({ repository, env, fetch }) {
  const manifest = JSON.parse(
    readFileSync(join(repository, 'package.json'), 'utf8'),
  );
  const { RELEASE_TAG: tag, GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = env;
  const channel = releaseChannel(tag, manifest.version);
  if (!repo || !sha || !env.GH_TOKEN)
    throw new Error('release source gate requires GitHub identity and token');
  const read = async (url, headers) => {
    const response = await fetch(url, { headers });
    if (response.status === 404) return undefined;
    if (!response.ok)
      throw new Error(`release source gate HTTP ${response.status} for ${url}`);
    return response.json();
  };
  const github = (path) =>
    read(`https://api.github.com/repos/${repo}/${path}`, {
      Authorization: `Bearer ${env.GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
    });
  let pullRequest;
  if (channel === 'latest') {
    if (env.GITHUB_REF !== 'refs/heads/main')
      throw new Error('a stable release must be dispatched from main');
    requirePreparationCommit(repository, sha, manifest.version);
  } else {
    const pulls = await github(`commits/${sha}/pulls?per_page=100`);
    pullRequest = authorizedCandidatePull(pulls ?? [], repo, sha)?.number;
    if (!pullRequest)
      throw new Error(
        'candidate must be the current head of an open same-repository PR targeting main',
      );
  }
  const registry = 'https://registry.npmjs.org';
  requireUnreleased({
    tag,
    commit: sha,
    tagged: remoteTagCommit(repository, tag),
    npm: await read(
      `${registry}/${encodeURIComponent(manifest.name)}/${manifest.version}`,
    ),
    github: await github(`releases/tags/${tag}`),
  });
  return { sha, tag, channel, pullRequest };
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  guardRelease({ repository: process.cwd(), env: process.env, fetch })
    .then((release) => {
      console.log(JSON.stringify(release));
      if (process.env.GITHUB_OUTPUT)
        appendFileSync(
          process.env.GITHUB_OUTPUT,
          `channel=${release.channel}\n`,
        );
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
