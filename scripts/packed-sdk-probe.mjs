// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [installed, agent, action] = process.argv.slice(2);
const root = realpathSync(installed);
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const load = (key) =>
  import(pathToFileURL(join(root, manifest.exports[key].import)).href);
const {
  getAgentRuntimeReadiness,
  describeRuntimeReadiness,
  locateAgentExecutable,
} = await load('.');
const [verdict] = await getAgentRuntimeReadiness(agent, { mode: 'external' });
const diagnostic = describeRuntimeReadiness(verdict);
const home = mkdtempSync(join(tmpdir(), 'packed-sdk-probe-'));
let requests = 0;
const provider = createServer((_req, res) => {
  requests++;
  res.writeHead(503).end();
});

try {
  // Route a mistakenly admitted direct call to a counted loopback endpoint.
  let serverUrl;
  if (action === 'refuse') {
    await new Promise((resolve, reject) =>
      provider.once('error', reject).listen(0, '127.0.0.1', resolve),
    );
    serverUrl = 'http://127.0.0.1:' + provider.address().port;
    Object.assign(process.env, {
      CLAUDE_CONFIG_DIR: home,
      CODEX_HOME: home,
      ANTHROPIC_BASE_URL: serverUrl,
      ANTHROPIC_API_KEY: 'fixture',
      OPENAI_BASE_URL: serverUrl + '/v1',
    });
    writeFileSync(
      join(home, 'config.toml'),
      [
        'model_provider = "local"',
        '[model_providers.local]',
        'name = "Local fixture"',
        'base_url = "' + serverUrl + '/v1"',
        'wire_api = "responses"',
        'requires_openai_auth = false',
      ].join('\n'),
    );
  }
  const factories = {
    claude: async () =>
      new (await load('./adapters/claude-code')).ClaudeCodeAdapter(),
    codex: async () => new (await load('./adapters/codex')).CodexAdapter(),
    opencode: async () =>
      new (await load('./adapters/opencode')).OpenCodeAdapter({
        mode: 'external',
        serverUrl,
      }),
  };
  const adapter = await factories[agent]();
  const available = await adapter.isAvailable();
  const executable =
    agent === 'opencode' ? undefined : locateAgentExecutable(agent);
  let directError;
  if (action === 'refuse') {
    assert.equal(available, false, diagnostic);
    try {
      for await (const event of adapter.run('refusal fixture', {
        cwd: process.cwd(),
        abortSignal: AbortSignal.timeout(15000),
      })) {
        if (event.type === 'error') directError = event.payload.message;
      }
    } catch (error) {
      directError = error.message;
    }
    assert.equal(directError, diagnostic);
    assert.equal(requests, 0, 'refusal contacted the provider');
  }
  process.stdout.write(
    JSON.stringify({
      verdict,
      available,
      diagnostic,
      directError,
      executable,
      node: process.versions.node,
    }),
  );
} finally {
  if (provider.listening)
    await new Promise((resolve) => provider.close(resolve));
  rmSync(home, { recursive: true, force: true });
}
