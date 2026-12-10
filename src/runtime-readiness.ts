// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  AGENT_RUNTIME_TARGETS,
  type AgentRuntimeName,
} from './runtime-targets.js';
import { probeCliRuntime, type AgentRuntimeReadiness } from './runtime-version.js';

/** Probe each runtime required by the selected built-in adapter, in descriptor
 * order. OpenCode's external server needs only the client SDK. */
export async function getAgentRuntimeReadiness(
  agent: AgentRuntimeName,
  options: { mode?: 'managed' | 'external' } = {},
): Promise<readonly AgentRuntimeReadiness[]> {
  switch (agent) {
    case 'claude': {
      const { checkClaudeRuntime } = await import('./adapters/claude-code.js');
      return [(await checkClaudeRuntime()).readiness];
    }
    case 'codex': {
      const { checkCodexRuntime } = await import('./adapters/codex.js');
      return [(await checkCodexRuntime()).readiness];
    }
    case 'opencode': {
      const { checkOpenCodeRuntime } = await import('./adapters/opencode.js');
      const sdk = await checkOpenCodeRuntime();
      if (options.mode === 'external') return [sdk.readiness];
      const cli = await probeCliRuntime(AGENT_RUNTIME_TARGETS.opencode[1]!);
      return [sdk.readiness, cli.readiness];
    }
    default:
      throw new Error(`Unknown agent runtime: ${agent}`);
  }
}
