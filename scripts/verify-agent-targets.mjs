// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from 'yaml';

import { AGENT_RUNTIME_TARGETS } from '../dist/runtime-targets.js';

const targetsFor = (name) => AGENT_RUNTIME_TARGETS[name];
const peerOf = (name) => targetsFor(name).find((t) => t.kind === 'peer');
const cliOf = (name) => targetsFor(name).find((t) => t.kind === 'cli');

// package-26: runtime compatibility expectations come from the shipped
// descriptor, so this verifier cannot independently restate them.
export const EXPECTED_SDK_VERSIONS = Object.freeze({
  '@anthropic-ai/claude-agent-sdk': peerOf('claude').tested,
  '@openai/codex-sdk': peerOf('codex').tested,
  '@opencode-ai/sdk': peerOf('opencode').tested,
});

export const EXPECTED_CLI_VERSIONS = Object.freeze({
  opencode: cliOf('opencode').tested,
});

export const EXPECTED_SELECTED_AGENT_VERSIONS = Object.freeze({
  codex: peerOf('codex').tested,
});

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(
      `${label}: expected ${expected}, received ${String(actual)}`,
    );
  }
}

function reportedString(value) {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : undefined;
}

function selectedBinaryIdentity(selectedBinaryManifest, platform, arch) {
  const platforms = selectedBinaryManifest.platforms;
  if (
    platforms === null ||
    typeof platforms !== 'object' ||
    Array.isArray(platforms)
  ) {
    return undefined;
  }

  const platformPrefix = `${platform}-${arch}`;
  const matchingEntries = Object.entries(platforms).filter(
    ([key]) => key === platformPrefix || key.startsWith(`${platformPrefix}-`),
  );
  if (matchingEntries.length === 0) return undefined;
  const reportedIdentities = matchingEntries.map(([, entry]) =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? reportedString(entry.binary)
      : undefined,
  );
  if (reportedIdentities.some((identity) => identity === undefined)) {
    return undefined;
  }
  const identities = new Set(reportedIdentities);
  return identities.size === 1 ? identities.values().next().value : undefined;
}

export function inspectClaudeSdkSelectedBinary(
  sdkManifest,
  selectedBinaryManifest,
  runtime = process,
) {
  const sdkDeclaredVersion = reportedString(sdkManifest.claudeCodeVersion);
  const selectedBinaryVersion = reportedString(selectedBinaryManifest.version);
  const identity = selectedBinaryIdentity(
    selectedBinaryManifest,
    runtime.platform,
    runtime.arch,
  );

  if (sdkDeclaredVersion !== undefined && selectedBinaryVersion !== undefined) {
    assertEqual(
      selectedBinaryVersion,
      sdkDeclaredVersion,
      'Claude SDK selected-binary manifest',
    );
  }

  return Object.freeze({
    // Report only the executable name the SDK manifest exposes for this
    // platform. A version key or neighbouring package name is not an
    // executable identity and must not be promoted into one.
    identity: identity ?? 'unreported',
    version: selectedBinaryVersion ?? sdkDeclaredVersion ?? 'unreported',
    consistency:
      sdkDeclaredVersion !== undefined && selectedBinaryVersion !== undefined
        ? 'verified'
        : 'unreported',
  });
}

function verifySdkDeclarations(manifest, targets, label) {
  for (const { package: packageName, supportedFrom, tested } of targets) {
    assertEqual(
      manifest.peerDependencies?.[packageName],
      `>=${supportedFrom}`,
      `${label} SDK floor for ${packageName}`,
    );
    assertEqual(
      manifest.peerDependenciesMeta?.[packageName]?.optional,
      true,
      `${label} optional peer for ${packageName}`,
    );
    for (const field of ['dependencies', 'optionalDependencies']) {
      assertEqual(
        manifest[field]?.[packageName],
        undefined,
        `${label} ${field} entry for ${packageName}`,
      );
    }
    assertEqual(
      manifest.devDependencies?.[packageName],
      tested,
      `${label} SDK development pin for ${packageName}`,
    );
  }
}

