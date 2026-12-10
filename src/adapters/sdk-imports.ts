// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { AGENT_RUNTIME_TARGETS } from '../runtime-targets.js';
import { createSdkLoader } from '../runtime-version.js';

export const importClaudeSdk = createSdkLoader(
  AGENT_RUNTIME_TARGETS.claude[0]!,
  () => import('@anthropic-ai/claude-agent-sdk'),
  import.meta.url,
);
export const importCodexSdk = createSdkLoader(
  AGENT_RUNTIME_TARGETS.codex[0]!,
  () => import('@openai/codex-sdk'),
  import.meta.url,
);
export const importOpenCodeSdk = createSdkLoader(
  AGENT_RUNTIME_TARGETS.opencode[0]!,
  () => import('@opencode-ai/sdk/v2'),
  import.meta.url,
);
