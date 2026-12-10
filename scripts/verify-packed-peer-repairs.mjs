// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_RUNTIME_TARGETS } from '../dist/runtime-targets.js';
import {
  npm,
  productionInstallOptions,
  runPrintedRepair,
} from './packed-sdk-test-utils.mjs';

const cligent = '@sublang/cligent';
const host = 'cligent-packed-peer-host';
const agents = Object.keys(AGENT_RUNTIME_TARGETS);
const peer = (agent) => AGENT_RUNTIME_TARGETS[agent][0];
const probe = fileURLToPath(new URL('./packed-sdk-probe.mjs', import.meta.url));
const exchange = fileURLToPath(
  new URL('./packed-sdk-exchange.mjs', import.meta.url),
);
const cleanNode = { NODE_PATH: undefined, NODE_OPTIONS: undefined };

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function globalTree(prefix) {
  return join(
    prefix,
    ...(process.platform === 'win32' ? [] : ['lib']),
    'node_modules',
  );
}

function createProject(path, name, overrides) {
  mkdirSync(path, { recursive: true });
  writeFileSync(
    join(path, 'package.json'),
    JSON.stringify({ name, private: true, type: 'module', overrides }),
  );
}

function installNested(run, project, name, spec, overrides) {
  createProject(project, name, overrides);
  writeFileSync(join(project, '.npmrc'), 'install-strategy=nested\n');
  run(
    npm,
    [
      'install',
      ...productionInstallOptions,
      '--global=false',
      '--location=project',
      '--prefix',
      project,
      '--install-strategy=nested',
      '--package-lock=true',
      spec,
    ],
    { cwd: project },
  );
  return join(project, 'node_modules');
}

function hostDependencies(tarballPath, dependencies) {
  // npm expects a file path here and handles URL encoding itself.
  return { [cligent]: `file:${tarballPath}`, ...dependencies };
}

function packHost(run, directory, tarballPath, dependencies = {}) {
  const source = join(directory, 'host-source');
  mkdirSync(source, { recursive: true });
  writeFileSync(
    join(source, 'package.json'),
    JSON.stringify({
      name: host,
      version: '1.0.0',
      dependencies: hostDependencies(tarballPath, dependencies),
    }),
  );
  const { stdout } = run(
    npm,
    ['pack', '--json', '--pack-destination', directory, source],
    { cwd: directory },
  );
  const [packed] = JSON.parse(stdout);
  return join(directory, packed.filename);
}

function observe(
  run,
  installed,
  agent,
  cwd,
  { refuse = false, env = {} } = {},
) {
  return JSON.parse(
    run(
      process.execPath,
      [probe, installed, agent, ...(refuse ? ['refuse'] : [])],
      { cwd, env: { ...cleanNode, ...env } },
    ).stdout,
  );
}

function assertAbsent(run, installed, cwd, sdkAgents) {
  const filename = join(
    installed,
    'dist',
    'adapters',
    'verify-packed-peer-absence.mjs',
  );
  writeFileSync(
    filename,
    `for (const name of ${JSON.stringify(sdkAgents.map((agent) => peer(agent).package))}) {
  try {
    await import(name);
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND' && error.message.startsWith("Cannot find package '" + name + "' imported from ")) continue;
    throw error;
  }
  throw new Error(name + ' resolved beside the packed adapters');
}
`,
  );
  try {
    run(process.execPath, [filename], { cwd, env: cleanNode });
  } finally {
    rmSync(filename);
  }
}

function assertWithin(root, path) {
  const entry = relative(root, realpathSync(path));
  assert(
    entry &&
      entry !== '..' &&
      !entry.startsWith(`..${sep}`) &&
      !isAbsolute(entry),
    `selected native executable ${path} is outside ${root}`,
  );
}

