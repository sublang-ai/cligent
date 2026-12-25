// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, it, expectTypeOf } from 'vitest';
import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import { CodexAdapter } from '../adapters/codex.js';
import { OpenCodeAdapter } from '../adapters/opencode.js';
import {
  AdapterRegistry,
  Cligent,
  EFFORT_SUPPORT,
  FAST_MODE_SUPPORT,
  NATIVE_SKILL_SUPPORT,
  SKILL_SUPPORT,
  SUBAGENT_MODEL_SUPPORT,
  assertFastModeSupported,
  assertSubagentModelSupported,
  assertSupportedEffort,
  defaultAgentModels,
  getNativeSkillSupport,
  getSkillSupport,
  isFastModeSupported,
  isEffortSupported,
  isSubagentModelSupported,
  runAgent,
  runParallel,
} from '../index.js';
import type {
  AgentEvent,
  AgentEventType,
  AgentAdapter,
  AgentOptions,
  BaseEvent,
  ClaudeEffort,
  ClaudeSubagentEffort,
  CligentOptions,
  CodexEffort,
  CodexSubagentEffort,
  DiscoveredModel,
  DonePayload,
  DoneUsage,
  Effort,
  ErrorPayload,
  FastModeDisabledReason,
  FastModeObservation,
  FastModeResponseSpeed,
  FastModeState,
  FastModeTerminalObservation,
  InitPayload,
  InputTokenUsage,
  ModelDiscovery,
  NativeSkillSupport,
  OpenCodeEffort,
  OutputTokenUsage,
  OutsideFailure,
  PermissionCapability,
  PermissionPolicy,
  PortableEffort,
  RunOptions,
  SkillCarrier,
  SkillSupport,
  TextPayload,
  TokenUsage,
  TokenUsageReport,
  UsageCost,
  WritablePathsEnforcement,
  WritablePathsPermissionMapping,
} from '../index.js';

type SupportEffortMap = {
  [
    A in keyof typeof EFFORT_SUPPORT
  ]: (typeof EFFORT_SUPPORT)[A]['values'][number];
};

type AdapterParameters<T> =
  T extends AgentAdapter<infer E, infer FM, infer SM> ? [E, FM, SM] : never;
type AdapterEffort<T> = AdapterParameters<T>[0];
type AdapterFastMode<T> = AdapterParameters<T>[1];
type AdapterSubagentModel<T> = AdapterParameters<T>[2];
type AdapterSubagentEffort<T> =
  T extends AgentAdapter<string, boolean, string, infer SE> ? SE : never;

