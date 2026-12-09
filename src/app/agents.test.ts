// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, it, expect } from 'vitest';
import { parseAgentArg, resolveAgents, KNOWN_AGENTS } from './agents.js';

describe('parseAgentArg', () => {
  it('parses name only', () => {
    expect(parseAgentArg('claude')).toEqual({ name: 'claude' });
  });

  it('parses name=model', () => {
    expect(parseAgentArg('claude=claude-opus-5-5')).toEqual({
      name: 'claude',
      model: 'claude-opus-5-5',
    });
  });

  it('handles model with equals sign', () => {
    expect(parseAgentArg('opencode=model=v2')).toEqual({
      name: 'opencode',
      model: 'model=v2',
    });
  });
});

describe('KNOWN_AGENTS', () => {
  it('lists the supported agents in canonical order', () => {
    expect(KNOWN_AGENTS).toEqual(['claude', 'codex', 'opencode']);
  });

  it('resolves each canonical name to its runtime adapter', async () => {
    const agents = await resolveAgents(
      KNOWN_AGENTS.map((name) => ({ name })),
      '/tmp/project',
    );

    expect(agents.map(({ name, cligent }) => [name, cligent.agentType])).toEqual([
      ['claude', 'claude-code'],
      ['codex', 'codex'],
      ['opencode', 'opencode'],
    ]);
  });
});
