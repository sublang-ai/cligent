// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const [packageRoot, runtime, workDirectory] = process.argv.slice(2);
assert(
  packageRoot &&
    isAbsolute(packageRoot) &&
    (runtime === 'claude' || runtime === 'codex') &&
    workDirectory &&
    isAbsolute(workDirectory),
  'Expected the installed Cligent package root, claude or codex, and an isolated work directory',
);
const isClaude = runtime === 'claude';
const nonce = randomUUID();
const prompt = `Reply to this packed SDK fixture request.\nRequest ${nonce}`;
const reply = `Packed ${runtime} exchange ${nonce} completed.`;
const fixtureKey = 'packed-local-fixture-not-a-real-key';
const manifest = JSON.parse(
  await readFile(join(packageRoot, 'package.json'), 'utf8'),
);
assert.equal(manifest.name, '@sublang/cligent');
const loadExport = (subpath) =>
  import(
    pathToFileURL(join(packageRoot, manifest.exports[subpath].import)).href
  );

// The existing native loopback checks in verify-electron-host.mjs use these
// Messages and Responses SSE sequences to turn provider text into SDK events.
function streamReply(response, model) {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  let sequence = 0;
  const send = (type, data) => {
    const event = isClaude
      ? { type, ...data }
      : { type, sequence_number: sequence++, ...data };
    response.write(`event: ${type}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  if (isClaude) {
    send('message_start', {
      message: {
        id: 'msg_fixture',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 5, output_tokens: 0 },
      },
    });
    send('content_block_start', {
      index: 0,
      content_block: { type: 'text', text: '' },
    });
    send('content_block_delta', {
      index: 0,
      delta: { type: 'text_delta', text: reply },
    });
    send('content_block_stop', { index: 0 });
    send('message_delta', {
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 1 },
    });
    send('message_stop', {});
  } else {
    const item = {
      id: 'msg_fixture',
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: reply, annotations: [] }],
    };
    const turn = { id: 'resp_fixture', object: 'response' };
    send('response.created', {
      response: { ...turn, status: 'in_progress', output: [] },
    });
    send('response.output_item.added', { output_index: 0, item });
    send('response.output_text.delta', {
      item_id: item.id,
      output_index: 0,
      content_index: 0,
      delta: reply,
    });
    send('response.output_item.done', { output_index: 0, item });
    send('response.completed', {
      response: {
        ...turn,
        status: 'completed',
        output: [item],
        usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
      },
    });
  }
  response.end();
}

const home = join(workDirectory, 'home');
const configHome = join(workDirectory, 'runtime-config');
const workspace = join(workDirectory, 'workspace');
const temporary = join(workDirectory, 'tmp');
for (const directory of [home, configHome, workspace, temporary])
  await mkdir(directory);

const requests = [];
const errors = [];
const server = createServer(async (request, response) => {
  try {
    assert(
      !request.url?.startsWith('http'),
      `Unexpected proxy request ${request.url}`,
    );
    assert.equal(request.method, 'POST');
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    assert.equal(pathname, isClaude ? '/v1/messages' : '/v1/responses');
    assert(
      request.headers.authorization === undefined,
      'Provider authorization must be absent',
    );
    assert(
      request.headers['x-api-key'] === (isClaude ? fixtureKey : undefined),
      'Only the fixture API key may reach loopback',
    );
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const messages = isClaude ? body.messages : body.input;
    assert(Array.isArray(messages), 'Expected model input messages');
    const userText = messages
      .filter(({ role }) => role === 'user')
      .flatMap(({ content }) =>
        typeof content === 'string'
          ? [content]
          : (content?.map(({ text }) => text) ?? []),
      );
    assert(
      userText.some((text) => text?.includes(prompt)),
      'The model request must carry the caller prompt',
    );
    assert.equal(requests.length, 0, 'Expected exactly one model request');
    requests.push({ pathname, model: body.model, stream: body.stream });
    streamReply(response, body.model);
  } catch (error) {
    errors.push(error.message);
    if (!response.headersSent) response.writeHead(400);
    response.end();
  }
});
// A loopback proxy denies any unexpected requests to external hosts.
server.on('connect', (request, socket) => {
  errors.push(`Unexpected proxy CONNECT ${request.url}`);
  socket.destroy();
});

const controller = new AbortController();
let timer;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}`;

  // Keep only operating-system plumbing from the harness. Each native SDK
  // inherits the isolated configuration through its normal process startup.
  const system = Object.fromEntries(
    ['SystemRoot', 'WINDIR', 'PATHEXT', 'ComSpec']
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
  const systemPaths =
    process.platform === 'win32'
      ? [join(system.SystemRoot ?? 'C:\\Windows', 'System32')]
      : ['/usr/bin', '/bin'];
  process.env = {
    ...system,
    PATH: [dirname(process.execPath), ...systemPaths].join(delimiter),
    HOME: home,
    USERPROFILE: home,
    APPDATA: configHome,
    LOCALAPPDATA: configHome,
    XDG_CONFIG_HOME: configHome,
    XDG_CACHE_HOME: temporary,
    XDG_DATA_HOME: configHome,
    TMPDIR: temporary,
    TEMP: temporary,
    TMP: temporary,
    GIT_CONFIG_NOSYSTEM: '1',
    HTTP_PROXY: endpoint,
    HTTPS_PROXY: endpoint,
    ALL_PROXY: endpoint,
    NO_PROXY: '127.0.0.1',
    ...(isClaude
      ? {
          CLAUDE_CONFIG_DIR: configHome,
          ANTHROPIC_BASE_URL: endpoint,
          ANTHROPIC_API_KEY: fixtureKey,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
          DISABLE_TELEMETRY: '1',
          DISABLE_ERROR_REPORTING: '1',
          ENABLE_TOOL_SEARCH: 'false',
        }
      : { CODEX_HOME: configHome }),
  };

  const {
    Cligent,
    defaultAgentModels,
    getAgentRuntimeReadiness,
    locateAgentExecutable,
  } = await loadExport('.');
  const { model } = defaultAgentModels(runtime, {});
  assert(model);
  if (!isClaude) {
    await writeFile(
      join(configHome, 'config.toml'),
      [
        'model_provider = "fixture"',
        'check_for_update_on_startup = false',
        '[model_providers.fixture]',
        'name = "Local fixture provider"',
        `base_url = "${endpoint}/v1"`,
        'wire_api = "responses"',
        'requires_openai_auth = false',
        // A fresh native home otherwise starts remote plugin sync.
        '[features]',
        'plugins = false',
        'remote_plugin = false',
        '',
      ].join('\n'),
    );
  }

  const [readiness] = await getAgentRuntimeReadiness(runtime);
  assert.equal(readiness.state, 'satisfied', JSON.stringify(readiness));
  assert.equal(readiness.installed, readiness.target.tested);
  const executable = locateAgentExecutable(runtime);
  assert.equal(executable.state, 'present', JSON.stringify(executable));
  const nativePath = await realpath(executable.path);
  const fromSdkTree = relative(
    await realpath(readiness.resolvedFrom),
    nativePath,
  );
  assert(
    fromSdkTree &&
      !isAbsolute(fromSdkTree) &&
      !fromSdkTree.split(sep).includes('..'),
    `Expected ${nativePath} in the resolved installation ${readiness.resolvedFrom}`,
  );

  const adapter = isClaude
    ? new (await loadExport('./adapters/claude-code')).ClaudeCodeAdapter()
    : new (await loadExport('./adapters/codex')).CodexAdapter();
  const client = new Cligent(adapter, { cwd: workspace });
  const events = [];
  timer = setTimeout(() => controller.abort(), 45_000);
  for await (const event of client.run(prompt, {
    model,
    ...(isClaude ? { allowedTools: [], maxTurns: 1 } : {}),
    abortSignal: controller.signal,
  }))
    events.push(event);

  const diagnostics = JSON.stringify({ errors, requests, events });
  assert.deepEqual(errors, [], diagnostics);
  assert.deepEqual(
    requests,
    [
      {
        pathname: isClaude ? '/v1/messages' : '/v1/responses',
        model,
        stream: true,
      },
    ],
    diagnostics,
  );
  assert(!events.some(({ type }) => type === 'error'), diagnostics);
  assert(
    events.some(
      ({ type, payload }) => type === 'text' && payload.content === reply,
    ),
    diagnostics,
  );
  assert.equal(
    events.filter(({ type }) => type === 'done').length,
    1,
    diagnostics,
  );
  const done = events.at(-1);
  assert.equal(done?.type, 'done', diagnostics);
  assert.equal(done.payload.status, 'success', diagnostics);
  assert.equal(done.payload.result, reply, diagnostics);
  console.log(
    JSON.stringify({
      runtime,
      node: process.versions.node,
      version: readiness.installed,
      resolvedFrom: readiness.resolvedFrom,
      nativePath,
      requests: requests.length,
      result: done.payload.result,
    }),
  );
} finally {
  clearTimeout(timer);
  controller.abort();
  if (server.listening) {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  }
}
