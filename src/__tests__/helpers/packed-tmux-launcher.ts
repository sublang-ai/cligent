// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { codexExecutableCandidate } from '../../adapters/codex-executable.js';
import { isGlowAvailable } from '../../app/shared/glow.js';
import { isTmuxPlayVersionSupported } from '../../app/shared/tmux.js';

const COMMAND_TIMEOUT_MS = 5_000;
const EXPECT_SCRIPT = `
set timeout 30
spawn -noecho /bin/sh -c {exec "$@" 2>"$CLIGENT_ACCEPTANCE_STDERR"} sh {*}$argv
expect {
  eof {
    set result [wait]
    if {[lindex $result 2] != 0 || [llength $result] != 4} {
      puts stderr "launcher wait failed: $result"
      exit 125
    }
    exit [lindex $result 3]
  }
  timeout {
    catch {exec /bin/kill -TERM [exp_pid]}
    puts stderr "timed out waiting for launcher to exit"
    exit 124
  }
}
`;

interface PackedLaunchResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly createdSessions: readonly string[];
  readonly providerRequests: readonly string[];
  readonly configPath: string;
}

export interface PackedLauncherEnvironment {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly configHome: string;
  readonly homeConfigPath: string;
  launch(bin: string, configYaml?: string): Promise<PackedLaunchResult>;
}

export function packedLauncherMissingDependencies(): string[] {
  const missing: string[] = [];
  if (!codexExecutableCandidate())
    missing.push(
      `Codex native support for ${process.platform}-${process.arch}`,
    );
  if (!isGlowAvailable()) missing.push('glow');
  if (!isTmuxPlayVersionSupported()) missing.push('tmux >= 3.3');
  if (spawnSync('expect', ['-v'], { stdio: 'ignore' }).status !== 0) {
    missing.push('expect');
  }
  if (missing.length > 0) return missing;

  const socketDir = mkdtempSync('/tmp/cligent-tmux-');
  const env = { PATH: process.env.PATH, TMUX_TMPDIR: socketDir };
  try {
    const start = tmux(
      env,
      '-f',
      '/dev/null',
      'start-server',
      ';',
      'set-option',
      '-g',
      'exit-empty',
      'off',
    );
    if (start.status !== 0) missing.push('private tmux server');
    return missing;
  } finally {
    tmux(env, 'kill-server');
    rmSync(socketDir, { recursive: true, force: true });
  }
}

