// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { OpenCodeAdapter } from '../adapters/opencode.js';
import {
  AGENT_RUNTIME_TARGETS,
  describeRuntimeReadiness,
  getAgentRuntimeReadiness,
  type AgentEvent,
} from '../index.js';

const [sdkTarget, cliTarget] = AGENT_RUNTIME_TARGETS.opencode;
const shellShim = `#!/bin/sh
printf '%s\\n' "$*" >> "$CLIGENT_TEST_OPENCODE_LOG"
case "$1" in
  --version)
    printf '%s\\n' "$CLIGENT_TEST_OPENCODE_VERSION"
    if [ "$CLIGENT_TEST_OPENCODE_FAIL_VERSION" = 1 ]; then
      printf '%s\\n' 'fixture CLI version probe failed' >&2
      exit 17
    fi
    exit 0
    ;;
  serve) exit 51 ;;
  *) exit 2 ;;
esac
`;
const ready = { kind: 'none', reason: 'ready' };
const install = {
  kind: 'command',
  commands: [`npm install -g ${cliTarget!.repairSpec}`],
};
const aboveTested = `${Number(cliTarget!.tested.split('.')[0]) + 1}.0.0`;
const serveInvocation = 'serve --hostname 127.0.0.1 --port 0';

async function collect(
  stream: AsyncIterable<AgentEvent>,
): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe.skipIf(process.platform === 'win32')(
  'OpenCode installed CLI readiness (engine-118 / opencode-202)',
  () => {
    let root: string;
    let cliPath: string;
    let logPath: string;

    beforeAll(() => {
      root = mkdtempSync(join(tmpdir(), 'cligent-opencode-readiness-'));
      cliPath = join(root, 'opencode');
      logPath = join(root, 'calls.log');
    });

    beforeEach(() => {
      vi.stubEnv('PATH', root);
      vi.stubEnv('CLIGENT_TEST_OPENCODE_LOG', logPath);
      writeFileSync(logPath, '', { mode: 0o600 });
      rmSync(cliPath, { force: true });
    });

    afterEach(() => vi.unstubAllEnvs());
    afterAll(() => {
      if (root) rmSync(root, { recursive: true, force: true });
    });

    function writeCli(output: string, fail = false): void {
      vi.stubEnv('CLIGENT_TEST_OPENCODE_VERSION', output);
      vi.stubEnv('CLIGENT_TEST_OPENCODE_FAIL_VERSION', fail ? '1' : '0');
      writeFileSync(cliPath, shellShim, { mode: 0o700 });
    }

    function calls(): string[] {
      return readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean);
    }

    it.each([
      {
        name: 'absent',
        state: 'missing',
        output: undefined,
        installed: undefined,
        available: false,
        guidance: install,
      },
      {
        name: 'below floor',
        state: 'unsupported',
        output: '0.0.1',
        installed: '0.0.1',
        available: false,
        guidance: install,
      },
      {
        name: 'nonzero version probe',
        state: 'missing',
        output: cliTarget!.tested,
        installed: undefined,
        available: false,
        fail: true,
        guidance: {
          kind: 'manual',
          location: cliTarget!.command,
          instruction: expect.stringContaining('exited with code 17'),
        },
      },
      {
        name: 'unreadable version',
        state: 'unknown',
        output: 'version unavailable',
        installed: undefined,
        available: true,
        guidance: ready,
      },
      {
        name: 'supported version',
        state: 'satisfied',
        output: cliTarget!.supportedFrom,
        installed: cliTarget!.supportedFrom,
        available: true,
        guidance: ready,
      },
      {
        name: 'above the tested version',
        state: 'untested',
        output: aboveTested,
        installed: aboveTested,
        available: true,
        guidance: ready,
      },
    ])(
      'agrees across public readiness, availability and direct run for $name',
      async ({ output, state, installed, available, fail, guidance }) => {
        const probes = output === undefined ? [] : ['--version'];
        if (output !== undefined) writeCli(output, fail);

        const verdicts = await getAgentRuntimeReadiness('opencode');
        expect(verdicts).toHaveLength(2);
        const [sdk, cli] = verdicts;
        expect(sdk).toEqual({
          target: sdkTarget,
          state: 'satisfied',
          installed: sdkTarget!.tested,
          resolvedFrom: expect.stringContaining('node_modules'),
          repair: { spec: sdkTarget!.repairSpec, steps: [], guidance: ready },
        });
        expect(cli).toEqual({
          target: cliTarget,
          state,
          ...(installed === undefined ? {} : { installed }),
          ...(available ? {} : { diagnostic: expect.any(String) }),
          repair: { spec: cliTarget!.repairSpec, steps: [], guidance },
        });
        expect(calls()).toEqual(probes);

        const adapter = new OpenCodeAdapter({ readyTimeoutMs: 1_000 });
        await expect(adapter.isAvailable()).resolves.toBe(available);
        expect(calls()).toEqual([...probes, ...probes]);

        const events = await collect(adapter.run('Readiness fixture'));
        expect(events.map((event) => event.type)).toEqual([
          'init',
          'error',
          'done',
        ]);
        expect(events[1]?.payload).toEqual({
          code: available ? 'OPENCODE_SERVER_EXIT' : 'OPENCODE_STREAM_ERROR',
          message: available
            ? expect.stringContaining('code=51')
            : describeRuntimeReadiness(cli!),
          recoverable: false,
        });
        expect(events[2]?.payload).toMatchObject({ status: 'error' });
        expect(calls()).toEqual([
          ...probes,
          ...probes,
          ...probes,
          ...(available ? [serveInvocation] : []),
        ]);
      },
    );

    it('reaches the external server without probing the local CLI', async () => {
      writeCli(cliTarget!.tested, true);
      const requests: string[] = [];
      const server = createServer((request, response) => {
        requests.push(`${request.method} ${request.url}`);
        response.writeHead(500, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            name: 'UnknownError',
            data: { message: 'fixture stops before prompting' },
          }),
        );
      });
      server.listen(0, '127.0.0.1');
      try {
        await once(server, 'listening');
        const address = server.address();
        if (!address || typeof address === 'string') {
          throw new Error('Expected the external fixture to listen on TCP');
        }

        const verdicts = await getAgentRuntimeReadiness('opencode', {
          mode: 'external',
        });
        expect(verdicts).toHaveLength(1);
        expect(verdicts[0]).toMatchObject({
          target: sdkTarget,
          state: 'satisfied',
        });
        const adapter = new OpenCodeAdapter({
          mode: 'external',
          serverUrl: `http://127.0.0.1:${address.port}`,
        });
        await expect(adapter.isAvailable()).resolves.toBe(true);
        const events = await collect(
          adapter.run('Readiness fixture', {
            abortSignal: AbortSignal.timeout(4_000),
          }),
        );
        expect(requests).toContain('POST /session');
        expect(events.at(-1)?.payload).toMatchObject({ status: 'error' });
        expect(calls()).toEqual([]);
      } finally {
        const closed = new Promise<void>((resolve) =>
          server.close(() => resolve()),
        );
        server.closeAllConnections();
        await closed;
      }
    });
  },
);