describe('core types', () => {
  it('narrows discriminated union on type field', () => {
    const event = {} as AgentEvent;
    if (event.type === 'text') {
      expectTypeOf(event.payload).toEqualTypeOf<TextPayload>();
    }
  });

  it('exposes a reported retry instant only on a rate limit', () => {
    expectTypeOf<OutsideFailure>().toEqualTypeOf<
      | { kind: 'rate_limit'; retryAtMs?: number }
      | { kind: 'unavailable' }
      | { kind: 'authentication' }
    >();
    expectTypeOf<ErrorPayload['outsideFailure']>().toEqualTypeOf<
      OutsideFailure | undefined
    >();
    expectTypeOf<DonePayload['outsideFailure']>().toEqualTypeOf<
      OutsideFailure | undefined
    >();
  });

  it('accepts namespaced extension events', () => {
    const event: AgentEvent = {
      type: 'codex:file_change',
      agent: 'codex',
      timestamp: Date.now(),
      sessionId: 'test',
      payload: { path: '/foo' },
    };
    expectTypeOf(event).toMatchTypeOf<AgentEvent>();
  });

  it('AgentAdapter.run() returns AsyncGenerator<AgentEvent>', () => {
    expectTypeOf<AgentAdapter['run']>().returns.toMatchTypeOf<
      AsyncGenerator<AgentEvent, void, void>
    >();
  });

  it('PermissionPolicy fields are optional', () => {
    const empty: PermissionPolicy = {};
    expectTypeOf(empty).toMatchTypeOf<PermissionPolicy>();
  });

  it('PermissionPolicy.mode narrows to the auto / bypass union per engine-21', () => {
    const auto: PermissionPolicy = { mode: 'auto' };
    const bypass: PermissionPolicy = { mode: 'bypass' };
    expectTypeOf(auto.mode).toEqualTypeOf<'auto' | 'bypass' | undefined>();
    expectTypeOf(bypass.mode).toEqualTypeOf<'auto' | 'bypass' | undefined>();
    // mode coexists with per-capability levels; unset = today's behavior.
    const combined: PermissionPolicy = {
      mode: 'auto',
      fileWrite: 'allow',
      shellExecute: 'ask',
      writablePaths: ['.git'],
    };
    expectTypeOf(combined).toMatchTypeOf<PermissionPolicy>();
    expectTypeOf(combined.writablePaths).toEqualTypeOf<string[] | undefined>();
    // @ts-expect-error - writablePaths must be an array of strings
    const badWritablePaths: PermissionPolicy = { writablePaths: '.git' };
    void badWritablePaths;
    // Invalid mode values are rejected at compile time (verified by
    // `npm run typecheck` against config/tsconfig.test.json).
    // @ts-expect-error - 'wat' is not in the mode union
    const bad: PermissionPolicy = { mode: 'wat' };
    void bad;
  });

  it('PermissionCapability names the permission-level fields only', () => {
    expectTypeOf<PermissionCapability>().toEqualTypeOf<
      'fileWrite' | 'shellExecute' | 'networkAccess'
    >();
  });

  it('WritablePathsPermissionMapping carries canonical paths and enforcement class', () => {
    const profile: WritablePathsPermissionMapping = {
      paths: ['.git'],
      enforcement: 'profile',
    };
    const sandbox: WritablePathsPermissionMapping = {
      paths: ['generated/cache'],
      enforcement: 'sandbox',
    };
    const ambient: WritablePathsPermissionMapping = {
      paths: ['dist'],
      enforcement: 'ambient',
    };
    expectTypeOf(profile.enforcement).toEqualTypeOf<WritablePathsEnforcement>();
    expectTypeOf(sandbox).toMatchTypeOf<WritablePathsPermissionMapping>();
    expectTypeOf(ambient).toMatchTypeOf<WritablePathsPermissionMapping>();
    const bad: WritablePathsPermissionMapping = {
      paths: ['.git'],
      // @ts-expect-error - enforcement is a closed field-local class
      enforcement: 'filesystem',
    };
    void bad;
  });

  it('BaseEvent.type accepts AgentEventType and arbitrary strings', () => {
    expectTypeOf<AgentEventType>().toMatchTypeOf<BaseEvent['type']>();
    expectTypeOf<string>().toMatchTypeOf<BaseEvent['type']>();
  });

  it('uses omission instead of flat token placeholders on done usage', () => {
    const measuredZero: DoneUsage = {
      toolUses: 0,
      tokens: {
        coverage: 'complete',
        totals: { input: { total: 0 }, output: { total: 0 } },
      },
    };
    const unavailable: DoneUsage = {
      toolUses: 3,
    };
    expectTypeOf(measuredZero.tokens).toEqualTypeOf<
      TokenUsageReport | undefined
    >();
    expectTypeOf(unavailable).toEqualTypeOf<DonePayload['usage']>();

    const legacyInput: DoneUsage = {
      // @ts-expect-error - released flat token placeholders were removed.
      inputTokens: 0,
      toolUses: 0,
    };
    const legacyOutput: DoneUsage = {
      // @ts-expect-error - released flat token placeholders were removed.
      outputTokens: 0,
      toolUses: 0,
    };
    const legacyAvailability: DoneUsage = {
      // @ts-expect-error - the availability discriminator was removed.
      tokenAvailability: 'unavailable',
      toolUses: 0,
    };
    const legacyCost: DoneUsage = {
      // @ts-expect-error - unprovenanced flat cost was removed.
      totalCostUsd: 0,
      toolUses: 0,
    };
    const legacyBreakdown: DoneUsage = {
      // @ts-expect-error - the disjoint top-level breakdown was removed.
      breakdown: { input: 0, output: 0 },
      toolUses: 0,
    };
    const legacyRecords: DoneUsage = {
      // @ts-expect-error - records now live inside an authentic token report.
      records: [],
      toolUses: 0,
    };
    void legacyInput;
    void legacyOutput;
    void legacyAvailability;
    void legacyCost;
    void legacyBreakdown;
    void legacyRecords;

    const invalid: DoneUsage = {
      toolUses: 0,
      tokens: {
        // @ts-expect-error - coverage is a closed claim.
        coverage: 'estimated',
        totals: { input: { total: 1 }, output: { total: 1 } },
      },
    };
    void invalid;
  });

  it('types inclusive token totals, exact subsets, and cost provenance', () => {
    const input: InputTokenUsage = {
      total: 6,
      uncached: 1,
      cacheRead: 2,
      cacheWrite: 3,
    };
    const output: OutputTokenUsage = { total: 9, visible: 4, reasoning: 5 };
    const totals: TokenUsage = { input, output };
    const cost: UsageCost = {
      amount: 0,
      currency: 'USD',
      source: 'agent-estimate',
    };
    expectTypeOf(input.cacheRead).toEqualTypeOf<number | undefined>();
    expectTypeOf(output.reasoning).toEqualTypeOf<number | undefined>();

    const usage: DoneUsage = {
      toolUses: 0,
      tokens: { coverage: 'partial', totals },
      cost,
    };
    expectTypeOf(usage.tokens).toEqualTypeOf<TokenUsageReport | undefined>();
    expectTypeOf(usage.cost).toEqualTypeOf<UsageCost | undefined>();

    const withoutTokens: DoneUsage = { toolUses: 0 };
    void withoutTokens;

    const unknownComponent: InputTokenUsage = {
      total: 1,
      // @ts-expect-error - the token detail vocabulary is closed.
      cachedTokens: 1,
    };
    void unknownComponent;
  });

  it('exports exact adapter-scoped effort metadata types', () => {
    expectTypeOf<SupportEffortMap>().toEqualTypeOf<{
      readonly 'claude-code': ClaudeEffort;
      readonly codex: CodexEffort;
      readonly opencode: OpenCodeEffort;
    }>();

    const candidate: unknown = 'ultra';
    if (isEffortSupported('codex', candidate)) {
      expectTypeOf(candidate).toEqualTypeOf<CodexEffort>();
    }

    let asserted: unknown = 'ultracode';
    assertSupportedEffort('claude-code', asserted);
    expectTypeOf(asserted).toEqualTypeOf<ClaudeEffort>();
  });

  it('renames the public option and correlates direct adapter calls', () => {
    expectTypeOf<PortableEffort>().toEqualTypeOf<
      'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
    >();
    expectTypeOf<Effort>().toEqualTypeOf<
      PortableEffort | 'ultracode' | 'ultra'
    >();
    expectTypeOf<ClaudeEffort>().toEqualTypeOf<PortableEffort | 'ultracode'>();
    expectTypeOf<CodexEffort>().toEqualTypeOf<PortableEffort | 'ultra'>();
    expectTypeOf<OpenCodeEffort>().toEqualTypeOf<PortableEffort>();
    const options: AgentOptions = { effort: 'ultra' };
    expectTypeOf(options.effort).toEqualTypeOf<Effort | undefined>();
    // @ts-expect-error - the public option was renamed to effort
    const legacy: AgentOptions = { reasoningEffort: 'high' };
    void legacy;

    const claudeAdapter = {} as AgentAdapter<ClaudeEffort>;
    const codexAdapter = {} as AgentAdapter<CodexEffort>;
    const opencodeAdapter = {} as AgentAdapter<OpenCodeEffort>;
    void claudeAdapter.run('prompt', { effort: 'ultracode' });
    void codexAdapter.run('prompt', { effort: 'ultra' });
    void opencodeAdapter.run('prompt', { effort: 'high' });
    // @ts-expect-error - ultra belongs only to Codex
    void claudeAdapter.run('prompt', { effort: 'ultra' });
    // @ts-expect-error - ultracode belongs only to Claude Code
    void codexAdapter.run('prompt', { effort: 'ultracode' });
    // @ts-expect-error - OpenCode accepts only portable effort values
    void opencodeAdapter.run('prompt', { effort: 'ultra' });
  });

  it('preserves built-in and custom vocabularies through Cligent', () => {
    const claudeAdapter = {} as AgentAdapter<ClaudeEffort>;
    const codexAdapter = {} as AgentAdapter<CodexEffort>;
    const opencodeAdapter = {} as AgentAdapter<OpenCodeEffort>;
    const claude = new Cligent(claudeAdapter, { effort: 'ultracode' });
    const codex = new Cligent(codexAdapter, { effort: 'ultra' });
    const opencode = new Cligent(opencodeAdapter, { effort: 'high' });
    void claude.run('prompt', { effort: 'max' });
    void codex.run('prompt', { effort: 'max' });
    void opencode.run('prompt', { effort: 'low' });
    // @ts-expect-error - NoInfer prevents constructor options widening Claude
    new Cligent(claudeAdapter, { effort: 'ultra' });
    // @ts-expect-error - run overrides remain Claude-scoped
    void claude.run('prompt', { effort: 'ultra' });
    // @ts-expect-error - NoInfer prevents constructor options widening Codex
    new Cligent(codexAdapter, { effort: 'ultracode' });
    // @ts-expect-error - run overrides remain Codex-scoped
    void codex.run('prompt', { effort: 'ultracode' });
    // @ts-expect-error - run overrides remain OpenCode-scoped
    void opencode.run('prompt', { effort: 'ultracode' });

    type CustomEffort = 'quick' | 'deep' | 'exhaustive';
    const customAdapter = {} as AgentAdapter<CustomEffort>;
    const custom = new Cligent(customAdapter, { effort: 'deep' });
    void custom.run('prompt', { effort: 'exhaustive' });
    // @ts-expect-error - custom adapters retain their own vocabulary
    new Cligent(customAdapter, { effort: 'ultra' });
  });

  it('binds each concrete adapter to its metadata vocabulary', () => {
    expectTypeOf<{
      claude: AdapterEffort<ClaudeCodeAdapter>;
      codex: AdapterEffort<CodexAdapter>;
      opencode: AdapterEffort<OpenCodeAdapter>;
    }>().toEqualTypeOf<{
      claude: ClaudeEffort;
      codex: CodexEffort;
      opencode: OpenCodeEffort;
    }>();
  });

  it('keeps every heterogeneous parallel task correlated', () => {
    const claudeAdapter = {} as AgentAdapter<ClaudeEffort>;
    const codexAdapter = {} as AgentAdapter<CodexEffort>;
    const opencodeAdapter = {} as AgentAdapter<OpenCodeEffort>;
    const customAdapter = {} as AgentAdapter<'quick' | 'deep' | 'exhaustive'>;
    const claude = new Cligent(claudeAdapter);
    const codex = new Cligent(codexAdapter);
    const opencode = new Cligent(opencodeAdapter);
    const custom = new Cligent(customAdapter);

    void Cligent.parallel([
      { agent: claude, prompt: 'Claude', overrides: { effort: 'ultracode' } },
      { agent: codex, prompt: 'Codex', overrides: { effort: 'ultra' } },
      { agent: opencode, prompt: 'OpenCode', overrides: { effort: 'high' } },
      { agent: custom, prompt: 'Custom', overrides: { effort: 'deep' } },
    ]);
    void Cligent.parallel([
      {
        agent: claude,
        prompt: 'Claude',
        // @ts-expect-error - overrides stay correlated to this Cligent
        overrides: { effort: 'ultra' },
      },
    ]);

    void runParallel([
      {
        adapter: claudeAdapter,
        prompt: 'Claude',
        options: { effort: 'ultracode' },
      },
      {
        adapter: codexAdapter,
        prompt: 'Codex',
        options: { effort: 'ultra' },
      },
      {
        adapter: opencodeAdapter,
        prompt: 'OpenCode',
        options: { effort: 'low' },
      },
      {
        adapter: customAdapter,
        prompt: 'Custom',
        options: { effort: 'exhaustive' },
      },
    ]);
    void runParallel([
      {
        adapter: codexAdapter,
        prompt: 'Codex',
        // @ts-expect-error - options stay correlated to this adapter
        options: { effort: 'ultracode' },
      },
    ]);

    const registry = new AdapterRegistry();
    registry.register(customAdapter);
    void runAgent(
      'custom-agent',
      'Custom',
      { effort: 'any-dynamic-string' },
      registry,
    );
  });

  it('types authentic fast-mode observations by event phase', () => {
    expectTypeOf<FastModeState>().toEqualTypeOf<
      'off' | 'cooldown' | 'on'
    >();
    expectTypeOf<FastModeDisabledReason>().toEqualTypeOf<
      | 'free'
      | 'preference'
      | 'extra_usage_disabled'
      | 'network_error'
      | 'unknown'
      | 'not_first_party'
      | 'disabled_by_env'
      | 'model_not_allowed'
      | 'sdk_opt_in_required'
      | 'pending'
    >();
    expectTypeOf<FastModeResponseSpeed>().toEqualTypeOf<'standard' | 'fast'>();

    const initObservation: FastModeObservation = {
      state: 'cooldown',
      disabledReason: 'pending',
    };
    const terminalObservation: FastModeTerminalObservation = {
      state: 'on',
      responseSpeed: 'fast',
    };
    const init: InitPayload = {
      model: 'claude-opus-5-5',
      cwd: '/workspace',
      tools: [],
      fastMode: initObservation,
    };
    const done: DonePayload = {
      status: 'success',
      usage: { toolUses: 0 },
      durationMs: 1,
      fastMode: terminalObservation,
    };
    expectTypeOf(init.fastMode).toEqualTypeOf<
      FastModeObservation | undefined
    >();
    expectTypeOf(done.fastMode).toEqualTypeOf<
      FastModeTerminalObservation | undefined
    >();

    const invalidInit: InitPayload = {
      model: 'claude-opus-5-5',
      cwd: '/workspace',
      tools: [],
      fastMode: {
        // @ts-expect-error - response speed is terminal-only.
        responseSpeed: 'fast',
      },
    };
    void invalidInit;
  });

  it('types discovered model identity as optional facts', () => {
    expectTypeOf<DiscoveredModel['description']>().toEqualTypeOf<
      string | undefined
    >();
    expectTypeOf<
      Extract<ModelDiscovery, { status: 'available' }>['defaultModel']
    >().toEqualTypeOf<string | undefined>();
    const catalog: ModelDiscovery = { status: 'available', models: [] };
    void catalog;
  });

  it('types the runtime-reported init model as an optional fact', () => {
    expectTypeOf<InitPayload['reportedModel']>().toEqualTypeOf<
      string | undefined
    >();
    const init: InitPayload = { model: 'opus', cwd: '/workspace', tools: [] };
    void init;
  });

  it('correlates fast-mode support across built-in and custom APIs', () => {
    expectTypeOf<{
      claude: AdapterFastMode<ClaudeCodeAdapter>;
      codex: AdapterFastMode<CodexAdapter>;
      opencode: AdapterFastMode<OpenCodeAdapter>;
    }>().toEqualTypeOf<{
      claude: boolean;
      codex: boolean;
      opencode: never;
    }>();

    const claudeAdapter = new ClaudeCodeAdapter();
    const codexAdapter = new CodexAdapter();
    const openCodeAdapter = new OpenCodeAdapter();
    void claudeAdapter.run('prompt', { fastMode: true });
    void codexAdapter.run('prompt', { fastMode: false });
    // @ts-expect-error - OpenCode has no native fast-mode request surface.
    void openCodeAdapter.run('prompt', { fastMode: false });

    type CustomEffort = 'quick' | 'deep';
    const customDefault = {} as AgentAdapter<CustomEffort>;
    const customSupported = {} as AgentAdapter<CustomEffort, boolean>;
    // @ts-expect-error - custom adapters default to unsupported.
    void customDefault.run('prompt', { fastMode: true });
    void customSupported.run('prompt', { fastMode: true });

    const claude = new Cligent(claudeAdapter, { fastMode: true });
    const codex = new Cligent(codexAdapter, { fastMode: false });
    const openCode = new Cligent(openCodeAdapter);
    const custom = new Cligent(customSupported, { fastMode: false });
    void claude.run('prompt', { fastMode: false });
    void codex.run('prompt', { fastMode: true });
    void custom.run('prompt', { fastMode: true });
    // @ts-expect-error - unsupported Cligent instances reject booleans.
    void openCode.run('prompt', { fastMode: true });

    void Cligent.parallel([
      { agent: claude, prompt: 'Claude', overrides: { fastMode: true } },
      { agent: codex, prompt: 'Codex', overrides: { fastMode: false } },
      { agent: openCode, prompt: 'OpenCode' },
      { agent: custom, prompt: 'Custom', overrides: { fastMode: true } },
    ]);
    void Cligent.parallel([
      {
        agent: openCode,
        prompt: 'OpenCode',
        // @ts-expect-error - parallel overrides retain adapter capability.
        overrides: { fastMode: false },
      },
    ]);
    void runParallel([
      { adapter: claudeAdapter, prompt: 'Claude', options: { fastMode: true } },
      { adapter: codexAdapter, prompt: 'Codex', options: { fastMode: false } },
      { adapter: openCodeAdapter, prompt: 'OpenCode' },
      { adapter: customSupported, prompt: 'Custom', options: { fastMode: true } },
    ]);
    void runParallel([
      {
        adapter: openCodeAdapter,
        prompt: 'OpenCode',
        // @ts-expect-error - parallel options retain adapter capability.
        options: { fastMode: true },
      },
    ]);

    const registry = new AdapterRegistry();
    registry.register(customSupported);
    void runAgent('custom-agent', 'prompt', { fastMode: false }, registry);
  });

  it('keeps existing single-parameter generic uses source compatible', () => {
    const supportedAdapter: AgentAdapter<ClaudeEffort, boolean> =
      new ClaudeCodeAdapter();
    const unsupportedAdapter: AgentAdapter<OpenCodeEffort> =
      new OpenCodeAdapter();
    const legacySupportedAdapter: AgentAdapter<ClaudeEffort> = supportedAdapter;
    const legacyUnsupportedAdapter: AgentAdapter<OpenCodeEffort> =
      unsupportedAdapter;
    const supported = new Cligent(supportedAdapter, { fastMode: true });
    const unsupported = new Cligent(unsupportedAdapter);
    const legacySupported: Cligent<ClaudeEffort> = supported;
    const legacyUnsupported: Cligent<OpenCodeEffort> = unsupported;

    const agentOptions: AgentOptions<ClaudeEffort> = { effort: 'high' };
    const cligentOptions: CligentOptions<ClaudeEffort> = { effort: 'high' };
    const runOptions: RunOptions<ClaudeEffort> = { effort: 'high' };
    void legacySupportedAdapter;
    void legacyUnsupportedAdapter;
    void legacySupported;
    void legacyUnsupported;
    void agentOptions;
    void cligentOptions;
    void runOptions;
  });

  it('exports fast-mode metadata types and helper narrowing', () => {
    expectTypeOf<keyof typeof FAST_MODE_SUPPORT>().toEqualTypeOf<
      'claude-code' | 'codex' | 'opencode'
    >();
    expectTypeOf(
      FAST_MODE_SUPPORT['claude-code'].requestSupported,
    ).toEqualTypeOf<true>();
    expectTypeOf(FAST_MODE_SUPPORT.codex.observation).toEqualTypeOf<'none'>();
    expectTypeOf(
      FAST_MODE_SUPPORT.opencode.requestSupported,
    ).toEqualTypeOf<false>();

    let candidate: string = 'codex';
    if (isFastModeSupported(candidate)) {
      expectTypeOf(candidate).toMatchTypeOf<'claude' | 'claude-code' | 'codex'>();
    }
    let asserted: string = 'claude-code';
    assertFastModeSupported(asserted);
    expectTypeOf(asserted).toMatchTypeOf<
      'claude' | 'claude-code' | 'codex'
    >();
  });
  // engine-138
  it('returns a primary model and no subagent model from the default resolver', () => {
    expectTypeOf(defaultAgentModels).returns.toEqualTypeOf<{
      model?: string;
    }>();
  });

  // engine-94
  it('correlates subagent-model support across built-in and custom APIs', () => {
    expectTypeOf<{
      claude: AdapterSubagentModel<ClaudeCodeAdapter>;
      codex: AdapterSubagentModel<CodexAdapter>;
      opencode: AdapterSubagentModel<OpenCodeAdapter>;
    }>().toEqualTypeOf<{
      claude: string;
      codex: string;
      opencode: never;
    }>();

    const claudeAdapter = new ClaudeCodeAdapter();
    const codexAdapter = new CodexAdapter();
    const openCodeAdapter = new OpenCodeAdapter();
    void claudeAdapter.run('prompt', { subagentModel: 'claude-haiku-4-5' });
    void codexAdapter.run('prompt', { subagentModel: 'gpt-6-sol-mini' });
    // @ts-expect-error - the value is a model ID string.
    void claudeAdapter.run('prompt', { subagentModel: true });

    type CustomEffort = 'quick' | 'deep';
    const customDefault = {} as AgentAdapter<CustomEffort>;
    const customSupported = {} as AgentAdapter<CustomEffort, never, string>;
    // @ts-expect-error - custom adapters default to unsupported.
    void customDefault.run('prompt', { subagentModel: 'small' });
    void customSupported.run('prompt', { subagentModel: 'small' });

    const claude = new Cligent(claudeAdapter, {
      subagentModel: 'claude-haiku-4-5',
    });
    const codex = new Cligent(codexAdapter);
    const openCode = new Cligent(openCodeAdapter);
    const custom = new Cligent(customSupported, { subagentModel: 'small' });
    void claude.run('prompt', { subagentModel: 'claude-sonnet-5-5' });
    void custom.run('prompt', { subagentModel: 'large' });
    new Cligent(codexAdapter, { subagentModel: 'gpt-6-sol-mini' });
    void codex.run('prompt', { subagentModel: 'gpt-6-sol-mini' });
    // @ts-expect-error - unsupported Cligent instances reject strings.
    void openCode.run('prompt', { subagentModel: 'inherit' });

    void Cligent.parallel([
      {
        agent: claude,
        prompt: 'Claude',
        overrides: { subagentModel: 'claude-haiku-4-5' },
      },
      { agent: codex, prompt: 'Codex' },
      { agent: custom, prompt: 'Custom', overrides: { subagentModel: 'x' } },
    ]);
    void Cligent.parallel([
      {
        agent: codex,
        prompt: 'Codex',
        overrides: { subagentModel: 'gpt-6-sol-mini' },
      },
    ]);
    void runParallel([
      {
        adapter: claudeAdapter,
        prompt: 'Claude',
        options: { subagentModel: 'claude-haiku-4-5' },
      },
      { adapter: codexAdapter, prompt: 'Codex' },
      {
        adapter: customSupported,
        prompt: 'Custom',
        options: { subagentModel: 'small' },
      },
    ]);
    void runParallel([
      {
        adapter: openCodeAdapter,
        prompt: 'OpenCode',
        // @ts-expect-error - parallel options retain adapter capability.
        options: { subagentModel: 'inherit' },
      },
    ]);

    const registry = new AdapterRegistry();
    registry.register(customSupported);
    registry.register(claudeAdapter);
    void runAgent(
      'custom-agent',
      'prompt',
      { subagentModel: 'small' },
      registry,
    );
  });

  it('keeps existing one- and two-parameter generic uses compatible', () => {
    const claudeAdapter = new ClaudeCodeAdapter();
    const codexAdapter = new CodexAdapter();
    const legacyClaudeOne: AgentAdapter<ClaudeEffort> = claudeAdapter;
    const legacyClaudeTwo: AgentAdapter<ClaudeEffort, boolean> = claudeAdapter;
    const legacyCodexOne: AgentAdapter<CodexEffort> = codexAdapter;
    const legacyCodexTwo: AgentAdapter<CodexEffort, boolean> = codexAdapter;
    const legacyOpenCode: AgentAdapter<OpenCodeEffort> = new OpenCodeAdapter();

    const claude = new Cligent(claudeAdapter, {
      fastMode: true,
      subagentModel: 'claude-haiku-4-5',
    });
    const codex = new Cligent(codexAdapter, { fastMode: true });
    const legacyClaudeCligentOne: Cligent<ClaudeEffort> = claude;
    const legacyClaudeCligentTwo: Cligent<ClaudeEffort, boolean> = claude;
    const legacyCodexCligentTwo: Cligent<CodexEffort, boolean> = codex;

    const agentOptions: AgentOptions<ClaudeEffort, boolean> = {
      fastMode: true,
    };
    const cligentOptions: CligentOptions<ClaudeEffort, boolean> = {
      fastMode: true,
    };
    const runOptions: RunOptions<ClaudeEffort, boolean> = { fastMode: false };
    const noSubagentModel: AgentOptions<ClaudeEffort, boolean> = {
      // @ts-expect-error - two-parameter options bind no subagent model.
      subagentModel: 'claude-haiku-4-5',
    };
    void legacyClaudeOne;
    void legacyClaudeTwo;
    void legacyCodexOne;
    void legacyCodexTwo;
    void legacyOpenCode;
    void legacyClaudeCligentOne;
    void legacyClaudeCligentTwo;
    void legacyCodexCligentTwo;
    void agentOptions;
    void cligentOptions;
    void runOptions;
    void noSubagentModel;
  });

  // engine-94
  it('correlates subagent-effort support across built-in and custom APIs', () => {
    expectTypeOf<ClaudeSubagentEffort>().toEqualTypeOf<
      'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
    >();
    expectTypeOf<{
      claude: AdapterSubagentEffort<ClaudeCodeAdapter>;
      codex: AdapterSubagentEffort<CodexAdapter>;
      opencode: AdapterSubagentEffort<OpenCodeAdapter>;
    }>().toEqualTypeOf<{
      claude: ClaudeSubagentEffort;
      codex: CodexSubagentEffort;
      opencode: never;
    }>();

    const claudeAdapter = new ClaudeCodeAdapter();
    const codexAdapter = new CodexAdapter();
    void claudeAdapter.run('prompt', {
      subagentModel: 'inherit',
      subagentEffort: 'minimal',
    });
    // @ts-expect-error - ultracode is session-scoped, never a subagent effort.
    void claudeAdapter.run('prompt', { subagentEffort: 'ultracode' });
    void codexAdapter.run('prompt', { subagentEffort: 'low' });
    void codexAdapter.run('prompt', {
      subagentModel: 'inherit',
      // @ts-expect-error - ultra is session-scoped.
      subagentEffort: 'ultra',
    });
    expectTypeOf<CodexSubagentEffort>().toEqualTypeOf<
      Exclude<CodexEffort, 'ultra'>
    >();

    type CustomEffort = 'quick' | 'deep';
    const customDefault = {} as AgentAdapter<CustomEffort>;
    const customModel = {} as AgentAdapter<CustomEffort, never, string>;
    const customOptOut = {} as AgentAdapter<CustomEffort, never, string, never>;
    // @ts-expect-error - without a subagent model there is no subagent effort.
    void customDefault.run('prompt', { subagentEffort: 'quick' });
    void customModel.run('prompt', { subagentEffort: 'deep' });
    // @ts-expect-error - binding SE to never opts out.
    void customOptOut.run('prompt', { subagentEffort: 'quick' });

    const claude = new Cligent(claudeAdapter, {
      subagentModel: 'claude-haiku-4-5',
      subagentEffort: 'low',
    });
    void claude.run('prompt', { subagentEffort: 'max' });
    new Cligent(codexAdapter, { subagentEffort: 'low' });
    void Cligent.parallel([
      {
        agent: claude,
        prompt: 'Claude',
        overrides: { subagentEffort: 'high' },
      },
    ]);
    void runParallel([
      {
        adapter: codexAdapter,
        prompt: 'Codex',
        options: { subagentModel: 'inherit', subagentEffort: 'max' },
      },
    ]);
    const registry = new AdapterRegistry();
    registry.register(claudeAdapter);
    void runAgent(
      'claude-code',
      'prompt',
      { subagentModel: 'inherit', subagentEffort: 'anything' },
      registry,
    );
  });

  it('keeps existing three-parameter generic uses compatible', () => {
    const claudeAdapter = new ClaudeCodeAdapter();
    const ownVocabulary: AgentAdapter<ClaudeEffort, boolean, string> =
      claudeAdapter;
    // The 0.29.0 widening annotation stays assignable.
    const widened: AgentAdapter<Effort, boolean, string> = claudeAdapter;
    const claude = new Cligent(claudeAdapter, { subagentModel: 'inherit' });
    const ownCligent: Cligent<ClaudeEffort, boolean, string> = claude;
    const widenedCligent: Cligent<Effort, boolean, string> = claude;
    const options: AgentOptions<ClaudeEffort, boolean, string> = {
      subagentModel: 'inherit',
      subagentEffort: 'low',
    };
    const rejected: AgentOptions<ClaudeEffort, boolean, string> = {
      // @ts-expect-error - the default excludes ultracode.
      subagentEffort: 'ultracode',
    };
    void ownVocabulary;
    void widened;
    void ownCligent;
    void widenedCligent;
    void options;
    void rejected;
  });

  it('exports subagent-model metadata types and helper narrowing', () => {
    expectTypeOf<keyof typeof SUBAGENT_MODEL_SUPPORT>().toEqualTypeOf<
      'claude-code' | 'codex' | 'opencode'
    >();
    expectTypeOf(
      SUBAGENT_MODEL_SUPPORT['claude-code'].requestSupported,
    ).toEqualTypeOf<true>();
    expectTypeOf(
      SUBAGENT_MODEL_SUPPORT.codex.requestSupported,
    ).toEqualTypeOf<true>();
    expectTypeOf(
      SUBAGENT_MODEL_SUPPORT.opencode.requestSupported,
    ).toEqualTypeOf<false>();

    let candidate: string = 'claude';
    if (isSubagentModelSupported(candidate)) {
      expectTypeOf(candidate).toMatchTypeOf<
        'claude' | 'claude-code' | 'codex'
      >();
    }
    let asserted: string = 'claude-code';
    assertSubagentModelSupported(asserted);
    expectTypeOf(asserted).toMatchTypeOf<'claude' | 'claude-code' | 'codex'>();
  });
});

