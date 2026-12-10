#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { auditDecision } from './development-audit-policy.mjs';

import {
  npm,
  productionInstallOptions as PRODUCTION_INSTALL_OPTIONS,
} from './packed-sdk-test-utils.mjs';
import { verifyPackedPeerRepairs } from './verify-packed-peer-repairs.mjs';
import { verifyPackedSdkVersions } from './verify-packed-sdk-versions.mjs';
import { EXPECTED_SDK_VERSIONS } from './verify-agent-targets.mjs';
import { AGENT_RUNTIME_TARGETS } from '../dist/runtime-targets.js';
import { packageManagerInvocation } from '../dist/npm-repair-command.js';

const PACKAGE_NAME = '@sublang/cligent';
const NODE_RUNTIME_VERSION = '18.3.0';
const CLAUDE_NODE_RUNTIME_VERSION = '18.14.0';
const TYPESCRIPT_VERSION = '5.4.5';
const NODE_TYPES_VERSION = '18.19.24';
const RETIRED_SDK_INSTALLER = 'repair-included-runtimes.mjs';
const EXPECTED_RUNTIME_DEPENDENCIES = Object.freeze({
  '@playwright/mcp': '0.0.77',
  semver: '7.8.5',
  'smol-toml': '1.9.1',
  yaml: '^2.8.4',
});
// package-26: derived from the shipped descriptor, never restated here. A
// second copy of a floor is exactly the drift this work removes.
const EXPECTED_OPTIONAL_PEERS = Object.freeze(
  Object.fromEntries(
    Object.values(AGENT_RUNTIME_TARGETS)
      .flat()
      .filter((target) => target.kind === 'peer')
      .map((target) => [target.package, `>=${target.supportedFrom}`]),
  ),
);
const SDK_SPECIFIERS = Object.entries(EXPECTED_SDK_VERSIONS).map(
  ([name, version]) => `${name}@${version}`,
);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npmInvocation = packageManagerInvocation('npm');
if (!npmInvocation) throw new Error('Distributable verification requires npm');
if (process.argv.length > 2)
  throw new Error('unknown distributable verification option');
// Canonical, because tmux-play reports the tree it actually resolves from and
// macOS exposes the same temporary directory through both /var and /private/var.
const verificationRoot = realpathSync(
  mkdtempSync(join(tmpdir(), 'cligent-distributable-')),
);
const npmCache =
  process.env.CLIGENT_VERIFY_NPM_CACHE ?? join(verificationRoot, 'npm-cache');
const evidenceDirectory =
  process.env.CLIGENT_VERIFY_EVIDENCE_DIR ??
  realpathSync(mkdtempSync(join(tmpdir(), 'cligent-distributable-evidence-')));
console.log('Distributable evidence directory: ' + evidenceDirectory);
let commandSequence = 0;
if (evidenceDirectory)
  mkdirSync(evidenceDirectory, { recursive: true, mode: 0o700 });
const packDirectory = join(verificationRoot, 'pack');
const productionConsumer = join(verificationRoot, 'production-consumer');
const typeConsumer = join(verificationRoot, 'type-consumer');
const sdkGlobalPrefix = join(verificationRoot, 'sdk-global');
const sdkNestedConsumer = join(verificationRoot, 'sdk-nested-consumer');
const CLAUDE_PROBE_FILENAME = 'claude-runtime-authority-probe.mjs';
const CODEX_PROBE_FILENAME = 'codex-resolution-probe.mjs';
const codexProbeHomeDirectory = join(verificationRoot, 'codex-home');
const codexProbeWorkDirectory = join(verificationRoot, 'codex-probe-workdir');
const RUNTIME_DECOY_VERSION = '99.99.99';
const tmuxPlayHarnessBin = join(verificationRoot, 'tmux-play-harness-bin');
const tmuxPlayConfigHome = join(verificationRoot, 'tmux-play-xdg');
const tmuxPlayHome = join(verificationRoot, 'tmux-play-home');
const tmuxPlayWorkDirectory = join(verificationRoot, 'tmux-play-workdir');
const tmuxPlayTmp = join(verificationRoot, 'tmux-play-tmp');
const tmuxPlayLog = join(verificationRoot, 'tmux-play-tmux.jsonl');
const tmuxPlayHomeConfig = join(tmuxPlayConfigHome, 'tmux-play', 'config.yaml');

function fail(message) {
  throw new Error(`distributable verification: ${message}`);
}

function run(command, args, options = {}) {
  const started = Date.now();
  const [program, ...prefix] = command === npm ? npmInvocation : [command];
  const result = spawnSync(program, [...prefix, ...args], {
    cwd: options.cwd ?? repoRoot,
    encoding: 'utf8',
    timeout: options.timeout ?? 1_800_000,
    env: {
      ...process.env,
      npm_config_cache: npmCache,
      npm_config_fund: 'false',
      ...options.env,
    },
  });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (evidenceDirectory) {
    let receipt = JSON.stringify(
      {
        command,
        args,
        cwd: options.cwd ?? repoRoot,
        elapsedMs: Date.now() - started,
        status: result.status,
        signal: result.signal,
        stdout,
        stderr,
        error: result.error?.message,
      },
      null,
      2,
    );
    for (const [key, value] of Object.entries(process.env))
      if (
        /(?:TOKEN|KEY|PASSWORD|SECRET)/i.test(key) &&
        value &&
        value.length >= 8
      )
        receipt = receipt.split(value).join('[REDACTED]');
    writeFileSync(
      join(
        evidenceDirectory,
        `${String(++commandSequence).padStart(4, '0')}.json`,
      ),
      receipt + '\n',
      { mode: 0o600 },
    );
  }

  if (evidenceDirectory && (result.error || result.status !== 0)) {
    const logs = join(npmCache, '_logs');
    if (existsSync(logs))
      for (const file of readdirSync(logs)) {
        if (!file.endsWith('.log')) continue;
        let content = readFileSync(join(logs, file), 'utf8');
        for (const [key, value] of Object.entries(process.env))
          if (
            /(?:TOKEN|KEY|PASSWORD|SECRET)/i.test(key) &&
            value &&
            value.length >= 8
          )
            content = content.split(value).join('[REDACTED]');
        writeFileSync(join(evidenceDirectory, 'npm-' + file), content, {
          mode: 0o600,
        });
      }
  }

  const output = `${stdout}${stderr ? `${stdout ? '\n' : ''}${stderr}` : ''}`;

  if (result.error) {
    fail(`${command} could not start: ${result.error.message}`);
  }
  if (!(options.allowedStatuses ?? [0]).includes(result.status)) {
    fail(
      `${command} ${args.join(' ')} exited ${String(result.status)}${
        output.trim() ? `:\n${output.trim()}` : ''
      }`,
    );
  }

  return { stdout, stderr, output, status: result.status };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    fail(`${label}: expected ${String(expected)}, received ${String(actual)}`);
  }
}

