// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { AGENT_RUNTIME_TARGETS } from '../dist/runtime-targets.js';
import {
  npm,
  productionInstallOptions,
  runPrintedRepair,
} from './packed-sdk-test-utils.mjs';

// Exact published releases, kept separate from the descriptor's floor and
// tested target so every update has a repeatable physical SDK installation.
const releases = {
  claude: {
    below: '0.3.319',
    between: '0.3.323',
    above: '0.3.326',
    unreadable: '0.3.327',
  },
  codex: { below: '0.159.0', above: '0.159.2', unreadable: '0.159.3' },
  opencode: {
    below: '1.18.28',
    between: '1.18.31',
    above: '1.18.34',
    unreadable: '1.18.35',
  },
};
const probePath = fileURLToPath(
  new URL('./packed-sdk-probe.mjs', import.meta.url),
);
const cligentNodeFloor = '18.3.0';

function packageSnapshot(root) {
  const manifest = join(root, 'package.json');
  const { dev, ino, birthtimeMs } = statSync(manifest);
  return {
    root: realpathSync(root),
    dev,
    ino,
    birthtimeMs,
    manifest: readFileSync(manifest, 'utf8'),
  };
}

function installedAuthority(sdkRoot, target, sdkVersion) {
  const sdkManifestPath = join(sdkRoot, 'package.json');
  const sdk = JSON.parse(readFileSync(sdkManifestPath, 'utf8'));
  assert.equal(sdk.name, target.package);
  assert.equal(
    sdk.version,
    sdkVersion,
    `${target.package} physical SDK release`,
  );
  if (!target.bundles) {
    return { manifestPath: sdkManifestPath, manifest: sdk };
  }

  // npm's global installations keep transitive dependencies under their
  // owning package. Codex's authority is exactly the SDK's selected vendor.
  const manifestPath = join(
    sdkRoot,
    'node_modules',
    target.bundles,
    'package.json',
  );
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const declared =
    sdk.dependencies?.[target.bundles] ??
    sdk.optionalDependencies?.[target.bundles];
  assert.equal(manifest.name, target.bundles);
  assert.ok(
    semver.valid(declared),
    'Codex SDK selects an exact vendor release',
  );
  assert.equal(manifest.version, declared, 'Codex SDK-selected vendor release');
  return { manifestPath, manifest };
}

