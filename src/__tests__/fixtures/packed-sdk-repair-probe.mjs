// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AGENT_RUNTIME_TARGETS,
  getAgentRuntimeReadiness,
  locateAgentExecutable,
} from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
import {
  CodexAdapter,
  resolveCodexBinPath,
} from '@sublang/cligent/adapters/codex';
import { OpenCodeAdapter } from '@sublang/cligent/adapters/opencode';
import { claudeExecutableCandidates } from './claude-executable.js';
import { codexExecutableCandidate } from './codex-executable.js';

function readManifest(path) {
  const { name, version } = JSON.parse(readFileSync(path, 'utf8'));
  return { path: realpathSync(path), name, version };
}

function owningManifest(entry) {
  for (let directory = dirname(entry); ; directory = dirname(directory)) {
    const path = join(directory, 'package.json');
    if (existsSync(path)) return readManifest(path);
    assert.notEqual(directory, dirname(directory), `no manifest owns ${entry}`);
  }
}

function resolvePeer(name) {
  // The probe runs beside the packed adapters, so ordinary ESM resolution
  // uses the same physical ancestry as their own imports.
  let url;
  try {
    url = import.meta.resolve(name);
  } catch (error) {
    if (
      error.code === 'ERR_MODULE_NOT_FOUND' &&
      error.message.startsWith(`Cannot find package '${name}' imported from `)
    ) {
      return undefined;
    }
    throw error;
  }
  const entry = realpathSync(fileURLToPath(url));
  const manifest = owningManifest(entry);
  assert.equal(manifest.name, name);
  return { entry, manifest: manifest.path, version: manifest.version };
}

function nativeCandidate(path, manifest) {
  return { path, manifest, present: existsSync(path) };
}

function platformFiles(anchor, pkg, file) {
  return (createRequire(anchor).resolve.paths(pkg) ?? []).flatMap((tree) => {
    const manifestPath = join(tree, pkg, 'package.json');
    if (!existsSync(manifestPath)) return [];
    const manifest = readManifest(manifestPath);
    return [nativeCandidate(join(dirname(manifest.path), file), manifest)];
  });
}

function nativeFiles(agent, peer, selected) {
  if (!peer || agent === 'opencode') return [];
  const launcher = agent === 'codex' ? resolveCodexBinPath() : peer.entry;
  const authorityManifest = owningManifest(launcher);
  let candidates;
  if (agent === 'codex') {
    const { package: pkg, file } = codexExecutableCandidate();
    candidates = platformFiles(launcher, pkg, file);
    // Also clear the launcher's own vendor fallback if the package carries it.
    candidates.push(
      nativeCandidate(
        join(dirname(authorityManifest.path), file),
        authorityManifest,
      ),
    );
  } else {
    // On Linux the Claude SDK can fall back between glibc and musl packages.
    candidates = claudeExecutableCandidates().flatMap((specifier) => {
      const split = specifier.lastIndexOf('/');
      return platformFiles(
        peer.entry,
        specifier.slice(0, split),
        specifier.slice(split + 1),
      );
    });
  }

  if (selected?.state === 'present') {
    candidates.push(
      nativeCandidate(selected.path, owningManifest(selected.path)),
    );
  }
  return [
    ...new Map(
      candidates.map((candidate) => [candidate.path, candidate]),
    ).values(),
  ];
}

const adapters = {
  claude: () => new ClaudeCodeAdapter(),
  codex: () => new CodexAdapter(),
  opencode: () => new OpenCodeAdapter({ mode: 'managed' }),
};
const observations = {};
for (const [agent, [target]] of Object.entries(AGENT_RUNTIME_TARGETS)) {
  const peer = resolvePeer(target.package);
  const verdicts = await getAgentRuntimeReadiness(agent);
  const available = await adapters[agent]().isAvailable();
  const native =
    agent === 'opencode' ? undefined : locateAgentExecutable(agent);
  observations[agent] = {
    peer,
    verdicts,
    available,
    native,
    nativeCandidates: nativeFiles(agent, peer, native),
  };
}
process.stdout.write(JSON.stringify(observations));
