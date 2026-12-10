// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  AGENT_RUNTIME_TARGETS,
  describeRuntimeReadiness,
  discoverAgentModels,
  getAgentRuntimeReadiness,
  locateAgentExecutable,
  readRuntimeVersion,
} from '@sublang/cligent';
import {
  ClaudeCodeAdapter,
  loadClaudeAgentSdk,
} from '@sublang/cligent/adapters/claude-code';
import { CodexAdapter, loadCodexSdk } from '@sublang/cligent/adapters/codex';
import {
  OpenCodeAdapter,
  loadOpenCodeSdk,
} from '@sublang/cligent/adapters/opencode';

const [agent, serializedStages] = process.argv.slice(2);
const target = AGENT_RUNTIME_TARGETS[agent][0];
const load = {
  claude: loadClaudeAgentSdk,
  codex: loadCodexSdk,
  opencode: loadOpenCodeSdk,
}[agent];
const createAdapter = {
  claude: () => new ClaudeCodeAdapter(),
  codex: () => new CodexAdapter(),
  opencode: () => new OpenCodeAdapter({ mode: 'external' }),
}[agent];
const use = {
  async claude(sdk) {
    const result = await sdk.query({ prompt: 'fixture' }).next();
    return { sdk: result.value.marker };
  },
  async codex(sdk) {
    const client = new sdk.Codex();
    return { sdk: client.marker, authority: await client.launcherMarker() };
  },
  opencode(sdk) {
    sdk.createClient();
    return { sdk: globalThis.fixtureOpenCodeClient };
  },
}[agent];

async function runAdapter() {
  globalThis.fixtureDirectRun = true;
  const run = createAdapter().run('fixture', { cwd: process.cwd() });
  try {
    // A direct call is admitted when it reaches the fixture SDK. Drain the
    // normalized setup error too, for adapters that yield it before done.
    for await (const event of run) {
      if (event.type === 'error') return event.payload.message;
    }
  } catch (cause) {
    return String(cause);
  } finally {
    globalThis.fixtureDirectRun = false;
  }
}

globalThis.fixtureSdkImports = [];
globalThis.fixtureSdkCalls = [];
const observations = [];
for (const stage of JSON.parse(serializedStages)) {
  for (const relative of stage.remove ?? []) {
    rmSync(join(process.cwd(), relative), { recursive: true });
  }
  for (const [relative, content] of Object.entries(stage.write ?? {})) {
    const path = join(process.cwd(), relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }

  const versionBeforeLoad = readRuntimeVersion(target);
  const executable = stage.probeExecutable
    ? locateAgentExecutable(agent)
    : undefined;
  const callsBeforeRun = globalThis.fixtureSdkCalls.length;
  const runError = stage.checkRun ? await runAdapter() : undefined;
  const callsDuringRun = globalThis.fixtureSdkCalls.slice(callsBeforeRun);
  let loaded;
  let error;
  let loadCause;
  try {
    loaded = await load();
  } catch (cause) {
    error = String(cause);
    loadCause = cause?.cause?.message;
  }
  const [verdict] = await getAgentRuntimeReadiness(agent, { mode: 'external' });
  const { state, installed, resolvedFrom } = verdict;
  const available = await createAdapter().isAvailable();
  const discovery = stage.checkDiscovery
    ? await discoverAgentModels(agent)
    : undefined;
  observations.push({
    verdict,
    diagnostic: describeRuntimeReadiness(verdict),
    available,
    discovery,
    versionBeforeLoad,
    executable,
    versionAfterLoad: readRuntimeVersion(target),
    state,
    installed,
    resolvedFrom,
    error,
    loadCause,
    runError,
    callsDuringRun,
    used: loaded && (await use(loaded)),
    imports: [...globalThis.fixtureSdkImports],
  });
}

process.stdout.write(JSON.stringify(observations));