function verifyAgentVersions({ agent, verificationRoot, tarballPath, run }) {
  const [target] = AGENT_RUNTIME_TARGETS[agent];
  const witnesses = releases[agent];
  const fixture = join(verificationRoot, `version-matrix-${agent}`);
  const prefix = join(fixture, "prefix 'versions' & sdk");
  const cwd = join(fixture, 'unrelated');
  const tree =
    process.platform === 'win32'
      ? join(prefix, 'node_modules')
      : join(prefix, 'lib', 'node_modules');
  const cligent = join(tree, '@sublang/cligent');
  const sdkRoot = join(tree, target.package);
  const companions = Object.entries(AGENT_RUNTIME_TARGETS)
    .filter(([name]) => name !== agent)
    .map(([, [peer]]) => peer);
  const install = (...packages) =>
    run(
      npm,
      [
        'install',
        ...productionInstallOptions,
        '--global',
        '--prefix',
        prefix,
        ...packages,
      ],
      { cwd },
    );
  const probe = (
    state,
    authorityVersion,
    { nodeVersion, refuse = false } = {},
  ) => {
    const args = [probePath, cligent, agent, ...(refuse ? ['refuse'] : [])];
    const result = nodeVersion
      ? run(
          npm,
          [
            'exec',
            '--yes',
            `--package=node@${nodeVersion}`,
            '--',
            'node',
            ...args,
          ],
          { cwd },
        )
      : run(process.execPath, args, { cwd });
    const observation = JSON.parse(result.stdout);
    const { verdict } = observation;
    const label = `${agent} ${authorityVersion ?? 'unreadable'}${nodeVersion ? ` on Node ${nodeVersion}` : ''}`;
    assert.deepEqual(verdict.target, target, `${label} shipped descriptor`);
    assert.equal(verdict.state, state, `${label} readiness`);
    assert.equal(
      verdict.installed,
      authorityVersion,
      `${label} installed version`,
    );
    assert.equal(
      verdict.resolvedFrom,
      tree,
      `${label} reaches its SDK from the prefix`,
    );
    assert.equal(
      observation.available,
      !refuse,
      `${label} adapter availability`,
    );
    if (target.bundles || agent === 'claude')
      assert.equal(
        observation.executable?.state,
        'present',
        `${label} native executable`,
      );
    if (!refuse)
      assert.deepEqual(
        verdict.repair.guidance,
        { kind: 'none', reason: 'ready' },
        `${label} guidance`,
      );
    return observation;
  };
  const installRelease = (version) => {
    install(`${target.package}@${version}`);
    return installedAuthority(sdkRoot, target, version);
  };

  try {
    mkdirSync(cwd, { recursive: true });
    mkdirSync(prefix);
    install(tarballPath, ...companions.map((peer) => peer.repairSpec));
    const preservedRoots = [
      cligent,
      ...companions.map((peer) => join(tree, peer.package)),
    ];
    const preserved = preservedRoots.map(packageSnapshot);
    const checkUnchanged = () =>
      assert.deepEqual(
        preservedRoots.map(packageSnapshot),
        preserved,
        `${agent} SDK changes preserve the original Cligent and other SDKs`,
      );

    const old = installRelease(witnesses.below);
    const oldVersion = old.manifest.version;
    assert.ok(
      semver.lt(oldVersion, target.supportedFrom),
      `${agent} below-floor witness`,
    );
    const refusal = probe('unsupported', oldVersion, { refuse: true });
    const authority = target.bundles ?? target.package;
    const assertFloorRefusal = ({ directError }) => {
      assert.ok(
        directError.includes(`${authority} ${oldVersion}`),
        `${agent} refusal names the installed authority and version`,
      );
      assert.ok(
        directError.includes(`requires >=${target.supportedFrom}`),
        `${agent} refusal names the supported floor`,
      );
    };
    assertFloorRefusal(refusal);
    if (agent === 'claude') {
      // package-105: this published SDK is both too old and incompatible with
      // Node at Cligent's floor. The direct refusal must select the SDK floor.
      const nodeRange = old.manifest.engines?.node;
      assert.ok(
        semver.satisfies(process.versions.node, nodeRange),
        'below-floor Claude SDK supports the main verification Node',
      );
      assert.ok(
        !semver.satisfies(cligentNodeFloor, nodeRange),
        "below-floor Claude SDK excludes Cligent's Node floor",
      );
      const mismatch = probe('unsupported', oldVersion, {
        nodeVersion: cligentNodeFloor,
        refuse: true,
      });
      assert.equal(mismatch.node, cligentNodeFloor);
      assertFloorRefusal(mismatch);
      assert.equal(
        mismatch.directError,
        refusal.directError,
        'the simultaneous Node mismatch does not change the floor refusal',
      );
    }
    checkUnchanged();

    const guidance = refusal.verdict.repair.guidance;
    assert.equal(guidance.kind, 'command', `${agent} below-floor guidance`);
    assert.equal(
      guidance.location,
      prefix,
      `${agent} below-floor repair prefix`,
    );
    assert.equal(
      guidance.destinationTree,
      tree,
      `${agent} below-floor repair destination`,
    );
    runPrintedRepair(run, refusal, { cwd });
    const repaired = installedAuthority(sdkRoot, target, target.tested);
    assert.equal(
      repaired.manifest.version,
      target.tested,
      `${agent} repaired exact tested authority`,
    );
    probe('satisfied', target.tested);
    checkUnchanged();

    if (target.supportedFrom !== target.tested) {
      const floor = installRelease(target.supportedFrom);
      assert.equal(floor.manifest.version, target.supportedFrom);
      probe('satisfied', target.supportedFrom);
      checkUnchanged();
      if (witnesses.between) {
        const between = installRelease(witnesses.between).manifest.version;
        assert.ok(
          semver.gt(between, target.supportedFrom) &&
            semver.lt(between, target.tested),
          `${agent} between-floor-and-tested witness`,
        );
        probe('satisfied', between);
        checkUnchanged();
      }
      installRelease(target.tested);
      probe('satisfied', target.tested);
      checkUnchanged();
    }

    // package-201: make one separate npm update while the packed Cligent
    // stays installed, then observe the new SDK from a new process.
    const newer = installRelease(witnesses.above).manifest.version;
    assert.ok(semver.gt(newer, target.tested), `${agent} above-tested witness`);
    probe('untested', newer);
    checkUnchanged();

    const unreadable = installRelease(witnesses.unreadable);
    assert.ok(
      semver.gt(unreadable.manifest.version, newer),
      `${agent} unreadable fixture starts with a separate published SDK update`,
    );
    // Make only the installed authority's version unobservable. Keep valid
    // JSON, the SDK's exports/dependencies, and all real native components.
    delete unreadable.manifest.version;
    writeFileSync(
      unreadable.manifestPath,
      JSON.stringify(unreadable.manifest, null, 2) + '\n',
    );
    probe('unknown', undefined);
    checkUnchanged();
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

export function verifyPackedSdkVersions(options) {
  for (const agent of Object.keys(releases))
    verifyAgentVersions({ ...options, agent });
  console.log(
    'Packed SDK version changes and below-floor repairs verified for Claude, Codex, and OpenCode.',
  );
}
