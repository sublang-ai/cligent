// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // These workers also launch real native agents, package managers and browsers.
    maxWorkers: 2,
    // Allow real subprocess startup and TypeScript project initialization on CI.
    testTimeout: 30_000,
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.acceptance.test.ts', 'src/**/*.smoke.test.ts'],
  },
});
