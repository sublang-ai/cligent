// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { defaultAgentModels } from '../index.js';

const claude = { model: 'claude-fable-5-2' };
const codex = { model: 'gpt-6-astra' };

it('offers the runtime-owned primary model alone, only on direct provider routes', () => {
  for (const path of ['', '/', '/v1', '/v1/']) {
    expect(
      defaultAgentModels('claude-code', {
        ANTHROPIC_BASE_URL: 'https://api.anthropic.com' + path,
      }),
    ).toStrictEqual(claude);
  }
  expect(defaultAgentModels('claude', {})).toStrictEqual(claude);
  expect(defaultAgentModels('codex', {})).toStrictEqual(codex);
  expect(defaultAgentModels('opencode', {})).toStrictEqual({});
  for (const endpoint of [
    'https://gateway.example',
    'bad-url',
    'http://api.anthropic.com',
    'https://api.anthropic.com/proxy',
    'https://api.anthropic.com:444',
    'https://user@api.anthropic.com',
    'https://api.anthropic.com/v1?',
    'https://api.anthropic.com/v1/#',
  ]) {
    expect(
      defaultAgentModels('claude', { ANTHROPIC_BASE_URL: endpoint }),
    ).toStrictEqual({});
  }
  expect(
    defaultAgentModels('codex', { OPENAI_BASE_URL: 'https://gateway.example' }),
  ).toStrictEqual(codex);
});

it('leaves provider-specific model IDs to the configured cloud service', () => {
  for (const key of [
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_VERTEX',
    'CLAUDE_CODE_USE_FOUNDRY',
    'CLAUDE_CODE_USE_MANTLE',
    'CLAUDE_CODE_USE_ANTHROPIC_AWS',
    'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  ]) {
    expect(defaultAgentModels('claude', { [key]: ' On ' })).toStrictEqual({});
    expect(defaultAgentModels('claude', { [key]: '0' })).toStrictEqual(claude);
  }
});

it("applies user settings over inherited provider variables only for a supplied user's home", () => {
  const home = mkdtempSync(join(tmpdir(), 'cligent-models-'));
  try {
    const config = join(home, '.claude');
    mkdirSync(config);
    writeFileSync(
      join(config, 'settings.json'),
      JSON.stringify({ env: { CLAUDE_CODE_USE_BEDROCK: '1' } }),
    );
    expect(defaultAgentModels('claude', {}, home)).toStrictEqual({});
    // A seat can contain inherited HOME and CLAUDE_CONFIG_DIR in its process.
    expect(
      defaultAgentModels('claude', { HOME: home, CLAUDE_CONFIG_DIR: config }),
    ).toStrictEqual(claude);
    const other = join(home, 'other');
    mkdirSync(other);
    writeFileSync(
      join(other, 'settings.json'),
      JSON.stringify({
        env: {
          ANTHROPIC_BASE_URL: 'https://api.anthropic.com/v1',
          CLAUDE_CODE_USE_VERTEX: 'false',
        },
      }),
    );
    const env = {
      CLAUDE_CONFIG_DIR: other,
      CLAUDE_CODE_USE_VERTEX: '1',
      ANTHROPIC_BASE_URL: 'https://gateway.example',
    };
    expect(defaultAgentModels('claude', env, home)).toStrictEqual(claude);
    writeFileSync(
      join(other, 'settings.json'),
      JSON.stringify({
        env: { ANTHROPIC_BASE_URL: 'https://gateway.example' },
      }),
    );
    expect(
      defaultAgentModels('claude', { CLAUDE_CONFIG_DIR: other }, home),
    ).toStrictEqual({});
    expect(defaultAgentModels('codex', env, home)).toStrictEqual(codex);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it('uses the active native Codex user provider and preserves native defaults when routing is indeterminate', () => {
  const home = mkdtempSync(join(tmpdir(), 'cligent-codex-models-'));
  const directory = join(home, '.codex');
  mkdirSync(directory);
  const file = join(directory, 'config.toml');
  try {
    expect(defaultAgentModels('codex', {}, home)).toStrictEqual(codex);
    for (const [source, expected] of [
      [
        'model_provider = "azure"\n[model_providers.azure]\nbase_url = "https://gateway.example"',
        {},
      ],
      ['model_provider = "ollama"', {}],
      [
        'model_provider = "openai"\nopenai_base_url = "https://gateway.example"',
        {},
      ],
      ['openai_base_url = "https://api.openai.com/v1"', codex],
      ['profile = "work"\n[profiles.work]\nmodel_provider = "azure"', {}],
      [
        'model_provider = "azure"\nprofile = "work"\n[profiles.work]\nmodel_provider = "openai"',
        {},
      ],
      ['[model_providers.unused]\nbase_url = "https://gateway.example"', codex],
      ['[profiles.unused]\nmodel_provider = "azure"', codex],
      ['profile = "missing"', {}],
      ['model_provider = ["openai"]', {}],
      ['broken TOML', {}],
    ] as const) {
      writeFileSync(file, source);
      expect(defaultAgentModels('codex', {}, home), source).toStrictEqual(
        expected,
      );
      expect(
        defaultAgentModels(
          'codex',
          { CODEX_HOME: directory },
          join(home, 'other-user'),
        ),
        source,
      ).toStrictEqual(expected);
      expect(
        defaultAgentModels(
          'codex',
          { CODEX_HOME: directory },
          { codexHome: directory },
        ),
        source,
      ).toStrictEqual(expected);
    }
    writeFileSync(file, 'model_provider = "openai"');
    expect(
      defaultAgentModels('codex', { CODEX_HOME: directory }),
    ).toStrictEqual({});
    expect(defaultAgentModels('codex', { HOME: home })).toStrictEqual(codex);
    expect(
      defaultAgentModels(
        'codex',
        { CODEX_HOME: directory },
        { codexHome: home },
      ),
    ).toStrictEqual({});
    const other = join(home, 'another-seat');
    mkdirSync(other);
    symlinkSync(file, join(other, 'config.toml'));
    expect(defaultAgentModels('codex', {}, { codexHome: other })).toStrictEqual(
      {},
    );
    expect(
      defaultAgentModels(
        'claude',
        { CLAUDE_CONFIG_DIR: directory },
        { codexHome: directory },
      ),
    ).toStrictEqual(claude);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
