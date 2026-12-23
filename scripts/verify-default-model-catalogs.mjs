// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Inspect the actual installed official runtimes, without credentials or a model call.
import assert from 'node:assert/strict';
import { defaultAgentModels } from '../dist/index.js';
import { readFile } from 'node:fs/promises';
import { probeClaudeExecutable } from '../dist/adapters/claude-executable.js';
import { probeCodexExecutable } from '../dist/adapters/codex-executable.js';

const claude = probeClaudeExecutable();
const codex = probeCodexExecutable();
assert.equal(claude.state, 'present', `Claude executable: ${claude.state}`);
assert.equal(codex.state, 'present', `Codex executable: ${codex.state}`);
for (const [binary, defaults] of [
  [claude.path, defaultAgentModels('claude', {})],
  [codex.path, defaultAgentModels('codex', {})],
]) {
  assert.deepEqual(Object.keys(defaults), ['model']);
  const bytes = await readFile(binary);
  assert(
    bytes.includes(Buffer.from(defaults.model)),
    `${binary}: missing catalog model ${defaults.model}`,
  );
}
console.log('Installed native catalogs contain every default primary model.');