export function verifySdkTargets(root = repoRoot) {
  const manifest = readJson(join(root, 'package.json'));
  const targets = Object.values(AGENT_RUNTIME_TARGETS).flat();
  const sdkTargets = targets.filter((target) => target.kind === 'peer');
  // package-16 / package-26 / package-27: repair and expected-version values
  // come from the descriptor, which must agree with the dependency metadata.
  for (const target of targets) {
    assertEqual(
      target.repairSpec,
      `${target.package}@${target.tested}`,
      `${target.package} repair spec matches the exact tested version`,
    );
  }
  verifySdkDeclarations(manifest, sdkTargets, 'package.json');

  const lock = readJson(join(root, 'package-lock.json'));
  verifySdkDeclarations(lock.packages[''], sdkTargets, 'package-lock root');
  const pnpmLock = parse(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'));
  const importer = pnpmLock.importers['.'];
  for (const { package: packageName, tested } of sdkTargets) {
    const lockedSdk = lock.packages[`node_modules/${packageName}`];
    assertEqual(
      lockedSdk?.version,
      tested,
      `package-lock resolved ${packageName}`,
    );
    assertEqual(
      lockedSdk?.dev,
      true,
      `package-lock development-only ${packageName}`,
    );
    for (const field of ['dependencies', 'optionalDependencies']) {
      assertEqual(
        importer[field]?.[packageName],
        undefined,
        `pnpm-lock ${field} entry for ${packageName}`,
      );
    }
    const pnpmDevPin = importer.devDependencies?.[packageName];
    assertEqual(
      pnpmDevPin?.specifier,
      tested,
      `pnpm-lock development pin for ${packageName}`,
    );
    assertEqual(
      pnpmDevPin?.version.split('(', 1)[0],
      tested,
      `pnpm-lock resolved ${packageName}`,
    );
    assertEqual(
      readJson(join(root, 'node_modules', packageName, 'package.json')).version,
      tested,
      `installed ${packageName}`,
    );
  }

  assertEqual(
    EXPECTED_SDK_VERSIONS['@opencode-ai/sdk'],
    EXPECTED_CLI_VERSIONS.opencode,
    'OpenCode SDK/CLI target alignment',
  );

  const claudeManifest = readJson(
    join(
      root,
      'node_modules',
      '@anthropic-ai',
      'claude-agent-sdk',
      'package.json',
    ),
  );
  const claudeSelectedBinary = inspectClaudeSdkSelectedBinary(
    claudeManifest,
    readJson(
      join(
        root,
        'node_modules',
        '@anthropic-ai',
        'claude-agent-sdk',
        'manifest.json',
      ),
    ),
  );

  const codexTarget = peerOf('codex');
  const codexSdkManifestPath = realpathSync(
    join(root, 'node_modules', codexTarget.package, 'package.json'),
  );
  const codexSdkManifest = readJson(codexSdkManifestPath);
  assertEqual(
    codexSdkManifest.dependencies?.[codexTarget.bundles],
    EXPECTED_SELECTED_AGENT_VERSIONS.codex,
    'Codex SDK-selected CLI declaration',
  );
  assertEqual(
    readJson(
      createRequire(codexSdkManifestPath).resolve(
        `${codexTarget.bundles}/package.json`,
      ),
    ).version,
    EXPECTED_SELECTED_AGENT_VERSIONS.codex,
    'Codex SDK-resolved CLI package',
  );

  return Object.freeze({ claudeSelectedBinary });
}

function commandOutput(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 10_000,
  });
  if (result.error) {
    throw new Error(`${command} could not start: ${result.error.message}`);
  }
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited ${String(result.status)}: ${output.trim()}`,
    );
  }
  return output;
}

export function verifyCliTargets() {
  assertEqual(
    commandOutput('opencode', ['--version']).trim(),
    EXPECTED_CLI_VERSIONS.opencode,
    'OpenCode CLI version',
  );

  const help = commandOutput('opencode', ['serve', '--help']);
  for (const flag of ['--hostname', '--port']) {
    if (!help.includes(flag)) {
      throw new Error(`OpenCode serve help is missing ${flag}`);
    }
  }
}

function isMainModule() {
  return process.argv[1] === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const { claudeSelectedBinary } = verifySdkTargets();
  if (!process.argv.includes('--sdk-only')) {
    verifyCliTargets();
  }
  process.stdout.write(
    `Claude SDK selected binary: identity=${claudeSelectedBinary.identity}, ` +
      `version=${claudeSelectedBinary.version}, ` +
      `consistency=${claudeSelectedBinary.consistency}.\n`,
  );
  process.stdout.write('Agent conformance targets verified.\n');
}