export async function withPackedLauncherEnvironment<T>(
  parentDir: string,
  run: (environment: PackedLauncherEnvironment) => Promise<T>,
): Promise<T> {
  const root = mkdtempSync(join(parentDir, 'launcher-'));
  // tmux also appends its per-user directory and socket filename here.
  const socketDir = mkdtempSync('/tmp/cligent-tmux-');
  const providerRequests: string[] = [];
  const provider = createServer((request, response) => {
    providerRequests.push(`${request.method} ${request.url}`);
    response.writeHead(503, { Connection: 'close' }).end();
  });
  provider.on('connect', (request, socket) => {
    providerRequests.push(`CONNECT ${request.url}`);
    socket.destroy();
  });
  let env: NodeJS.ProcessEnv | undefined;
  try {
    const endpoint = await new Promise<string>((resolve, reject) => {
      provider.once('error', reject);
      provider.listen(0, '127.0.0.1', () => {
        const address = provider.address();
        if (address && typeof address !== 'string') {
          resolve(`http://127.0.0.1:${address.port}`);
        } else {
          reject(new Error('Could not determine the provider fixture address'));
        }
      });
    });

    const binDir = join(root, 'bin');
    const cwd = join(root, 'cwd');
    const home = join(root, 'home');
    const configHome = join(home, '.config');
    const homeConfigPath = join(configHome, 'tmux-play', 'config.yaml');
    const explicitConfigPath = join(cwd, 'explicit.yaml');
    const claudeHome = join(home, '.claude');
    const codexHome = join(home, '.codex');
    const temporary = join(root, 'tmp');
    for (const directory of [
      binDir,
      cwd,
      configHome,
      claudeHome,
      codexHome,
      temporary,
    ]) {
      mkdirSync(directory, { recursive: true });
    }
    // Expose precisely the commands needed at the launcher boundary. In
    // particular, no Agent CLI or user-installed npm global bin is on PATH.
    for (const [name, path] of [
      ['node', process.execPath],
      ['glow', commandPath('glow')],
      ['tmux', commandPath('tmux')],
      ['tail', commandPath('tail')],
    ]) {
      symlinkSync(path, join(binDir, name));
    }
    const expectPath = commandPath('expect');
    const expectScriptPath = join(root, 'launch.expect');
    const stderrPath = join(root, 'launcher.stderr');
    const sessionsPath = join(root, 'created-sessions');
    writeFileSync(expectScriptPath, EXPECT_SCRIPT);
    writeFileSync(
      join(codexHome, 'config.toml'),
      [
        'model_provider = "fixture"',
        'check_for_update_on_startup = false',
        '[model_providers.fixture]',
        'name = "Loopback fixture"',
        `base_url = "${endpoint}/v1"`,
        'wire_api = "responses"',
        'requires_openai_auth = false',
        '',
      ].join('\n'),
    );
    const launcherEnv: NodeJS.ProcessEnv = {
      PATH: binDir,
      HOME: home,
      SHELL: '/bin/sh',
      TERM: 'xterm-256color',
      LANG: 'en_US.UTF-8',
      TMPDIR: temporary,
      XDG_CONFIG_HOME: configHome,
      TMUX_TMPDIR: socketDir,
      CLIGENT_ACCEPTANCE_SESSIONS: sessionsPath,
      CLAUDE_CONFIG_DIR: claudeHome,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      ANTHROPIC_BASE_URL: endpoint,
      CODEX_HOME: codexHome,
      OPENAI_BASE_URL: `${endpoint}/v1`,
      HTTP_PROXY: endpoint,
      HTTPS_PROXY: endpoint,
      ALL_PROXY: endpoint,
      NO_PROXY: '127.0.0.1',
    };
    env = launcherEnv;
    const start = tmux(
      env,
      '-f',
      '/dev/null',
      'start-server',
      ';',
      'set-option',
      '-g',
      'exit-empty',
      'off',
      ';',
      'set-option',
      '-g',
      'default-shell',
      '/bin/sh',
      ';',
      'set-hook',
      '-g',
      'after-new-session',
      `run-shell '/bin/echo "#{session_name}" >> "$CLIGENT_ACCEPTANCE_SESSIONS"'`,
    );
    if (start.status !== 0) {
      throw new Error(
        `Private tmux server setup failed: ${start.error?.message ?? start.stderr}`,
      );
    }

    const result = await run({
      cwd,
      env,
      configHome,
      homeConfigPath,
      async launch(bin, configYaml) {
        writeFileSync(sessionsPath, '');
        writeFileSync(stderrPath, '');
        const args = [resolve(bin)];
        const configPath =
          configYaml === undefined ? homeConfigPath : explicitConfigPath;
        if (configYaml !== undefined) {
          writeFileSync(configPath, configYaml);
          args.push('--config', configPath);
        }
        const child = spawn(expectPath, ['-f', expectScriptPath, ...args], {
          cwd,
          env: { ...launcherEnv, CLIGENT_ACCEPTANCE_STDERR: stderrPath },
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 35_000,
        });
        let stdout = '';
        let driverErrors = '';
        let status: number | null | undefined;
        let spawnError: Error | undefined;
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          stdout += chunk;
        });
        child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
          driverErrors += chunk;
        });
        child.on('error', (error) => {
          spawnError = error;
        });
        child.on('close', (code) => {
          status = code;
        });

        // Wait for the real attached client and the live Boss prompt. Ctrl-D
        // closes readline without submitting a line or invoking an adapter.
        let sentEof = false;
        while (status === undefined) {
          if (!sentEof) {
            const sessions = readCreatedSessions(sessionsPath);
            sentEof = sessions.some((session) =>
              closeReadySession(launcherEnv, session),
            );
          }
          await delay(40);
        }
        const stderr = readFileSync(stderrPath, 'utf8');
        if (spawnError || status === null || status >= 124) {
          throw new Error(
            `Launcher driver failed (${spawnError?.message ?? status}): ${driverErrors}\n${stdout}\n${stderr}`,
          );
        }
        if (status === 0 && !sentEof) {
          throw new Error(
            `Launcher exited before the driver could close the live Boss prompt:\n${stdout}\n${stderr}`,
          );
        }
        return {
          status,
          stdout,
          stderr,
          createdSessions: readCreatedSessions(sessionsPath),
          providerRequests: [...providerRequests],
          configPath,
        };
      },
    });
    if (providerRequests.length > 0) {
      throw new Error(
        `Packed launcher environment contacted the provider: ${providerRequests.join(', ')}`,
      );
    }
    return result;
  } finally {
    if (env) tmux(env, 'kill-server');
    if (provider.listening) {
      provider.closeAllConnections();
      await new Promise<void>((resolve) => provider.close(() => resolve()));
    }
    rmSync(socketDir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
}

function commandPath(command: string): string {
  const result = spawnSync(
    '/bin/sh',
    ['-c', 'command -v "$1"', 'sh', command],
    {
      encoding: 'utf8',
      timeout: COMMAND_TIMEOUT_MS,
    },
  );
  if (result.status !== 0) throw new Error(`Cannot locate ${command}`);
  return resolve(result.stdout.trim());
}

function tmux(env: NodeJS.ProcessEnv, ...args: string[]) {
  return spawnSync('tmux', args, {
    encoding: 'utf8',
    env,
    timeout: COMMAND_TIMEOUT_MS,
  });
}

function readCreatedSessions(path: string): string[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean);
}

function closeReadySession(env: NodeJS.ProcessEnv, session: string): boolean {
  const clients = tmux(
    env,
    'list-clients',
    '-t',
    session,
    '-F',
    '#{client_session}',
  );
  if (clients.status !== 0 || !clients.stdout.split('\n').includes(session)) {
    return false;
  }
  const boss = tmux(env, 'capture-pane', '-p', '-t', `${session}:0.0`);
  if (boss.status !== 0 || !boss.stdout.includes('boss>')) return false;
  return tmux(env, 'send-keys', '-t', `${session}:0.0`, 'C-d').status === 0;
}