function verifyPrintedRepair(run, directory, tarballPath, agent, global) {
  const location = join(
    directory,
    `${global ? 'prefix' : 'project'} ' & $scope`,
  );
  const cwd = join(directory, 'unrelated');
  const wrongPrefix = join(directory, 'wrong-prefix');
  createProject(cwd, 'cligent-unrelated-repair-cwd');
  mkdirSync(wrongPrefix);
  const cwdManifest = readFileSync(join(cwd, 'package.json'), 'utf8');

  let tree;
  if (global) {
    mkdirSync(location);
    run(
      npm,
      [
        'install',
        ...productionInstallOptions,
        '--global',
        '--prefix',
        location,
        tarballPath,
      ],
      { cwd },
    );
    tree = globalTree(location);
  } else {
    const hostTarball = packHost(run, directory, tarballPath);
    tree = installNested(
      run,
      location,
      'cligent-nested-repair-consumer',
      hostTarball,
    );
  }

  const hostRoot = global ? undefined : join(tree, host);
  const installed = realpathSync(
    join(hostRoot ? join(hostRoot, 'node_modules') : tree, cligent),
  );
  const cligentManifest = join(installed, 'package.json');
  const installedCligent = readFileSync(cligentManifest, 'utf8');
  const manifestPath = hostRoot && join(hostRoot, 'package.json');
  const installedHost = manifestPath && readFileSync(manifestPath, 'utf8');
  const projectPath = !global && join(location, 'package.json');
  const project = projectPath && readJson(projectPath);
  const target = peer(agent);
  assertAbsent(run, installed, cwd, agents);

  const env = {
    ...cleanNode,
    npm_config_global: global ? 'false' : 'true',
    npm_config_location: global ? 'project' : 'global',
    npm_config_prefix: wrongPrefix,
    npm_config_omit: 'dev\n\noptional',
    npm_config_include: undefined,
    npm_config_ignore_scripts: 'false',
    npm_config_legacy_peer_deps: 'false',
    npm_config_save_exact: 'true',
    npm_config_save_prefix: '~',
  };
  const before = observe(run, installed, agent, cwd, { refuse: true, env });
  assert.equal(before.available, false);
  assert.equal(before.verdict.state, 'missing');
  assert.equal(before.verdict.installed, undefined);
  assert.equal(before.verdict.resolvedFrom, undefined);
  assert.equal(before.executable.state, 'no-sdk');
  assert(
    before.directError.startsWith(
      `${target.package} is not installed (requires >=${target.supportedFrom}, tested at ${target.tested}).`,
    ),
    before.directError,
  );
  const guidance = before.verdict.repair.guidance;
  assert.equal(guidance.kind, 'command');
  assert.equal(guidance.location, location);
  assert.equal(guidance.destinationTree, tree);
  assert.equal(guidance.commands.length, 1);
  assert(before.directError.includes(tree), before.directError);
  assert.equal(before.verdict.repair.spec, target.repairSpec);
  runPrintedRepair(run, before, { cwd, env });

  assert.equal(readFileSync(join(cwd, 'package.json'), 'utf8'), cwdManifest);
  assert.deepEqual(readdirSync(cwd), ['package.json']);
  assert.deepEqual(readdirSync(wrongPrefix), []);
  assert.equal(readFileSync(cligentManifest, 'utf8'), installedCligent);
  if (manifestPath)
    assert.equal(readFileSync(manifestPath, 'utf8'), installedHost);
  if (projectPath) {
    assert.deepEqual(readJson(projectPath), {
      ...project,
      dependencies: {
        ...project.dependencies,
        [target.package]: `>=${target.tested}`,
      },
    });
  }
  assert.equal(
    readJson(join(tree, target.package, 'package.json')).version,
    target.tested,
  );
  const after = observe(run, installed, agent, cwd);
  assert.equal(after.available, true, after.diagnostic);
  assert.equal(after.verdict.state, 'satisfied', after.diagnostic);
  assert.equal(after.verdict.installed, target.tested);
  assert.equal(after.verdict.resolvedFrom, tree);
  assert.deepEqual(after.verdict.repair.guidance, {
    kind: 'none',
    reason: 'ready',
  });
  assert.equal(after.executable.state, 'present');
  assertWithin(tree, after.executable.path);
  assertAbsent(
    run,
    installed,
    cwd,
    agents.filter((other) => other !== agent),
  );

  const work = join(directory, 'exchange-work');
  mkdirSync(work);
  const { stdout } = run(process.execPath, [exchange, installed, agent, work], {
    cwd,
    env: cleanNode,
    timeout: 90_000,
  });
  const result = JSON.parse(stdout);
  assert.equal(result.runtime, agent);
  assert.equal(result.version, target.tested);
  assert.equal(result.resolvedFrom, tree);
  assert.equal(result.nativePath, realpathSync(after.executable.path));
}