describe('nativeSkills option', () => {
  // skills-9 and engine-1: an optional boolean on every option type, typed
  // for every built-in adapter and engine entry point.
  it('places an optional boolean on every option type', () => {
    expectTypeOf<AgentOptions['nativeSkills']>().toEqualTypeOf<
      boolean | undefined
    >();
    expectTypeOf<CligentOptions['nativeSkills']>().toEqualTypeOf<
      boolean | undefined
    >();
    expectTypeOf<RunOptions['nativeSkills']>().toEqualTypeOf<
      boolean | undefined
    >();

    const claude = new Cligent(new ClaudeCodeAdapter(), {
      nativeSkills: false,
    });
    void claude.run('prompt', { nativeSkills: true });
    void new CodexAdapter().run('prompt', { nativeSkills: false });
    void new OpenCodeAdapter().run('prompt', { nativeSkills: false });
    void runAgent(
      'codex',
      'prompt',
      { nativeSkills: false },
      new AdapterRegistry(),
    );
    void Cligent.parallel([
      { agent: claude, prompt: 'prompt', overrides: { nativeSkills: true } },
    ]);

    // @ts-expect-error - the switch is a boolean, never a string
    const spelled: AgentOptions = { nativeSkills: 'off' };
    void spelled;
  });

  // skills-11 and skills-12: readonly descriptors keyed by built-in adapter.
  it('types the frozen native-skill descriptors and their lookup', () => {
    expectTypeOf<keyof typeof NATIVE_SKILL_SUPPORT>().toEqualTypeOf<
      'claude-code' | 'codex' | 'opencode'
    >();
    expectTypeOf(NATIVE_SKILL_SUPPORT.codex).toMatchTypeOf<NativeSkillSupport>();
    expectTypeOf(
      NATIVE_SKILL_SUPPORT['claude-code'].folders.project,
    ).toEqualTypeOf<'.claude/skills'>();
    expectTypeOf<NativeSkillSupport['reads']>().toEqualTypeOf<{
      readonly project: readonly string[];
      readonly user: readonly string[];
    }>();
    expectTypeOf(
      NATIVE_SKILL_SUPPORT.opencode.disableSupported,
    ).toEqualTypeOf<true>();
    expectTypeOf(getNativeSkillSupport).returns.toEqualTypeOf<
      NativeSkillSupport | undefined
    >();
  });
});