function assertDeepEqual(actual, expected, label) {
  if (!isDeepStrictEqual(actual, expected)) {
    fail(
      `${label}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
    );
  }
}

function assertRuntimeDependencyShape(packageName, manifest) {
  assertDeepEqual(
    manifest.dependencies ?? {},
    {},
    `${packageName} transitive runtime dependencies`,
  );
  assertDeepEqual(
    manifest.optionalDependencies ?? {},
    {},
    `${packageName} optional transitive runtime dependencies`,
  );
  assertDeepEqual(
    manifest.peerDependencies ?? {},
    {},
    `${packageName} runtime peer dependencies`,
  );
  assertDeepEqual(
    manifest.bundleDependencies ?? manifest.bundledDependencies ?? [],
    [],
    `${packageName} bundled transitive runtime dependencies`,
  );
}

function parsePackResult(stdout) {
  const start = stdout.search(/\[\s*\{/);
  const end = stdout.lastIndexOf(']');
  if (start < 0 || end < start) {
    fail(`npm pack did not return JSON metadata:\n${stdout.trim()}`);
  }

  let result;
  try {
    result = JSON.parse(stdout.slice(start, end + 1));
  } catch (error) {
    fail(
      `npm pack returned invalid JSON metadata: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (!Array.isArray(result) || result.length !== 1) {
    fail('npm pack did not describe exactly one tarball');
  }
  return result[0];
}

function assertManifestPlacement(manifest, label) {
  assertEqual(manifest.name, PACKAGE_NAME, `${label} package name`);
  assertEqual(manifest.engines?.node, '>=18.3.0', `${label} Node floor`);
  assertDeepEqual(
    Object.keys(manifest.exports ?? {})
      .filter((path) => path.startsWith('./adapters/'))
      .sort(),
    ['./adapters/claude-code', './adapters/codex', './adapters/opencode'],
    `${label} adapter subpaths`,
  );
  assertDeepEqual(
    manifest.dependencies ?? {},
    EXPECTED_RUNTIME_DEPENDENCIES,
    `${label} runtime dependencies`,
  );
  assertDeepEqual(
    manifest.optionalDependencies ?? {},
    {},
    `${label} optional dependencies`,
  );
  for (const field of ['bundleDependencies', 'bundledDependencies']) {
    assertDeepEqual(manifest[field] ?? [], [], `${label} ${field}`);
  }
  assertDeepEqual(
    manifest.peerDependencies ?? {},
    EXPECTED_OPTIONAL_PEERS,
    `${label} agent peers`,
  );

  const expectedPeerMeta = Object.fromEntries(
    Object.keys(EXPECTED_OPTIONAL_PEERS).map((packageName) => [
      packageName,
      { optional: true },
    ]),
  );
  assertDeepEqual(
    manifest.peerDependenciesMeta ?? {},
    expectedPeerMeta,
    `${label} optional peer metadata`,
  );

  for (const [packageName, version] of Object.entries(EXPECTED_SDK_VERSIONS)) {
    assertEqual(
      manifest.devDependencies?.[packageName],
      version,
      `${label} exact ${packageName} development target`,
    );
  }
}

function packagedTargets(manifest) {
  const targets = new Set(['package.json', 'LICENSE', 'README.md']);

  for (const value of [manifest.main, manifest.types]) {
    if (typeof value === 'string') targets.add(value.replace(/^\.\//, ''));
  }
  for (const value of Object.values(manifest.bin ?? {})) {
    if (typeof value === 'string') targets.add(value.replace(/^\.\//, ''));
  }
  for (const conditions of Object.values(manifest.exports ?? {})) {
    if (typeof conditions === 'string') {
      targets.add(conditions.replace(/^\.\//, ''));
      continue;
    }
    for (const value of Object.values(conditions ?? {})) {
      if (typeof value === 'string') targets.add(value.replace(/^\.\//, ''));
    }
  }

  return targets;
}

function assertTarballManifest(packed, manifest) {
  if (!packed || typeof packed.filename !== 'string') {
    fail('npm pack metadata did not include a tarball filename');
  }
  const tarballPath = join(packDirectory, packed.filename);
  if (!existsSync(tarballPath)) {
    fail(`npm pack did not create ${packed.filename}`);
  }

  const packedPaths = new Set(
    Array.isArray(packed.files)
      ? packed.files.map((file) => file?.path).filter(Boolean)
      : [],
  );
  assertDeepEqual(packed.bundled ?? [], [], 'npm pack bundled packages');
  if (packedPaths.has(`bin/${RETIRED_SDK_INSTALLER}`))
    fail('tarball contains the removed SDK installer');
  const packedManifest = JSON.parse(
    run('tar', ['-xOf', tarballPath, 'package/package.json']).stdout,
  );
  assertManifestPlacement(packedManifest, 'packed manifest');
  for (const field of ['version', 'exports', 'bin', 'main', 'types']) {
    assertDeepEqual(packedManifest[field], manifest[field], `packed ${field}`);
  }
  for (const hook of [
    'preinstall',
    'install',
    'postinstall',
    'prepublish',
    'prepare',
    'dependencies',
  ]) {
    const script = packedManifest.scripts?.[hook];
    if (typeof script !== 'string') continue;
    const installsSdk =
      /\b(?:npm|pnpm|yarn|bun)\b[^\n]*\b(?:install|add|i)\b/.test(script) &&
      Object.keys(EXPECTED_OPTIONAL_PEERS).some((peer) =>
        script.includes(peer),
      );
    if (installsSdk || script.includes(RETIRED_SDK_INSTALLER))
      fail(`packed ${hook} hook contains an SDK installation command`);
  }
  for (const target of packagedTargets(manifest)) {
    if (!packedPaths.has(target)) {
      fail(`tarball omitted public package target ${target}`);
    }
  }
  for (const path of packedPaths) {
    if (
      path.startsWith('src/') ||
      path.startsWith('scripts/') ||
      path.startsWith('node_modules/')
    ) {
      fail(`tarball unexpectedly contains repository-only path ${path}`);
    }
  }

  return { tarballPath, packedManifest };
}

function assertAuditClean(label, args, options = {}) {
  const { stdout, status } = run(npm, args, {
    ...options,
    allowedStatuses: [0, 1],
  });
  let audit;
  try {
    audit = JSON.parse(stdout);
  } catch (error) {
    fail(
      `${label} audit did not return JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const manifest = readJson(join(repoRoot, 'package.json'));
  const lockBytes = readFileSync(
    join(options.cwd ?? repoRoot, 'package-lock.json'),
  );
  const decision = auditDecision(audit, {
    status,
    scope: label === 'full graph' ? 'full-development' : 'production',
    version: manifest.version,
    lock: JSON.parse(lockBytes),
  });
  const receipt = {
    label,
    version: manifest.version,
    rawAuditStatus: status,
    lockSHA256: createHash('sha256').update(lockBytes).digest('hex'),
    ...decision,
  };
  if (evidenceDirectory)
    writeFileSync(
      join(evidenceDirectory, `audit-${label.replaceAll(' ', '-')}.json`),
      JSON.stringify(receipt, null, 2) + '\n',
    );
  console.log('Dependency audit decision: ' + JSON.stringify(receipt));
}

function createConsumer(directory, name) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'package.json'),
    `${JSON.stringify(
      {
        name,
        private: true,
        type: 'module',
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

function writePeerAbsenceProbe(owner) {
  // Anchor the ESM resolver alongside the actual adapters. A root-only path
  // check would miss a nested or ancestor SDK, and a CommonJS resolver would
  // choose different exports for an import-only SDK.
  const probe = join(
    realpathSync(owner),
    'dist',
    'adapters',
    'verify-peer-absence.mjs',
  );
  writeFileSync(
    probe,
    `for (const peer of ${JSON.stringify(Object.keys(EXPECTED_OPTIONAL_PEERS))}) {
  try {
    await import(peer);
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND' &&
        error.message.startsWith(\`Cannot find package '\${peer}' imported from \`)) continue;
    throw new Error(\`The resolver found a broken or unusable peer \${peer}\`, { cause: error });
  }
  throw new Error(\`Unexpected peer \${peer} resolved from \${import.meta.url}\`);
}
process.stdout.write('All three Agent SDKs are absent from the installed Cligent resolution path.\\n');
`,
    'utf8',
  );
  return probe;
}

function writeRuntimeConsumer(peerProbe) {
  writeFileSync(
    join(productionConsumer, 'runtime-consumer.mjs'),
    `import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

const expectedVersion = 'v${NODE_RUNTIME_VERSION}';
if (process.version !== expectedVersion) {
  throw new Error(\`expected Node \${expectedVersion}, received \${process.version}\`);
}

await import(${JSON.stringify(pathToFileURL(peerProbe).href)});
const nodeModulesRoot = join(process.cwd(), 'node_modules');
const [root, claude, codex, opencode, tmuxPlay, fanout, runtimeTargets] =
  await Promise.all([
    import('@sublang/cligent'),
    import('@sublang/cligent/adapters/claude-code'),
    import('@sublang/cligent/adapters/codex'),
    import('@sublang/cligent/adapters/opencode'),
    import('@sublang/cligent/tmux-play'),
    import('@sublang/cligent/captains/fanout'),
    import('@sublang/cligent/runtime-targets'),
  ]);

for (const [label, value] of [
  ['root Cligent', root.Cligent],
  ['ClaudeCodeAdapter', claude.ClaudeCodeAdapter],
  ['CodexAdapter', codex.CodexAdapter],
  ['OpenCodeAdapter', opencode.OpenCodeAdapter],
  ['TmuxPlayRuntime', tmuxPlay.TmuxPlayRuntime],
  ['FanoutCaptain', fanout.FanoutCaptain],
  ['fanout default factory', fanout.default],
  ['getFastModeSupport', root.getFastModeSupport],
  ['isFastModeSupported', root.isFastModeSupported],
  ['assertFastModeSupported', root.assertFastModeSupported],
  ['getAttachmentSupport', root.getAttachmentSupport],
  ['getAgentRuntimeReadiness', root.getAgentRuntimeReadiness],
  ['estimateCost', root.estimateCost],
  ['getDefaultPricingCachePath', root.getDefaultPricingCachePath],
]) {
  if (typeof value !== 'function') throw new Error(\`missing public export \${label}\`);
}
if (root.EFFORT_SUPPORT['claude-code'].values.at(-1) !== 'ultracode') {
  throw new Error('root effort metadata is unavailable or stale');
}
if (root.EFFORT_SUPPORT.codex.values.at(-1) !== 'ultra') {
  throw new Error('Codex effort metadata is unavailable or stale');
}
if (root.EFFORT_SUPPORT.opencode.values.join(',') !== 'minimal,low,medium,high,xhigh,max') {
  throw new Error('OpenCode portable effort ladder is unavailable or stale');
}
const expectedFastModeSupport = {
  'claude-code': [true, 'init-and-done', true, true],
  codex: [true, 'none', true, true],
  opencode: [false, 'none', false, false],
};
const expectedSupportKeys = Object.keys(expectedFastModeSupport).sort().join(',');
for (const name of [
  'ATTACHMENT_SUPPORT',
  'EFFORT_SUPPORT',
  'FAST_MODE_SUPPORT',
  'NATIVE_SKILL_SUPPORT',
  'SKILL_SUPPORT',
  'SUBAGENT_MODEL_SUPPORT',
]) {
  if (Object.keys(root[name]).sort().join(',') !== expectedSupportKeys) {
    throw new Error(\`unexpected built-in adapters in \${name}\`);
  }
}
if (
  root.AGENT_RUNTIME_TARGETS !== runtimeTargets.AGENT_RUNTIME_TARGETS ||
  Object.keys(runtimeTargets.AGENT_RUNTIME_TARGETS).sort().join(',') !==
    'claude,codex,opencode'
) {
  throw new Error('runtime targets are unavailable or stale');
}
if (!Object.isFrozen(root.FAST_MODE_SUPPORT)) {
  throw new Error('root fast-mode metadata is mutable');
}
for (const [agent, expected] of Object.entries(expectedFastModeSupport)) {
  const support = root.FAST_MODE_SUPPORT[agent];
  const actual = support && [
    support.requestSupported,
    support.observation,
    support.modelDependent,
    support.accountDependent,
  ];
  if (
    support === undefined ||
    !Object.isFrozen(support) ||
    JSON.stringify(actual) !== JSON.stringify(expected) ||
    typeof support.notes !== 'string' ||
    support.notes.length === 0
  ) {
    throw new Error(\`\${agent} fast-mode metadata is unavailable or stale\`);
  }
}
if (
  root.getFastModeSupport('claude') !==
    root.FAST_MODE_SUPPORT['claude-code'] ||
  !root.isFastModeSupported('codex') ||
  root.isFastModeSupported('opencode')
) {
  throw new Error('root fast-mode helpers are unavailable or stale');
}
root.assertFastModeSupported('codex');

if (
  !Object.isFrozen(root.ATTACHMENT_SUPPORT) ||
  root.getAttachmentSupport('claude') !== root.ATTACHMENT_SUPPORT['claude-code'] ||
  !root.ATTACHMENT_SUPPORT.opencode.mimeTypes.includes('video/*') ||
  root.getAttachmentSupport('custom') !== undefined
) {
  throw new Error('root attachment transport metadata is unavailable or stale');
}

// cost-estimation-15: exercise the installed public API on the Node floor.
const cachePath = root.getDefaultPricingCachePath();
if (typeof cachePath !== 'string' || !isAbsolute(cachePath)) {
  throw new Error('default pricing cache path is not an absolute string');
}
const callerCachePath = join(process.cwd(), 'caller-pricing-must-not-write.json');
const prices = { input: 2, output: 10, cacheRead: 0.5, cacheWrite: 3, reasoning: 20 };
const costUsage = {
  toolUses: 2,
  cost: { amount: 7, currency: 'USD', source: 'provider-reported' },
  tokens: {
    coverage: 'partial',
    totals: {
      input: { total: 1_000_000, uncached: 500_000, cacheRead: 250_000, cacheWrite: 250_000 },
      output: { total: 200_000, visible: 100_000, reasoning: 100_000 },
    },
  },
};
const costUsageBefore = JSON.stringify(costUsage);
const originalFetch = globalThis.fetch;
globalThis.fetch = () => { throw new Error('caller prices attempted network access'); };
try {
  const estimatePromise = root.estimateCost(costUsage, { prices, cachePath: callerCachePath });
  if (!(estimatePromise instanceof Promise)) {
    throw new Error('estimateCost did not return a Promise');
  }
  const estimate = await estimatePromise;
  // 0.5M * $2 + 0.25M * $0.50 + 0.25M * $3 + 0.1M * $10 + 0.1M * $20.
  if (
    estimate.status !== 'estimated' ||
    Math.abs(estimate.amount - 4.875) > 1e-12 ||
    estimate.coverage !== 'partial' ||
    estimate.currency !== 'USD' ||
    estimate.source.type !== 'caller' ||
    estimate.records.length !== 1 ||
    Math.abs(estimate.records[0].amount - 4.875) > 1e-12
  ) {
    throw new Error('installed estimator did not preserve inclusive subset arithmetic');
  }
  const zero = await root.estimateCost({
    toolUses: 0,
    tokens: { coverage: 'complete', totals: { input: { total: 0 }, output: { total: 0 } } },
  }, { prices: { input: 0, output: 0 }, cachePath: callerCachePath });
  if (zero.status !== 'estimated' || zero.amount !== 0 || zero.coverage !== 'complete') {
    throw new Error('installed estimator did not preserve authentic zero usage and rates');
  }
  const unavailable = await root.estimateCost({ toolUses: 0 }, { prices });
  if (unavailable.status !== 'unavailable' || unavailable.reason !== 'tokens-unavailable') {
    throw new Error('installed estimator did not distinguish absent tokens');
  }
  if (JSON.stringify(costUsage) !== costUsageBefore || existsSync(callerCachePath)) {
    throw new Error('caller-price estimation mutated usage or created a pricing cache');
  }
} finally {
  globalThis.fetch = originalFetch;
}

const installedBin = join(
  nodeModulesRoot,
  '.bin',
  process.platform === 'win32' ? 'tmux-play.cmd' : 'tmux-play',
);
if (!existsSync(installedBin)) throw new Error('installed tmux-play bin link is missing');

const help = spawnSync(
  installedBin,
  ['--help'],
  {
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      PATH: [dirname(process.execPath), process.env.PATH]
        .filter(Boolean)
        .join(delimiter),
    },
    shell: process.platform === 'win32',
  },
);
const helpOutput = \`\${help.stdout ?? ''}\n\${help.stderr ?? ''}\`;
if (help.error) throw help.error;
if (help.status !== 0 || !/Usage:\\r?\\n  tmux-play/.test(helpOutput)) {
  throw new Error(\`installed tmux-play --help failed: \${helpOutput.trim()}\`);
}

process.stdout.write(
  'Node 18.3.0 peer-free imports, cost estimation and installed launcher verified.\\n',
);
`,
    'utf8',
  );
}

function writeTypeConsumer() {
  writeFileSync(
    join(typeConsumer, 'type-consumer.ts'),
    `import {
  Cligent,
  agentRuntimeTargets,
  classifyRuntime,
  describeRuntimeReadiness,
  getAgentRuntimeReadiness,
  type AgentRuntimeReadiness,
  type RuntimeReadiness,
  createEvent,
  EFFORT_SUPPORT,
  FAST_MODE_SUPPORT,
  assertFastModeSupported,
  getFastModeSupport,
  isFastModeSupported,
  estimateCost,
  getDefaultPricingCachePath,
  type CostEstimationOptions,
  type CostEstimationUnavailableReason,
  type CostEstimateRecord,
  type CostEstimateResult,
  type TokenPrices,
  type ClaudeEffort,
  type CodexEffort,
  type DonePayload,
  type FastModeObservation,
  type FastModeTerminalObservation,
  type InitPayload,
  type OpenCodeEffort,
  type PortableEffort,
  type Attachment,
  type McpServers,
  type MediaPayload,
} from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
import { CodexAdapter } from '@sublang/cligent/adapters/codex';
import { OpenCodeAdapter } from '@sublang/cligent/adapters/opencode';
import type { AgentRuntimeName } from '@sublang/cligent/runtime-targets';
import type {
  AgentCallSettings,
  Captain,
  CaptainConfig,
  PlayerConfig,
} from '@sublang/cligent/tmux-play';
import createFanoutCaptain, {
  FanoutCaptain,
} from '@sublang/cligent/captains/fanout';

// Existing hosts construct version-only fixtures and pass classifications to helpers.
const target = agentRuntimeTargets()[0];
const fixture: RuntimeReadiness = {
  target, state: 'missing', repair: { spec: target.repairSpec, steps: [] },
};
const classified: RuntimeReadiness = classifyRuntime(target, false);
describeRuntimeReadiness(fixture);
describeRuntimeReadiness(classified);
const probed: readonly AgentRuntimeReadiness[] = await getAgentRuntimeReadiness('claude');
for (const verdict of probed) {
  describeRuntimeReadiness(verdict);
  void verdict.repair.guidance.kind;
}

const claude = new Cligent(new ClaudeCodeAdapter(), {
  effort: 'ultracode',
  fastMode: true,
});
const codex = new Cligent(new CodexAdapter(), {
  effort: 'ultra',
  fastMode: false,
});
const opencode = new Cligent(new OpenCodeAdapter(), { effort: 'minimal' });

const mcpServers: McpServers = { browser: { type: 'stdio', command: 'server', args: [] } };
const browserAgent = new Cligent(new ClaudeCodeAdapter(), { browser: true, mcpServers });
browserAgent.run('inspect', { browser: false, mcpServers: {} });
browserAgent.getCapabilities({ cwd: '/work', allowedTools: [] });
browserAgent.prepareBrowser({ timeoutMs: 10_000, onProgress: ({ stage }) => console.log(stage) });
// @ts-expect-error Browser preparation does not accept input attachments.
browserAgent.prepareBrowser({ attachments: [{ path: 'image.png' }] });
const figure: MediaPayload = { mimeType: 'image/png', source: { type: 'base64', data: 'cGl4ZWw=' } };
createEvent('media', 'claude-code', figure);
// @ts-expect-error Browser selection is boolean.
browserAgent.run('inspect', { browser: 'automatic' });
// @ts-expect-error Unknown MCP transports are not accepted.
browserAgent.run('inspect', { mcpServers: { server: { type: 'sse', url: 'https://example.com' } } });

const attachments: readonly Attachment[] = [{ path: 'screen.png' }];
claude.run('describe', { attachments });
codex.run('describe', { attachments });
opencode.run('describe', { attachments: [{ path: 'clip.mp4' }] });
// @ts-expect-error Attachments are per-call and not instance defaults.
new Cligent(new CodexAdapter(), { attachments });

claude.run('typed consumer', { effort: 'ultracode', fastMode: false });
codex.run('typed consumer', { effort: 'ultra', fastMode: true });
opencode.run('typed consumer', { effort: 'xhigh' });
// @ts-expect-error Codex-native effort must not reach Claude.
claude.run('typed consumer', { effort: 'ultra' });
// @ts-expect-error Claude-native effort must not reach Codex.
codex.run('typed consumer', { effort: 'ultracode' });
// @ts-expect-error OpenCode accepts only portable effort values.
opencode.run('typed consumer', { effort: 'ultracode' });
// @ts-expect-error OpenCode exposes no native fast-mode request surface.
opencode.run('typed consumer', { fastMode: true });

const claudeValues: readonly ClaudeEffort[] = EFFORT_SUPPORT['claude-code'].values;
const codexValues: readonly CodexEffort[] = EFFORT_SUPPORT.codex.values;
const opencodeValues: readonly OpenCodeEffort[] = EFFORT_SUPPORT.opencode.values;
const portableValues: readonly PortableEffort[] = opencodeValues;
const runtimeNames: Record<AgentRuntimeName, true> = {
  claude: true,
  codex: true,
  opencode: true,
};
const claudeFastModeSupport = getFastModeSupport('claude');
const codexFastModeSupported: boolean = isFastModeSupported('codex');
const claudeFastModeObservation: 'init-and-done' =
  FAST_MODE_SUPPORT['claude-code'].observation;
assertFastModeSupported('codex');

const initFastMode: FastModeObservation = {
  state: 'on',
  disabledReason: 'pending',
};
const doneFastMode: FastModeTerminalObservation = {
  state: 'cooldown',
  responseSpeed: 'standard',
};
const initPayload: InitPayload = {
  model: 'claude-opus-5-5',
  cwd: '.',
  tools: [],
  fastMode: initFastMode,
};
const donePayload: DonePayload = {
  status: 'success',
  usage: { toolUses: 0 },
  durationMs: 0,
  fastMode: doneFastMode,
};
const invalidInitFastMode: FastModeObservation = {
  // @ts-expect-error Response speed is available only on terminal observations.
  responseSpeed: 'fast',
};

// cost-estimation-15: public declarations compile on TypeScript 5.4.
const tokenPrices: TokenPrices = { input: 2, output: 10, cacheRead: 0.5, cacheWrite: 3, reasoning: 20 };
const pricingCachePath: string = getDefaultPricingCachePath();
const estimationOptions: CostEstimationOptions = {
  prices: tokenPrices, model: 'caller-model', provider: 'caller-provider',
  cachePath: pricingCachePath, timeoutMs: 1000,
};
const estimatePromise: Promise<CostEstimateResult> = estimateCost(donePayload.usage, estimationOptions);
async function checkEstimateTypes(): Promise<void> {
  const result = await estimatePromise;
  if (result.status === 'estimated') {
    const amount: number = result.amount;
    const currency: 'USD' = result.currency;
    const coverage: 'complete' | 'partial' = result.coverage;
    const records: CostEstimateRecord[] = result.records;
    const assumptions: string[] = result.assumptions;
    const estimatedAt: string = result.estimatedAt;
    if (result.source.type === 'models.dev') {
      const stale: boolean = result.source.stale;
      const fetchedAt: string = result.source.fetchedAt;
      void stale; void fetchedAt;
    } else {
      const callerSource: 'caller' = result.source.type;
      void callerSource;
    }
    // @ts-expect-error An estimate has no unavailability reason.
    result.reason;
    void amount; void currency; void coverage; void records; void assumptions; void estimatedAt;
  } else {
    const reason: CostEstimationUnavailableReason = result.reason;
    const message: string = result.message;
    // @ts-expect-error An unavailable result has no estimated amount.
    result.amount;
    void reason; void message;
  }
}
// @ts-expect-error Required output price must not disappear from the rate card.
const incompletePrices: TokenPrices = { input: 2 };
// @ts-expect-error A token rate is numeric, not a numeric string.
const stringPrices: TokenPrices = { input: '2', output: 10 };
void checkEstimateTypes;
void incompletePrices;
void stringPrices;

const players: PlayerConfig[] = [
  { id: 'claude', adapter: 'claude', effort: 'ultracode', fastMode: true },
  { id: 'codex', adapter: 'codex', effort: 'ultra', fastMode: false },
  { id: 'opencode', adapter: 'opencode', effort: 'minimal' },
];
// @ts-expect-error OpenCode player configuration rejects fast mode.
const invalidOpenCodePlayer: PlayerConfig = {
  id: 'opencode-fast', adapter: 'opencode', fastMode: true,
};
const captains: CaptainConfig[] = [
  {
    adapter: 'claude',
    from: '@sublang/cligent/captains/fanout',
    effort: 'ultracode',
    fastMode: true,
    options: null,
  },
  {
    adapter: 'codex',
    from: '@sublang/cligent/captains/fanout',
    effort: 'ultra',
    fastMode: false,
    options: null,
  },
  {
    adapter: 'opencode',
    from: '@sublang/cligent/captains/fanout',
    effort: 'max',
    options: null,
  },
];
// @ts-expect-error OpenCode Captain configuration rejects fast mode.
const invalidOpenCodeCaptain: CaptainConfig = {
  adapter: 'opencode', from: '@sublang/cligent/captains/fanout', fastMode: false, options: null,
};
const callSettings: AgentCallSettings = {
  model: { kind: 'provider-default' },
  effort: { kind: 'value', value: 'high' },
  fastMode: false,
};
const fanout: Captain = createFanoutCaptain();
const namedFanout: Captain = new FanoutCaptain();

void claudeValues;
void codexValues;
void opencodeValues;
void portableValues;
void runtimeNames;
void claudeFastModeSupport;
void codexFastModeSupported;
void claudeFastModeObservation;
void initFastMode;
void doneFastMode;
void initPayload;
void donePayload;
void invalidInitFastMode;
void players;
void invalidOpenCodePlayer;
void captains;
void invalidOpenCodeCaptain;
void callSettings;
void fanout;
void namedFanout;
`,
    'utf8',
  );

  writeFileSync(
    join(typeConsumer, 'tsconfig.json'),
    `${JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          target: 'ES2022',
          module: 'Node16',
          moduleResolution: 'Node16',
          types: ['node'],
        },
        include: ['type-consumer.ts'],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

// package-16: Claude compatibility belongs to the SDK that the adapter loads,
// not to an unrelated package with the selected executable's historical name.
// This runs from an installed tarball tree with both packages physically
// present, so a reader that searches cligent's ambient roots is distinguishable
// from one that reports the SDK domain honestly.
function writeClaudeRuntimeAuthorityProbe(directory) {
  const probePath = join(directory, CLAUDE_PROBE_FILENAME);
  writeFileSync(
    probePath,
    `import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const rootSpecifier = process.env.CLAUDE_PROBE_ROOT;
const adapterSpecifier = process.env.CLAUDE_PROBE_ADAPTER;
const expectedVersion = process.env.CLAUDE_PROBE_EXPECTED_VERSION;
const expectedSdkRoot = process.env.CLAUDE_PROBE_SDK_ROOT;

if (!rootSpecifier) throw new Error('CLAUDE_PROBE_ROOT is required');
if (!adapterSpecifier) throw new Error('CLAUDE_PROBE_ADAPTER is required');
if (!expectedVersion) {
  throw new Error('CLAUDE_PROBE_EXPECTED_VERSION is required');
}
if (!expectedSdkRoot) throw new Error('CLAUDE_PROBE_SDK_ROOT is required');
if (
  process.env.CLAUDE_PROBE_EXPECTED_NODE &&
  process.versions.node !== process.env.CLAUDE_PROBE_EXPECTED_NODE
) {
  throw new Error(
    'expected Node ' + process.env.CLAUDE_PROBE_EXPECTED_NODE + ', got ' + process.versions.node,
  );
}

const {
  AGENT_RUNTIME_TARGETS,
  classifyRuntime,
  describeRuntimeReadiness,
  getAgentRuntimeReadiness,
  readRuntimeVersion,
} = await import(rootSpecifier);
const { ClaudeCodeAdapter } = await import(adapterSpecifier);
const target = AGENT_RUNTIME_TARGETS.claude[0];
if (!target || target.kind !== 'peer') {
  throw new Error('Claude peer runtime target is missing');
}
if ('bundles' in target) {
  throw new Error(
    'Claude target still treats an ambient package as its version authority: ' +
      target.bundles,
  );
}
const runtimeIdentity = target.bundles ?? target.package;
if (runtimeIdentity !== '@anthropic-ai/claude-agent-sdk') {
  throw new Error(
    'Claude runtime identity is ' +
      runtimeIdentity +
      ', expected the SDK',
  );
}

const installed = readRuntimeVersion(target);
if (installed !== expectedVersion) {
  throw new Error(
    'Claude runtime version is ' +
      installed +
      ', expected SDK ' +
      expectedVersion,
  );
}
const available = await new ClaudeCodeAdapter().isAvailable();
const expectedAvailable = process.env.CLAUDE_PROBE_EXPECTED_STATE !== 'missing';
if (available !== expectedAvailable) throw new Error('Unexpected Claude SDK availability on Node ' + process.version);
const classified = classifyRuntime(target, available);
assert.equal(classified.installed, installed);
assert.equal(classified.state, process.env.CLAUDE_PROBE_EXPECTED_STATE);
assert.deepEqual(classified.repair, { spec: target.repairSpec, steps: target.steps ?? [] });
assert(describeRuntimeReadiness(classified).includes(expectedVersion));
const [readiness] = await getAgentRuntimeReadiness('claude');
if (readiness.state !== process.env.CLAUDE_PROBE_EXPECTED_STATE || readiness.installed !== expectedVersion) {
  throw new Error(
    'Claude readiness did not use SDK ' +
      expectedVersion +
      ': ' +
      JSON.stringify(readiness),
  );
}
const resolvedSdkRoot = readiness.resolvedFrom
  ? realpathSync(
      join(readiness.resolvedFrom, '@anthropic-ai', 'claude-agent-sdk'),
    )
  : undefined;
if (resolvedSdkRoot !== expectedSdkRoot) {
  throw new Error(
    'Claude readiness resolved ' +
      resolvedSdkRoot +
      ', expected ' +
      expectedSdkRoot,
  );
}
const description = describeRuntimeReadiness(readiness);
assert.equal('diagnostic' in readiness, !available);
if (available && !description.includes('@anthropic-ai/claude-agent-sdk ' + expectedVersion)) {
  throw new Error('Claude readiness names the wrong authority: ' + description);
}
if (!available) {
  const required = JSON.parse(readFileSync(join(expectedSdkRoot, 'package.json'), 'utf8')).engines.node;
  assert.deepEqual(readiness.repair.guidance, {
    kind: 'none', reason: 'node-version', running: process.versions.node, required,
  });
  const { directError } = JSON.parse(execFileSync(process.execPath, [
    process.env.CLAUDE_DIRECT_PROBE, process.env.CLAUDE_PROBE_CLIGENT, 'claude', 'refuse',
  ], { encoding: 'utf8' }));
  assert.equal(readiness.diagnostic, directError);
  assert.equal(directError, description);
  assert(directError.includes(process.versions.node) && directError.includes(required), directError);
  assert.doesNotMatch(directError, /npm (?:i|install)\\b/);
}
process.stdout.write('claude SDK authority verified: ' + expectedVersion + '\\n');
`,
    'utf8',
  );
  return probePath;
}

// codex-205: the Codex CLI entry must resolve from install layouts that do
// not hoist @openai/codex out of the SDK's own tree (npm global prefixes,
// nested-strategy consumers), and a real permission-managed adapter
// invocation must get past executable resolution. The probe is written into
// the consumer directory it verifies because ESM bare specifiers resolve
// from the importing file's location, not the working directory.
function writeCodexResolutionProbe(directory) {
  const probePath = join(directory, CODEX_PROBE_FILENAME);
  writeFileSync(
    probePath,
    `import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const adapterSpecifier = process.env.CODEX_PROBE_ADAPTER;
const rootSpecifier = process.env.CODEX_PROBE_ROOT;
const expectedBinPath = process.env.CODEX_PROBE_EXPECTED_BIN_PATH ?? '';
const expectedVersion = process.env.CODEX_PROBE_EXPECTED_VERSION ?? '';

if (!adapterSpecifier) throw new Error('CODEX_PROBE_ADAPTER is required');
if (!rootSpecifier) throw new Error('CODEX_PROBE_ROOT is required');
if (
  process.env.CODEX_PROBE_REQUIRE_NO_LOADER === '1' &&
  typeof import.meta.resolve === 'function'
) {
  throw new Error(
    \`expected a runtime without import.meta.resolve, got \${process.version}\`,
  );
}

const adapterModule = await import(adapterSpecifier);
const rootModule = await import(rootSpecifier);
const { CodexAdapter, resolveCodexBinPath } =
  adapterModule;
const {
  AGENT_RUNTIME_TARGETS,
  describeRuntimeReadiness,
  getAgentRuntimeReadiness,
  readRuntimeVersion,
  locateAgentExecutable,
} = rootModule;
for (const [label, value] of [
  ['CodexAdapter', CodexAdapter],
  ['resolveCodexBinPath', resolveCodexBinPath],
  ['locateAgentExecutable', locateAgentExecutable],
]) {
  if (typeof value !== 'function') {
    throw new Error(\`missing adapter export \${label}\`);
  }
}

const target = AGENT_RUNTIME_TARGETS.codex[0];
const installed = readRuntimeVersion(target);
if (!expectedVersion) {
  throw new Error('CODEX_PROBE_EXPECTED_VERSION is required');
}
if (installed !== expectedVersion) {
  throw new Error(
    'Codex runtime version is ' +
      installed +
      ', expected SDK-owned ' +
      expectedVersion,
  );
}
const runtimeIdentity = target.bundles ?? target.package;
if (runtimeIdentity !== '@openai/codex') {
  throw new Error(
    'Codex runtime identity is ' +
      runtimeIdentity +
      ', expected @openai/codex',
  );
}
const [readiness] = await getAgentRuntimeReadiness('codex');
if (!['satisfied', 'untested'].includes(readiness.state) || readiness.installed !== expectedVersion) {
  throw new Error(
    'Codex readiness did not use SDK-owned ' +
      expectedVersion +
      ': ' +
    JSON.stringify(readiness),
  );
}
const description = describeRuntimeReadiness(readiness);
if (!description.includes('@openai/codex ' + expectedVersion)) {
  throw new Error('Codex readiness names the wrong authority: ' + description);
}

const binPath = resolveCodexBinPath();
if (!existsSync(binPath)) {
  throw new Error(\`resolved Codex entry does not exist: \${binPath}\`);
}
if (expectedBinPath && binPath !== expectedBinPath) throw new Error('resolved Codex entry differs from the SDK-declared vendor entry: ' + binPath);

const native = locateAgentExecutable('codex');
if (native.state !== 'present' || !existsSync(native.path)) {
  throw new Error('SDK-owned native Codex executable is unavailable: ' + JSON.stringify(native));
}
const nativeVersion = execFileSync(native.path, ['--version'], {encoding: 'utf8'}).trim();
if (!nativeVersion.endsWith(' ' + expectedVersion)) throw new Error('native executable version differs from SDK-declared vendor: ' + nativeVersion);

const controller = new AbortController();
const abortTimer = setTimeout(() => controller.abort(), 3000);
const adapter = new CodexAdapter();
const events = [];
let runFailure;
try {
  for await (const event of adapter.run('cligent codex resolution probe', {
    cwd: process.cwd(),
    permissions: { mode: 'auto' },
    abortSignal: controller.signal,
  })) {
    events.push(event);
  }
} catch (error) {
  runFailure = error;
} finally {
  clearTimeout(abortTimer);
}

const failureText = runFailure ? \`\${runFailure?.stack ?? runFailure}\` : '';
if (
  /Cannot find module '@openai\\/codex/.test(failureText) ||
  failureText.includes("could not resolve '@openai/codex/bin/codex.js'")
) {
  throw new Error(
    \`adapter run failed at Codex executable resolution: \${failureText}\`,
  );
}
if (runFailure?.readiness) {
  throw new Error(\`adapter run refused the installed runtime: \${failureText}\`);
}
if (!runFailure && !events.some((event) => event?.type === 'done')) {
  throw new Error(
    \`adapter run yielded no terminal done event: \${events
      .map((event) => event?.type)
      .join(',')}\`,
  );
}
process.stdout.write(\`codex resolution verified: \${binPath}\\n\`);
`,
    'utf8',
  );
  return probePath;
}

// Smoke-test the installed launcher and its first-run roster without starting
// a real tmux session. The stub records whether session construction began.
function writeTmuxPlayHarness() {
  mkdirSync(tmuxPlayHarnessBin, { recursive: true });
  mkdirSync(tmuxPlayConfigHome, { recursive: true });
  mkdirSync(tmuxPlayHome, { recursive: true });
  mkdirSync(tmuxPlayWorkDirectory, { recursive: true });
  mkdirSync(tmuxPlayTmp, { recursive: true });

  // Limit PATH to node and the stubs so CI's installed OpenCode CLI cannot
  // change the generated roster.
  symlinkSync(realpathSync(process.execPath), join(tmuxPlayHarnessBin, 'node'));

  const fakeTmux = join(tmuxPlayHarnessBin, 'tmux');
  writeFileSync(
    fakeTmux,
    [
      '#!/usr/bin/env node',
      "const fs = require('node:fs');",
      'const args = process.argv.slice(2);',
      "if (args[0] === '-V') {",
      "  console.log('tmux 3.4');",
      '  process.exit(0);',
      '}',
      "fs.appendFileSync(process.env.FAKE_TMUX_LOG, JSON.stringify(args) + '\\n');",
      'process.exit(0);',
      '',
    ].join('\n'),
  );
  chmodSync(fakeTmux, 0o755);

  const fakeGlow = join(tmuxPlayHarnessBin, 'glow');
  writeFileSync(
    fakeGlow,
    [
      '#!/usr/bin/env node',
      "console.log('glow stub');",
      'process.exit(0);',
      '',
    ].join('\n'),
  );
  chmodSync(fakeGlow, 0o755);
}

function runInstalledTmuxPlay(args) {
  const result = spawnSync(join(sdkGlobalPrefix, 'bin', 'tmux-play'), args, {
    cwd: tmuxPlayWorkDirectory,
    encoding: 'utf8',
    timeout: 120_000,
    env: {
      PATH: tmuxPlayHarnessBin,
      HOME: tmuxPlayHome,
      XDG_CONFIG_HOME: tmuxPlayConfigHome,
      FAKE_TMUX_LOG: tmuxPlayLog,
      TMPDIR: tmuxPlayTmp,
    },
  });
  if (result.error) {
    fail(`installed tmux-play could not start: ${result.error.message}`);
  }
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
  };
}

function assertOutputContains(result, expected, label) {
  if (!result.output.includes(expected)) {
    fail(
      `${label}: expected output to contain ${JSON.stringify(expected)}, received:\n${result.output.trim()}`,
    );
  }
}

function tmuxPlaySessionCreated() {
  return (
    existsSync(tmuxPlayLog) &&
    readFileSync(tmuxPlayLog, 'utf8').includes('new-session')
  );
}

function assertPeerFreeFirstRun() {
  const firstRun = runInstalledTmuxPlay([]);
  assertEqual(firstRun.status, 1, 'tmux-play first run without SDKs');
  assertOutputContains(
    firstRun,
    'tmux-play found no usable agent runtime',
    'first-run diagnostic',
  );
  if (existsSync(tmuxPlayHomeConfig) || tmuxPlaySessionCreated()) {
    fail('tmux-play created a config or session without a ready adapter');
  }
}

function assertReadyFirstRun() {
  const readyLaunch = runInstalledTmuxPlay([]);
  assertEqual(readyLaunch.status, 0, 'tmux-play first run with SDKs');
  assertOutputContains(
    readyLaunch,
    `Created tmux-play config at ${tmuxPlayHomeConfig} for installed adapters:`,
    'tmux-play first-run notice',
  );
  const generatedConfig = readFileSync(tmuxPlayHomeConfig, 'utf8');
  const adapters = new Set(
    Array.from(generatedConfig.matchAll(/adapter: (\S+)/g), ([, name]) => name),
  );
  assertDeepEqual(
    adapters,
    new Set(['claude', 'codex']),
    'first-run roster with ready Claude and Codex',
  );
  if (!tmuxPlaySessionCreated()) {
    fail('tmux-play created no session with every configured adapter ready');
  }
}

function globalNodeModulesRoot(prefix) {
  const candidates = [
    join(prefix, 'lib', 'node_modules'),
    join(prefix, 'node_modules'),
  ];
  const found = candidates.find((candidate) =>
    existsSync(join(candidate, '@sublang', 'cligent')),
  );
  if (!found) {
    fail(`global install created no @sublang/cligent under ${prefix}`);
  }
  return found;
}

function installedPackageRoot(owner, name) {
  const req = createRequire(join(owner, 'package.json'));
  const found = req.resolve
    .paths(name)
    .map((base) => join(base, name, 'package.json'))
    .find((path) => existsSync(path));
  if (!found) fail(`installed ${owner} cannot resolve ${name}`);
  return realpathSync(dirname(found));
}

function assertSdkOwnedCodexLayout(sdkRoot, label) {
  const runtimeRoot = installedPackageRoot(sdkRoot, '@openai/codex');
  assertEqual(
    runtimeRoot,
    join(sdkRoot, 'node_modules', '@openai', 'codex'),
    `${label} nested Codex vendor root`,
  );
  if (!existsSync(join(runtimeRoot, 'bin', 'codex.js')))
    fail(`${label}: no SDK-owned Codex entry`);
  const sdk = readJson(join(sdkRoot, 'package.json'));
  const selectedVersion = readJson(join(runtimeRoot, 'package.json')).version;
  assertEqual(
    selectedVersion,
    sdk.dependencies?.['@openai/codex'],
    `${label} selected Codex version`,
  );
  return { runtimeRoot, selectedVersion };
}

function writeAmbientPackageDecoy(
  nodeModulesRoot,
  packageName,
  { withCodexEntry = false } = {},
) {
  const packageRoot = join(nodeModulesRoot, ...packageName.split('/'));
  mkdirSync(dirname(packageRoot), { recursive: true });
  mkdirSync(packageRoot);
  writeFileSync(
    join(packageRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: packageName,
        version: RUNTIME_DECOY_VERSION,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  if (withCodexEntry) {
    const binDirectory = join(packageRoot, 'bin');
    mkdirSync(binDirectory, { recursive: true });
    writeFileSync(
      join(binDirectory, 'codex.js'),
      "throw new Error('ambient Codex decoy must never execute');\n",
      'utf8',
    );
  }
}

function runCodexResolutionProbe(label, options) {
  const probePath = writeCodexResolutionProbe(options.cwd);
  const probeEnv = {
    CODEX_PROBE_ADAPTER: options.adapterSpecifier,
    CODEX_PROBE_ROOT: options.rootSpecifier,
    CODEX_PROBE_EXPECTED_BIN_PATH: options.expectedBinPath ?? '',
    CODEX_PROBE_EXPECTED_VERSION: options.expectedVersion ?? '',
    CODEX_PROBE_REQUIRE_NO_LOADER: options.requireNoLoader ? '1' : '',
    CODEX_HOME: codexProbeHomeDirectory,
    OPENAI_API_KEY: undefined,
    CODEX_API_KEY: undefined,
  };
  const { stdout } = options.nodeRuntimeFloor
    ? run(
        npm,
        [
          'exec',
          '--yes',
          `--package=node@${NODE_RUNTIME_VERSION}`,
          '--',
          'node',
          probePath,
        ],
        { cwd: options.cwd, env: probeEnv },
      )
    : run(process.execPath, [probePath], {
        cwd: options.cwd,
        env: probeEnv,
      });
  if (!stdout.includes('codex resolution verified:')) {
    fail(
      `${label} Codex resolution probe did not report success:\n${stdout.trim()}`,
    );
  }
}

function runClaudeRuntimeAuthorityProbe(options) {
  const probePath = writeClaudeRuntimeAuthorityProbe(options.cwd);
  const probeEnv = {
    CLAUDE_DIRECT_PROBE: join(repoRoot, 'scripts/packed-sdk-probe.mjs'),
    CLAUDE_PROBE_CLIGENT: options.cligentRoot,
    CLAUDE_PROBE_ROOT: options.rootSpecifier,
    CLAUDE_PROBE_ADAPTER: options.adapterSpecifier,
    CLAUDE_PROBE_EXPECTED_VERSION: options.expectedVersion,
    CLAUDE_PROBE_SDK_ROOT: options.sdkRoot,
    CLAUDE_PROBE_EXPECTED_NODE: options.nodeVersion ?? '',
    CLAUDE_PROBE_EXPECTED_STATE:
      options.expectedState ??
      (options.expectedVersion === AGENT_RUNTIME_TARGETS.claude[0].tested
        ? 'satisfied'
        : 'untested'),
  };
  const { stdout } = options.nodeVersion
    ? run(
        npm,
        [
          'exec',
          '--yes',
          `--package=node@${options.nodeVersion}`,
          '--',
          'node',
          probePath,
        ],
        { cwd: options.cwd, env: probeEnv },
      )
    : run(process.execPath, [probePath], {
        cwd: options.cwd,
        env: probeEnv,
      });
  if (!stdout.includes('claude SDK authority verified:')) {
    fail(`Claude authority probe did not report success:\n${stdout.trim()}`);
  }
}

function runOpenCodeRuntimeAuthorityProbe(rootSpecifier, sdkRoot, cwd) {
  const { stdout } = run(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { AGENT_RUNTIME_TARGETS, getAgentRuntimeReadiness, readRuntimeVersion } from ${JSON.stringify(rootSpecifier)};
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
const [expected] = AGENT_RUNTIME_TARGETS.opencode;
const readiness = await getAgentRuntimeReadiness('opencode', { mode: 'external' });
const [sdk] = readiness;
if (
  readiness.length !== 1 || sdk.target !== expected ||
  sdk.target.package !== '@opencode-ai/sdk' || 'bundles' in sdk.target ||
  sdk.state !== 'satisfied' || sdk.installed !== expected.tested ||
  readRuntimeVersion(expected) !== expected.tested || !sdk.resolvedFrom ||
  realpathSync(join(sdk.resolvedFrom, expected.package)) !== ${JSON.stringify(sdkRoot)}
) throw new Error('Wrong OpenCode SDK authority: ' + JSON.stringify(readiness));
console.log('OpenCode SDK authority verified: ' + sdk.installed);`,
    ],
    { cwd },
  );
  if (!stdout.includes('OpenCode SDK authority verified:')) {
    fail(`OpenCode authority probe did not report success:\n${stdout.trim()}`);
  }
}

function verifySdkAuthorityLayout(
  nodeModulesRoot,
  cwd,
  { nested = false } = {},
) {
  const label = nested ? 'nested-strategy consumer' : 'global install';
  const cligentRoot = realpathSync(join(nodeModulesRoot, PACKAGE_NAME));
  const sdkRoots = {};
  for (const [name, version] of Object.entries(EXPECTED_SDK_VERSIONS)) {
    const sdkRoot = installedPackageRoot(cligentRoot, name);
    assertEqual(
      sdkRoot,
      join(nodeModulesRoot, name),
      `${label} explicit sibling ${name}`,
    );
    assertEqual(
      readJson(join(sdkRoot, 'package.json')).version,
      version,
      `${label} ${name} version`,
    );
    sdkRoots[name] = sdkRoot;
  }

  const codex = assertSdkOwnedCodexLayout(sdkRoots['@openai/codex-sdk'], label);
  writeAmbientPackageDecoy(nodeModulesRoot, '@anthropic-ai/claude-code');
  writeAmbientPackageDecoy(nodeModulesRoot, '@openai/codex', {
    withCodexEntry: true,
  });

  const rootSpecifier = nested
    ? PACKAGE_NAME
    : pathToFileURL(join(cligentRoot, 'dist', 'index.js')).href;
  const adapterSpecifier = (adapter) =>
    nested
      ? `${PACKAGE_NAME}/adapters/${adapter}`
      : pathToFileURL(join(cligentRoot, 'dist', 'adapters', adapter + '.js'))
          .href;
  const claude = {
    cligentRoot,
    rootSpecifier,
    adapterSpecifier: adapterSpecifier('claude-code'),
    expectedVersion: EXPECTED_SDK_VERSIONS['@anthropic-ai/claude-agent-sdk'],
    sdkRoot: sdkRoots['@anthropic-ai/claude-agent-sdk'],
    cwd,
  };
  const codexProbe = {
    rootSpecifier,
    adapterSpecifier: adapterSpecifier('codex'),
    expectedBinPath: join(codex.runtimeRoot, 'bin', 'codex.js'),
    expectedVersion: codex.selectedVersion,
    cwd,
  };
  runClaudeRuntimeAuthorityProbe(claude);
  runCodexResolutionProbe(label, codexProbe);
  runOpenCodeRuntimeAuthorityProbe(
    rootSpecifier,
    sdkRoots['@opencode-ai/sdk'],
    cwd,
  );

  if (nested) {
    assertEqual(
      readJson(join(claude.sdkRoot, 'package.json')).engines?.node,
      `>=${CLAUDE_NODE_RUNTIME_VERSION}`,
      'tested Claude SDK Node floor',
    );
    runClaudeRuntimeAuthorityProbe({
      ...claude,
      nodeVersion: NODE_RUNTIME_VERSION,
      expectedState: 'missing',
    });
    runClaudeRuntimeAuthorityProbe({
      ...claude,
      nodeVersion: CLAUDE_NODE_RUNTIME_VERSION,
    });
    // At the Node runtime floor the search-path anchor must find the SDK's
    // launcher without the import.meta.resolve API.
    runCodexResolutionProbe('nested-strategy consumer on the Node floor', {
      ...codexProbe,
      nodeRuntimeFloor: true,
      requireNoLoader: true,
    });
  }
}

try {
  mkdirSync(packDirectory, { recursive: true });

  const repositoryManifest = readJson(join(repoRoot, 'package.json'));
  assertManifestPlacement(repositoryManifest, 'repository');

  assertAuditClean('production', [
    'audit',
    '--omit=dev',
    '--include=prod',
    '--include=optional',
    '--include=peer',
    '--json',
    '--audit-level=low',
  ]);
  assertAuditClean('full graph', [
    'audit',
    '--include=prod',
    '--include=dev',
    '--include=optional',
    '--include=peer',
    '--json',
    '--audit-level=low',
  ]);

  const conformance = run(process.execPath, [
    join(repoRoot, 'scripts', 'verify-agent-targets.mjs'),
  ]);
  if (!conformance.stdout.includes('Agent conformance targets verified.')) {
    fail('agent conformance verifier did not report success');
  }

  const packed = parsePackResult(
    run(npm, ['pack', '--json', '--pack-destination', packDirectory]).stdout,
  );
  const { tarballPath, packedManifest } = assertTarballManifest(
    packed,
    repositoryManifest,
  );
  if (evidenceDirectory)
    writeFileSync(
      join(evidenceDirectory, packed.filename),
      readFileSync(tarballPath),
    );

  createConsumer(productionConsumer, 'cligent-production-consumer');
  run(
    npm,
    [
      'install',
      ...PRODUCTION_INSTALL_OPTIONS,
      '--global=false',
      '--location=project',
      '--install-strategy=hoisted',
      '--package-lock=true',
      tarballPath,
    ],
    { cwd: productionConsumer },
  );
  const productionNodeModules = join(productionConsumer, 'node_modules');
  const productionOwner = realpathSync(
    join(productionNodeModules, PACKAGE_NAME),
  );
  assertDeepEqual(
    readJson(join(productionOwner, 'package.json')),
    packedManifest,
    'installed manifest matches packed manifest',
  );
  const descriptorPath = join(
    productionOwner,
    packedManifest.exports['./runtime-targets'].import,
  );
  const packedDescriptor = await import(pathToFileURL(descriptorPath).href);
  assertDeepEqual(
    packedDescriptor.AGENT_RUNTIME_TARGETS,
    AGENT_RUNTIME_TARGETS,
    'packed runtime descriptor matches the conformance targets',
  );
  for (const name of ['semver', 'smol-toml', 'yaml']) {
    assertRuntimeDependencyShape(
      name,
      readJson(join(productionNodeModules, name, 'package.json')),
    );
  }
  assertAuditClean(
    'installed production graph',
    [
      'audit',
      '--omit=dev',
      '--include=prod',
      '--include=optional',
      '--include=peer',
      '--json',
      '--audit-level=low',
    ],
    { cwd: productionConsumer },
  );
  writeRuntimeConsumer(writePeerAbsenceProbe(productionOwner));
  run(
    npm,
    [
      'exec',
      '--yes',
      `--package=node@${NODE_RUNTIME_VERSION}`,
      '--',
      'node',
      join(productionConsumer, 'runtime-consumer.mjs'),
    ],
    { cwd: productionConsumer },
  );
  rmSync(productionConsumer, { recursive: true, force: true });

  createConsumer(typeConsumer, 'cligent-type-consumer');
  writeTypeConsumer();
  run(
    npm,
    [
      'install',
      ...PRODUCTION_INSTALL_OPTIONS,
      '--global=false',
      '--location=project',
      '--install-strategy=hoisted',
      '--package-lock=false',
      '--save-exact',
      tarballPath,
      `typescript@${TYPESCRIPT_VERSION}`,
      `@types/node@${NODE_TYPES_VERSION}`,
    ],
    { cwd: typeConsumer },
  );
  const typeNodeModules = join(typeConsumer, 'node_modules');
  run(
    process.execPath,
    [writePeerAbsenceProbe(join(typeNodeModules, PACKAGE_NAME))],
    { cwd: typeConsumer },
  );
  const installedNodeTypes = readJson(
    join(typeNodeModules, '@types', 'node', 'package.json'),
  );
  assertEqual(
    installedNodeTypes.version,
    NODE_TYPES_VERSION,
    'Node declaration consumer version',
  );

  const compiler = join(typeNodeModules, 'typescript', 'bin', 'tsc');
  assertEqual(
    run(process.execPath, [compiler, '--version'], {
      cwd: typeConsumer,
    }).stdout.trim(),
    `Version ${TYPESCRIPT_VERSION}`,
    'TypeScript compiler report',
  );
  run(
    process.execPath,
    [compiler, '--project', join(typeConsumer, 'tsconfig.json')],
    { cwd: typeConsumer },
  );
  rmSync(typeConsumer, { recursive: true, force: true });

  mkdirSync(codexProbeHomeDirectory, { recursive: true });
  mkdirSync(codexProbeWorkDirectory, { recursive: true });

  // Global installs keep separate dependency trees for each named package,
  // with Cligent and its optional SDK peers as siblings.
  mkdirSync(sdkGlobalPrefix, { recursive: true });
  const globalInstall = [
    'install',
    ...PRODUCTION_INSTALL_OPTIONS,
    '--global',
    '--prefix',
    sdkGlobalPrefix,
  ];
  run(npm, [...globalInstall, tarballPath]);
  const globalRoot = globalNodeModulesRoot(sdkGlobalPrefix);
  run(
    process.execPath,
    [writePeerAbsenceProbe(join(globalRoot, PACKAGE_NAME))],
    {
      cwd: codexProbeWorkDirectory,
    },
  );
  writeTmuxPlayHarness();
  assertPeerFreeFirstRun();
  run(npm, [...globalInstall, ...SDK_SPECIFIERS]);
  verifySdkAuthorityLayout(globalRoot, codexProbeWorkDirectory);
  assertReadyFirstRun();
  rmSync(sdkGlobalPrefix, { recursive: true, force: true });

  // Under the nested strategy the exact peers are ordinary direct project
  // dependencies, while the Codex vendor runtime stays underneath its SDK.
  createConsumer(sdkNestedConsumer, 'cligent-sdk-nested-consumer');
  run(
    npm,
    [
      'install',
      ...PRODUCTION_INSTALL_OPTIONS,
      '--global=false',
      '--location=project',
      '--install-strategy=nested',
      '--package-lock=false',
      '--save-exact',
      tarballPath,
      ...SDK_SPECIFIERS,
    ],
    { cwd: sdkNestedConsumer },
  );
  verifySdkAuthorityLayout(
    join(sdkNestedConsumer, 'node_modules'),
    sdkNestedConsumer,
    {
      nested: true,
    },
  );
  rmSync(sdkNestedConsumer, { recursive: true, force: true });

  verifyPackedPeerRepairs({ verificationRoot, tarballPath, run });
  verifyPackedSdkVersions({ verificationRoot, tarballPath, run });
} finally {
  rmSync(verificationRoot, { recursive: true, force: true });
}

process.stdout.write(
  'Distributable tarball, SDK-free production and type consumers, audits, ' +
    'conformance targets, direct SDK repairs and exchanges, compatibility matrix, and global tmux-play smoke verified.\n',
);