function verifyImports(run, directory) {
  const filename = join(directory, 'verify-reachable-sdks.mjs');
  writeFileSync(
    filename,
    `for (const name of ${JSON.stringify(agents.map((agent) => peer(agent).package))}) await import(name);\n`,
  );
  try {
    run(process.execPath, [filename], { cwd: directory, env: cleanNode });
  } finally {
    rmSync(filename);
  }
}

function verifyHostDeclarationsAndDecoys(run, directory, tarballPath) {
  const dependencies = Object.fromEntries(
    agents.map((agent) => [peer(agent).package, '*']),
  );
  const hostTarball = packHost(run, directory, tarballPath, dependencies);
  const hostProject = join(directory, 'declared');
  const hostRoot = join(
    installNested(
      run,
      hostProject,
      'cligent-declared-peer-consumer',
      hostTarball,
      Object.fromEntries(agents.map((agent) => [peer(agent).package, peer(agent).tested])),
    ),
    host,
  );
  const hostTree = join(hostRoot, 'node_modules');
  const hostedCligent = realpathSync(join(hostTree, cligent));
  assert.deepEqual(
    readJson(join(hostRoot, 'package.json')).dependencies,
    hostDependencies(tarballPath, dependencies),
  );
  verifyImports(run, hostRoot);
  for (const agent of agents) {
    const { verdict } = observe(run, hostedCligent, agent, directory);
    assert.equal(verdict.resolvedFrom, hostTree);
    assert.equal(verdict.installed, peer(agent).tested);
  }

  const decoyProject = join(directory, 'isolated');
  const tree = installNested(
    run,
    decoyProject,
    'cligent-decoy-consumer',
    tarballPath,
  );
  const installed = realpathSync(join(tree, cligent));
  // The sibling has a private tree of actual installed SDKs. Use links into
  // that tree at the other two decoy locations to avoid copying native files.
  const sibling = join(tree, host);
  renameSync(hostRoot, sibling);
  rmSync(hostProject, { recursive: true, force: true });
  const privateTree = join(sibling, 'node_modules');
  const cwd = join(directory, 'unrelated');
  const prefix = join(directory, 'unrelated-prefix');
  const prefixTree = globalTree(prefix);
  const cwdTree = join(cwd, 'node_modules');
  for (const decoyTree of [cwdTree, prefixTree]) {
    for (const agent of agents) {
      const name = peer(agent).package;
      const decoy = join(decoyTree, name);
      mkdirSync(dirname(decoy), { recursive: true });
      symlinkSync(join(privateTree, name), decoy, 'junction');
    }
  }
  for (const location of [sibling, cwd, dirname(prefixTree)])
    verifyImports(run, location);
  assertAbsent(run, installed, cwd, agents);
  for (const agent of agents) {
    const observed = observe(run, installed, agent, cwd, {
      refuse: true,
      env: {
        NODE_PATH: [cwdTree, privateTree, prefixTree].join(delimiter),
        npm_config_prefix: prefix,
      },
    });
    assert.equal(observed.available, false);
    assert.equal(observed.verdict.state, 'missing');
    assert.equal(observed.verdict.resolvedFrom, undefined);
    assert(
      observed.directError.includes(`${peer(agent).package} is not installed`),
      observed.directError,
    );
  }
}

export function verifyPackedPeerRepairs({
  verificationRoot,
  tarballPath,
  run,
}) {
  for (const agent of ['claude', 'codex']) {
    for (const global of [true, false]) {
      const directory = join(
        verificationRoot,
        `${agent}-${global ? 'global' : 'nested'}-repair`,
      );
      try {
        verifyPrintedRepair(run, directory, tarballPath, agent, global);
      } finally {
        rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
      }
    }
  }
  const directory = join(verificationRoot, 'declared-and-decoy-peers');
  try {
    verifyHostDeclarationsAndDecoys(run, directory, tarballPath);
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}