describe('skills option', () => {
  // skills-1 and engine-1: a readonly list of skill paths on every option
  // type, accepted by every built-in adapter and engine entry point.
  it('places a readonly path list on every option type', () => {
    expectTypeOf<AgentOptions['skills']>().toEqualTypeOf<
      readonly string[] | undefined
    >();
    expectTypeOf<CligentOptions['skills']>().toEqualTypeOf<
      readonly string[] | undefined
    >();
    expectTypeOf<RunOptions['skills']>().toEqualTypeOf<
      readonly string[] | undefined
    >();

    const skills = ['skills/review', 'skills/lint/SKILL.md'] as const;
    const agentOptions: AgentOptions = { skills };
    const cligentOptions: CligentOptions = { skills };
    const runOptions: RunOptions = { skills: [] };
    const claude = new Cligent(new ClaudeCodeAdapter(), { skills });
    void claude.run('prompt', { skills: [] });
    void new CodexAdapter().run('prompt', { skills });
    void new OpenCodeAdapter().run('prompt', { skills });
    void runAgent('codex', 'prompt', { skills }, new AdapterRegistry());
    void runParallel([
      { adapter: new OpenCodeAdapter(), prompt: 'prompt', options: { skills } },
    ]);
    void Cligent.parallel([
      { agent: claude, prompt: 'prompt', overrides: { skills: [] } },
    ]);

    // @ts-expect-error - a skill is named by path, not by an object
    const inline: AgentOptions = { skills: [{ path: 'skills/review' }] };
    // @ts-expect-error - the option is a list, never a single path
    const single: CligentOptions = { skills: 'skills/review' };
    // @ts-expect-error - entries carry no name override
    const renamed: RunOptions = { skills: [{ name: 'x', dir: 'skills/x' }] };
    void agentOptions;
    void cligentOptions;
    void runOptions;
    void inline;
    void single;
    void renamed;
  });

  // skills-5 and skills-6: readonly descriptors keyed by built-in adapter.
  it('types skill support descriptors and lookups', () => {
    expectTypeOf<SkillCarrier>().toEqualTypeOf<'run-private'>();
    expectTypeOf<SkillSupport>().toEqualTypeOf<{
      readonly carrier: SkillCarrier;
      readonly namespace?: string;
      readonly notes: string;
    }>();
    expectTypeOf(getSkillSupport).parameters.toEqualTypeOf<[agent: string]>();
    expectTypeOf(getSkillSupport).returns.toEqualTypeOf<
      SkillSupport | undefined
    >();
    expectTypeOf<keyof typeof SKILL_SUPPORT>().toEqualTypeOf<
      'claude-code' | 'codex' | 'opencode'
    >();
    expectTypeOf(SKILL_SUPPORT.opencode.carrier).toEqualTypeOf<'run-private'>();
    expectTypeOf(
      SKILL_SUPPORT['claude-code'].namespace,
    ).toEqualTypeOf<'cligent'>();
    expectTypeOf(SKILL_SUPPORT.codex).toMatchTypeOf<SkillSupport>();
    // @ts-expect-error - descriptors are readonly
    SKILL_SUPPORT.opencode.carrier = 'run-private';
  });
});
