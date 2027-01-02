// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assertUltracodeOption } from '../ultracode.js';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describeCapabilities, CapabilityError } from '../capabilities.js';
import { ApprovalController } from '../internal/approvals.js';
import { ApprovalEventStream } from '../internal/approval-stream.js';

import { createEvent, generateSessionId } from '../events.js';
import { prepareAttachments, readAttachment } from '../attachments.js';
import {
  normalizeMcpServers,
  prepareMcpServers,
  withMcpResources,
  type McpServers,
} from '../mcp.js';
import { mediaFromMcpContent } from '../media.js';
import {
  formatRemovalFailures,
  materializeSkills,
  prepareNativeSkills,
  prepareSkills,
  removeCarrierPaths,
  type PreparedSkill,
} from '../skills.js';
import { assertSupportedEffort } from '../effort.js';
import { assertBuiltInFastModeOption } from '../fast-mode.js';
import {
  assertBuiltInSubagentEffortOption,
  assertBuiltInSubagentModelOption,
  delegationGuidance,
  subagentEffortValues,
  type ClaudeSubagentEffort,
} from '../subagent-model.js';
import { mapWritablePathsPermission } from '../permissions.js';
import type {
  AgentAdapter,
  AgentEvent,
  AgentOptions,
  ClaudeEffort,
  DonePayload,
  ErrorPayload,
  FastModeDisabledReason,
  FastModeObservation,
  FastModeResponseSpeed,
  FastModeState,
  FastModeTerminalObservation,
  OutsideFailure,
  PermissionCapability,
  PermissionLevel,
  PermissionPolicy,
  UsageRecord,
  WritablePathsPermissionMapping,
} from '../types.js';
import {
  explicitClaudeExecutablePath,
  probeClaudeExecutable,
  type ClaudeExecutableProbe,
} from './claude-executable.js';
import { doneResumeTokenPayload } from './resume-token.js';
import { ordinaryErrorCode } from './session-resume.js';
import { AGENT_RUNTIME_TARGETS } from '../runtime-targets.js';
import {
  assessSdk,
  assertRuntimeSupported,
  requireRuntime,
} from '../runtime-version.js';
import { importClaudeSdk } from './sdk-imports.js';
import {
  buildTokenUsage,
  buildTokenUsageReport,
  buildUsageCost,
  isUsageRecord,
  readUsageCounter,
  sumTokenUsage,
} from './usage.js';

type ClaudePermissionMode =
  'auto' | 'bypassPermissions' | 'acceptEdits' | 'default';

type ClaudeSdkEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

interface ClaudeAttributionSettings {
  commit: string;
  pr: string;
  sessionUrl: boolean;
  [key: string]: unknown;
}

interface ClaudeSettings {
  env?: Record<string, string>;
  ultracode?: boolean;
  fastMode?: boolean;
  disableClaudeAiConnectors?: boolean;
  attribution?: ClaudeAttributionSettings;
  disableBundledSkills?: boolean;
  skillOverrides?: Record<string, 'off'>;
  strictPluginOnlyCustomization?: boolean | Array<'skills'>;
  [key: string]: unknown;
}

// The SDK's permission-callback contract, mirrored locally. It is deliberately
// NOT imported from `@anthropic-ai/claude-agent-sdk`: that package is an
// optional peer, and importing its types here would leak an unresolvable
// import into the published `claude-code.d.ts`, breaking claude-code-2 (the
// adapter module must typecheck for consumers without the SDK installed).
// Typing the adapter's `canUseTool` against this local mirror still makes
// `npm run typecheck` and `npm run build` reject a `boolean`/`undefined`
// return — the defect that made the SDK raise a `ZodError` on every tool call.
// Drift between this mirror and the real SDK is rejected at compile time by
// the installed-declaration conformance check in package-104.
type ClaudePermissionResult =
  | { behavior: 'allow'; updatedInput: Record<string, unknown> }
  | { behavior: 'deny'; message: string };

type ClaudeCanUseTool = (
  toolName: string,
  input: Record<string, unknown>,
  context?: {
    signal: AbortSignal;
    toolUseID: string;
    decisionReason?: string;
    blockedPath?: string;
    title?: string;
    displayName?: string;
    description?: string;
    mcpServer?: { name: string; source: unknown };
    agentID?: string;
    requestId?: string;
    matchedAskRule?: unknown;
    defaultToNo?: boolean;
    suppressAlwaysAllowRule?: boolean;
  },
) => Promise<ClaudePermissionResult>;

// The SDK's `systemPrompt` option shape, mirrored locally for the same reason
// as `ClaudeCanUseTool` above; package-104's conformance check rejects drift.
type ClaudeSystemPrompt =
  | string
  | string[]
  | { type: 'custom'; prompt: string | string[]; snapshot?: boolean }
  | {
      type: 'preset';
      preset: 'claude_code';
      append?: string;
      excludeDynamicSections?: boolean;
      snapshot?: boolean;
    };

// The SDK's `AgentDefinition` fields the adapter sets, mirrored locally for
// the same reason; package-104's conformance check rejects drift.
export interface ClaudeAgentDefinition {
  description: string;
  prompt: string;
  model?: string;
  effort?: ClaudeSdkEffort;
}

/** The custom, unsnapshotted system prompt the adapter composes. */
export interface ClaudeComposedSystemPrompt {
  type: 'custom';
  prompt: string;
  snapshot: false;
}

interface ClaudeUserMessage {
  type: 'user';
  parent_tool_use_id: null;
  message: {
    role: 'user';
    content: Array<
      | { type: 'text'; text: string }
      | {
          type: 'image';
          source: {
            type: 'base64';
            media_type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
            data: string;
          };
        }
      | {
          type: 'document';
          source: {
            type: 'base64';
            media_type: 'application/pdf';
            data: string;
          };
        }
    >;
  };
}

type ClaudePrompt = AsyncIterable<ClaudeUserMessage>;

type ClaudeMcpServer =
  | {
      type: 'stdio';
      command: string;
      args?: string[];
      env?: Record<string, string>;
    }
  | { type: 'http'; url: string; headers?: Record<string, string> };

// The SDK's local plugin entry (claude-code-85); package-104's conformance
// check rejects drift.
interface ClaudeLocalPlugin {
  type: 'local';
  path: string;
  skipMcpDiscovery?: boolean;
}

// As with canUseTool, keep the optional SDK out of our declarations.
type ClaudePreToolUse = (input: unknown) => Promise<{
  hookSpecificOutput?: {
    hookEventName: 'PreToolUse';
    updatedInput: Record<string, unknown>;
  };
}>;

interface ClaudeQueryOptions {
  prompt: ClaudePrompt;
  extraArgs?: Record<string, string | null>;
  pathToClaudeCodeExecutable?: string;
  cwd?: string;
  model?: string;
  maxTurns?: number;
  maxBudgetUsd?: number;
  resume?: string;
  tools?: string[];
  allowedTools?: string[];
  disallowedTools?: string[];
  settingSources?: Array<'user' | 'project' | 'local'>;
  strictMcpConfig?: boolean;
  mcpServers?: Record<string, ClaudeMcpServer>;
  plugins?: ClaudeLocalPlugin[];
  skills?: string[];
  managedSettings?: ClaudeSettings;
  permissionMode?: ClaudePermissionMode;
  allowDangerouslySkipPermissions?: boolean;
  canUseTool?: ClaudeCanUseTool;
  hooks?: {
    PreToolUse: Array<{ matcher?: string; hooks: ClaudePreToolUse[] }>;
  };
  abortController?: AbortController;
  env?: Record<string, string | undefined>;
  effort?: ClaudeSdkEffort;
  settings?: ClaudeSettings;
  systemPrompt?: ClaudeSystemPrompt;
  agents?: Record<string, ClaudeAgentDefinition>;
  sessionId?: string;
  title?: string;
}

interface ClaudeAgentSdk {
  query(options: {
    prompt: ClaudePrompt;
    options?: Omit<ClaudeQueryOptions, 'prompt'>;
  }): ClaudeQuery;
  resolveSettings?(options: unknown): Promise<unknown>;
}

interface ClaudeTextBlock {
  type?: string;
  text?: unknown;
  delta?: unknown;
}

interface ClaudeToolUseBlock {
  type?: string;
  id?: unknown;
  toolUseId?: unknown;
  name?: unknown;
  toolName?: unknown;
  input?: unknown;
}

interface ClaudeToolResultBlock {
  type?: string;
  id?: unknown;
  toolUseId?: unknown;
  tool_use_id?: unknown;
  name?: unknown;
  toolName?: unknown;
  status?: unknown;
  isError?: unknown;
  is_error?: unknown;
  output?: unknown;
  result?: unknown;
  content?: unknown;
  durationMs?: unknown;
  duration_ms?: unknown;
}

interface ClaudeThinkingBlock {
  type?: string;
  summary?: unknown;
}

interface ClaudeSystemMessage {
  type?: unknown;
  subtype?: unknown;
  model?: unknown;
  cwd?: unknown;
  tools?: unknown;
  mcp_servers?: unknown;
  /** Loaded plugins, each `{ name, path }` (claude-code-86). */
  plugins?: unknown;
  /** Plugin load-time errors, each `{ plugin, type, message, path? }`. */
  plugin_errors?: unknown;
  /** Registered skill names, plugin skills as `<plugin>:<skill>`. */
  skills?: unknown;
  sessionId?: unknown;
  fast_mode_state?: unknown;
  fast_mode_disabled_reason?: unknown;
}

interface ClaudeAssistantMessage {
  parent_tool_use_id?: unknown;
  type?: unknown;
  content?: unknown;
  message?: { content?: unknown };
  text?: unknown;
  delta?: unknown;
  sessionId?: unknown;
}

interface ClaudeResultMessage {
  origin?: unknown;
  num_turns?: unknown;
  type?: unknown;
  subtype?: unknown;
  is_error?: unknown;
  isError?: unknown;
  errors?: unknown;
  api_error_status?: unknown;
  startup_failure_reason?: unknown;
  user_message_uuid?: unknown;
  status?: unknown;
  stopReason?: unknown;
  stop_reason?: unknown;
  result?: unknown;
  usage?: unknown;
  durationMs?: unknown;
  duration_ms?: unknown;
  sessionId?: unknown;
  /** Per-model accounting covering every request the run made (claude-code-12). */
  modelUsage?: unknown;
  /** Runtime-computed cost, a sibling of `usage` rather than a member. */
  total_cost_usd?: unknown;
  totalCostUsd?: unknown;
  fast_mode_state?: unknown;
  fast_mode_disabled_reason?: unknown;
}

interface ClaudeErrorMessage {
  type?: unknown;
  code?: unknown;
  message?: unknown;
  recoverable?: unknown;
  retryable?: unknown;
  error?: unknown;
  sessionId?: unknown;
}

interface ClaudeAdapterDeps {
  loadSdk?: () => Promise<ClaudeAgentSdk>;
  /**
   * Where the SDK's native binary stands (claude-code-57). The real lookup
   * over the tree this module resolves the SDK from is the default only
   * alongside the default loader: an injected `loadSdk` supplies no
   * installed tree to search, so its binary counts as present unless this
   * is injected too.
   */
  probeExecutable?: () => ClaudeExecutableProbe;
}

const INJECTED_SDK_EXECUTABLE: ClaudeExecutableProbe = {
  state: 'present',
  path: 'injected-sdk',
};

const AGENT = 'claude-code' as const;
const SDK_TARGET = AGENT_RUNTIME_TARGETS.claude[0]!;

const DEFAULT_DONE_USAGE: DonePayload['usage'] = {
  toolUses: 0,
};

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.length > 0) {
      result.push(item);
      continue;
    }
    if (typeof item === 'object' && item !== null) {
      const named = asString((item as { name?: unknown }).name);
      if (named) result.push(named);
    }
  }
  return result;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function apiErrorKind(status: unknown): OutsideFailure['kind'] | undefined {
  switch (status) {
    case 429:
      return 'rate_limit';
    case 401:
      return 'authentication';
    case 500:
    case 502:
    case 503:
    case 504:
    case 529:
      return 'unavailable';
  }
}

function assistantErrorKind(
  error: unknown,
): OutsideFailure['kind'] | 'other' | undefined {
  switch (error) {
    case 'rate_limit':
      return 'rate_limit';
    case 'authentication_failed':
    case 'cloud_credential_error':
      return 'authentication';
    case 'overloaded':
    case 'server_error':
      return 'unavailable';
    case 'billing_error':
    case 'oauth_org_not_allowed':
    case 'account_on_hold':
    case 'verification_required':
    case 'invalid_request':
    case 'model_not_found':
    case 'max_output_tokens':
      return 'other';
  }
}

const SUBSCRIPTION_WINDOWS = new Set([
  'five_hour',
  'seven_day',
  'seven_day_opus',
  'seven_day_sonnet',
  'seven_day_overage_included',
]);

function rateLimitResetMs(info: Record<string, unknown>): number | undefined {
  if (info.errorCode === 'credits_required') return undefined;

  const window = info.rateLimitType;
  let seconds: unknown;
  if (window === 'overage') {
    if (info.overageStatus === 'rejected') seconds = info.overageResetsAt;
  } else if (
    info.status === 'rejected' &&
    (typeof window === 'string'
      ? SUBSCRIPTION_WINDOWS.has(window)
      : window === undefined &&
        info.overageStatus !== 'rejected' &&
        info.isUsingOverage !== true &&
        info.overageInUse !== true)
  ) {
    seconds = info.resetsAt;
  }

  if (typeof seconds !== 'number' || seconds <= 0) return undefined;
  const milliseconds = seconds * 1_000;
  return Number.isSafeInteger(milliseconds) ? milliseconds : undefined;
}

/** claude-code-97: the SDK's structured evidence for the current turn. */
class ClaudeFailureEvidence {
  private sessionId?: string;
  private userMessageUuid?: string;
  private assistant?: { responseId?: string; error: unknown };
  private rateLimit?: { retryAtMs?: number; tiedToResponse: boolean };

  reset(): void {
    this.userMessageUuid = undefined;
    this.assistant = undefined;
    this.rateLimit = undefined;
  }

  observe(message: unknown, sessionId: string): void {
    const frame = asRecord(message);
    if (frame.agent_id != null || frame.parent_tool_use_id != null) return;
    const rootAssistant =
      frame.type === 'assistant' && frame.parent_tool_use_id === null;
    const partial = frame.type === 'stream_event';
    const userTurn = frame.type === 'user' && frame.shouldQuery !== false;
    if (userTurn) {
      // A tool result is a user frame in the same turn.
      const content = asRecord(frame.message).content;
      if (
        Array.isArray(content) &&
        content.some((block) => asRecord(block).type === 'tool_result')
      )
        return;
    }
    const retry = frame.type === 'system' && frame.subtype === 'api_retry';
    const window = frame.type === 'rate_limit_event';
    const init = frame.type === 'system' && frame.subtype === 'init';
    if (!(rootAssistant || partial || userTurn || retry || window || init))
      return;

    if (sessionId !== this.sessionId) {
      // Notices for another session cannot replace evidence for this one.
      if (this.sessionId !== undefined && (window || retry)) return;
      this.reset();
      this.sessionId = sessionId;
    }

    const uuid = asString(userTurn ? frame.uuid : frame.user_message_uuid);
    if (
      userTurn ||
      (uuid !== undefined &&
        this.userMessageUuid !== undefined &&
        uuid !== this.userMessageUuid)
    ) {
      this.reset();
    }
    this.userMessageUuid = uuid ?? this.userMessageUuid;
    if (retry || (partial && asRecord(frame.event).type === 'message_start')) {
      this.assistant = undefined;
      this.rateLimit = undefined;
    } else if (rootAssistant) {
      const responseId =
        asString(frame.request_id) ?? asString(asRecord(frame.message).id);
      // One response can span several assistant blocks. A new response
      // invalidates a reset already attributed to the previous one.
      if (
        this.rateLimit?.tiedToResponse &&
        (responseId === undefined || this.assistant?.responseId !== responseId)
      ) {
        this.rateLimit = undefined;
      }
      this.assistant = { responseId, error: frame.error };
      if (this.rateLimit) this.rateLimit.tiedToResponse = true;
    } else if (window) {
      // A new notice replaces the previous window, even if it carries no time.
      this.rateLimit = {
        retryAtMs: rateLimitResetMs(asRecord(frame.rate_limit_info)),
        tiedToResponse: this.assistant?.error === 'rate_limit',
      };
    }
  }

  failure(
    result: ClaudeResultMessage,
    sessionId: string,
  ): OutsideFailure | undefined {
    const uuid = asString(result.user_message_uuid);
    const correlated =
      sessionId === this.sessionId &&
      (uuid === undefined ||
        this.userMessageUuid === undefined ||
        uuid === this.userMessageUuid);
    const assistant = correlated
      ? assistantErrorKind(this.assistant?.error)
      : undefined;
    if (assistant === 'other') return undefined;

    const status = apiErrorKind(result.api_error_status);
    const startup =
      result.subtype === 'error_during_execution' &&
      result.startup_failure_reason === 'gateway_signin_required'
        ? 'authentication'
        : undefined;
    if (
      (result.api_error_status != null && status === undefined) ||
      (result.startup_failure_reason != null && startup === undefined)
    ) {
      return undefined;
    }

    const kind = status ?? startup ?? assistant;
    if (
      !kind ||
      (startup && startup !== kind) ||
      (assistant && assistant !== kind)
    ) {
      return undefined;
    }
    const retryAtMs = correlated ? this.rateLimit?.retryAtMs : undefined;
    return kind === 'rate_limit' && retryAtMs !== undefined
      ? { kind, retryAtMs }
      : { kind };
  }
}

function asFastModeState(value: unknown): FastModeState | undefined {
  return value === 'off' || value === 'cooldown' || value === 'on'
    ? value
    : undefined;
}

function asFastModeDisabledReason(
  value: unknown,
): FastModeDisabledReason | undefined {
  return value === 'free' ||
    value === 'preference' ||
    value === 'extra_usage_disabled' ||
    value === 'network_error' ||
    value === 'unknown' ||
    value === 'not_first_party' ||
    value === 'disabled_by_env' ||
    value === 'model_not_allowed' ||
    value === 'sdk_opt_in_required' ||
    value === 'pending'
    ? value
    : undefined;
}

function readFastModeObservation(source: {
  fast_mode_state?: unknown;
  fast_mode_disabled_reason?: unknown;
}): FastModeObservation | undefined {
  const state = asFastModeState(source.fast_mode_state);
  const disabledReason = asFastModeDisabledReason(
    source.fast_mode_disabled_reason,
  );
  if (state === undefined && disabledReason === undefined) return undefined;
  return {
    ...(state !== undefined ? { state } : {}),
    ...(disabledReason !== undefined ? { disabledReason } : {}),
  };
}

function readFastModeResponseSpeed(
  rawUsage: unknown,
): FastModeResponseSpeed | undefined {
  if (!isUsageRecord(rawUsage)) return undefined;
  const speed = rawUsage.speed;
  if (speed !== 'standard' && speed !== 'fast') return undefined;

  const hasCompletedResponse = [
    'input_tokens',
    'cache_creation_input_tokens',
    'cache_read_input_tokens',
    'output_tokens',
  ].some((key) => {
    const value = rawUsage[key];
    return (
      typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    );
  });
  return hasCompletedResponse ? speed : undefined;
}

function readTerminalFastModeObservation(
  result: ClaudeResultMessage,
): FastModeTerminalObservation | undefined {
  const observation = readFastModeObservation(result);
  const responseSpeed = readFastModeResponseSpeed(result.usage);
  if (observation === undefined && responseSpeed === undefined)
    return undefined;
  return {
    ...(observation ?? {}),
    ...(responseSpeed !== undefined ? { responseSpeed } : {}),
  };
}

function normalizePermissionLevel(
  value: PermissionLevel | undefined,
): PermissionLevel {
  return value ?? 'ask';
}

function normalizePermissionPolicy(
  policy: PermissionPolicy | undefined,
): Record<PermissionCapability, PermissionLevel> {
  return {
    fileWrite: normalizePermissionLevel(policy?.fileWrite),
    shellExecute: normalizePermissionLevel(policy?.shellExecute),
    networkAccess: normalizePermissionLevel(policy?.networkAccess),
  };
}

function identifyCapability(
  toolName: string | undefined,
): PermissionCapability | undefined {
  if (!toolName) return undefined;
  const identifier = toolName.trim().match(/^[A-Za-z][A-Za-z0-9_]*/)?.[0];
  if (!identifier) return undefined;

  if (
    identifier === 'Write' ||
    identifier === 'Edit' ||
    identifier === 'MultiEdit' ||
    identifier === 'NotebookEdit'
  ) {
    return 'fileWrite';
  }
  if (identifier === 'Bash') return 'shellExecute';
  if (identifier === 'WebFetch') return 'networkAccess';
  return undefined;
}

export interface ClaudePermissionOptions {
  permissionMode: ClaudePermissionMode;
  allowDangerouslySkipPermissions?: boolean;
  canUseTool?: ClaudeCanUseTool;
  writablePaths?: WritablePathsPermissionMapping;
}

export function mapPermissionsToClaudeOptions(
  policy: PermissionPolicy | undefined,
): ClaudePermissionOptions {
  const writablePaths = mapWritablePathsPermission(policy, 'ambient');

  // engine-52: session-wide auto-mode posture takes precedence over the
  // per-capability levels. 'auto' maps to claude's classifier-backed
  // auto-mode (still blocks high-risk actions, falls back to prompts
  // after consecutive/total denies); 'bypass' maps to the unchecked
  // bypassPermissions mode.
  if (policy?.mode === 'auto') {
    return {
      permissionMode: 'auto',
      ...(writablePaths ? { writablePaths } : {}),
    };
  }
  if (policy?.mode === 'bypass') {
    return {
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      ...(writablePaths ? { writablePaths } : {}),
    };
  }

  const normalized = normalizePermissionPolicy(policy);
  const allAllow = Object.values(normalized).every(
    (level) => level === 'allow',
  );

  if (allAllow) {
    return {
      permissionMode: 'bypassPermissions',
      allowDangerouslySkipPermissions: true,
      ...(writablePaths ? { writablePaths } : {}),
    };
  }

  if (
    normalized.fileWrite === 'allow' &&
    normalized.shellExecute === 'ask' &&
    normalized.networkAccess === 'ask'
  ) {
    return {
      permissionMode: 'acceptEdits',
      ...(writablePaths ? { writablePaths } : {}),
    };
  }

  // No capability carries an enforceable directive — every capability is
  // 'ask', which includes the common case of a missing `permissions` field
  // (it normalizes to all-'ask'). Per DR-005 a missing policy is no override:
  // install no `canUseTool` and leave the SDK's own `default`-mode handling
  // in charge rather than synthesizing a posture cligent was not asked for.
  const hasDirective = Object.values(normalized).some(
    (level) => level === 'allow' || level === 'deny',
  );
  if (!hasDirective) {
    return {
      permissionMode: 'default',
      ...(writablePaths ? { writablePaths } : {}),
    };
  }

  // Mixed policy: enforce the explicit 'allow'/'deny' capabilities through a
  // callback conforming to the SDK's `CanUseTool` contract.
  const canUseTool: ClaudeCanUseTool = async (toolName, input) => {
    const capability = identifyCapability(toolName);
    // Tools cligent does not classify (Read, Glob, Grep, ...) are not
    // permission-gated capabilities — they must never be blocked here.
    if (!capability) {
      return { behavior: 'allow', updatedInput: input };
    }
    const level = normalized[capability];
    if (level === 'allow') {
      return { behavior: 'allow', updatedInput: input };
    }
    if (level === 'deny') {
      return {
        behavior: 'deny',
        message: `cligent permission policy denies ${capability} (tool '${toolName}').`,
      };
    }
    // 'ask': the capability needs interactive approval, which an adapter run
    // cannot obtain. Deny honestly rather than silently widening 'ask' to
    // 'allow'; set the capability to 'allow' or use permissions.mode 'auto'.
    return {
      behavior: 'deny',
      message:
        `cligent permission policy sets ${capability} to 'ask' (tool ` +
        `'${toolName}'), which needs interactive approval unavailable in a ` +
        `headless run; set it to 'allow' or use permissions.mode 'auto'.`,
    };
  };

  return {
    permissionMode: 'default',
    canUseTool,
    ...(writablePaths ? { writablePaths } : {}),
  };
}

interface ClassifiedResult {
  readonly status: DonePayload['status'];
  readonly errorText?: string;
}

// Preserve Cligent's protocol statuses for known SDK error subtypes (max-turns,
// max-budget) rather than collapsing them into a generic 'error' that would
// hide the protocol-level cause from DonePayload consumers.
function classifyResultMessage(result: ClaudeResultMessage): ClassifiedResult {
  const subtype = asString(result.subtype);
  const errors = Array.isArray(result.errors)
    ? result.errors.filter(
        (entry): entry is string =>
          typeof entry === 'string' && entry.length > 0,
      )
    : [];
  const errorText = errors.length > 0 ? errors.join('\n') : undefined;

  if (subtype === 'error_max_turns') {
    return { status: 'max_turns', errorText };
  }
  if (subtype === 'error_max_budget_usd') {
    return { status: 'max_budget', errorText };
  }

  const flaggedError =
    result.is_error === true ||
    result.isError === true ||
    (subtype !== undefined && subtype.startsWith('error_'));
  if (flaggedError) {
    return {
      status: 'error',
      errorText:
        errorText ??
        asString(result.result) ??
        subtype ??
        'Claude Code SDK error',
    };
  }

  return {
    status: mapDoneStatus(
      asString(result.status) ??
        asString(result.stopReason) ??
        asString(result.stop_reason),
    ),
  };
}

function mapDoneStatus(rawStatus: string | undefined): DonePayload['status'] {
  if (!rawStatus) return 'success';

  const status = rawStatus.toLowerCase();
  if (status === 'success' || status === 'completed' || status === 'ok') {
    return 'success';
  }
  if (
    status === 'interrupted' ||
    status === 'cancelled' ||
    status === 'aborted'
  ) {
    return 'interrupted';
  }
  if (status === 'max_turns' || status === 'maxturns') {
    return 'max_turns';
  }
  if (
    status === 'max_budget' ||
    status === 'maxbudget' ||
    status === 'budget_exceeded'
  ) {
    return 'max_budget';
  }
  if (status === 'error' || status === 'failed') {
    return 'error';
  }

  return 'success';
}

const MODEL_USAGE_ALIASES = [
  ['input_tokens', ['inputTokens', 'input_tokens']],
  [
    'cache_read_input_tokens',
    ['cacheReadInputTokens', 'cache_read_input_tokens'],
  ],
  [
    'cache_creation_input_tokens',
    ['cacheCreationInputTokens', 'cache_creation_input_tokens'],
  ],
  ['output_tokens', ['outputTokens', 'output_tokens']],
] as const;

/**
 * claude-code-12 and claude-code-29: `result.modelUsage` counts every request
 * the run made, including subagents. Fold its per-model entries into authentic
 * records and matching engine-59 totals. Return undefined when the map is
 * absent or malformed rather than publishing a partial table.
 */
function foldModelUsage(rawModelUsage: unknown):
  | {
      totals: NonNullable<DonePayload['usage']['tokens']>['totals'];
      records: UsageRecord[];
    }
  | undefined {
  if (!isUsageRecord(rawModelUsage)) return undefined;

  const entries = Object.entries(rawModelUsage);
  if (entries.length === 0) return undefined;

  const records: UsageRecord[] = [];
  for (const [model, entry] of entries) {
    if (!isUsageRecord(entry)) return undefined;
    const perModel: Record<string, number> = {};
    for (const [field, aliases] of MODEL_USAGE_ALIASES) {
      const reading = readUsageCounter(entry, aliases, true);
      if (!reading.valid) return undefined;
      perModel[field] = reading.value;
    }

    const inputTotal =
      (perModel.input_tokens ?? 0) +
      (perModel.cache_read_input_tokens ?? 0) +
      (perModel.cache_creation_input_tokens ?? 0);
    const tokens = buildTokenUsage(
      {
        total: inputTotal,
        uncached: perModel.input_tokens ?? 0,
        cacheRead: perModel.cache_read_input_tokens ?? 0,
        cacheWrite: perModel.cache_creation_input_tokens ?? 0,
      },
      { total: perModel.output_tokens ?? 0 },
    );
    if (!tokens) return undefined;

    const cost = buildUsageCost(
      asNumber(entry.costUSD) ?? asNumber(entry.costUsd),
      'agent-estimate',
    );
    const webSearchRequests = readUsageCounter(
      entry,
      ['webSearchRequests', 'web_search_requests'],
      false,
    );
    records.push({
      // `canonicalModel` is the id Claude Code prices against; the map key can
      // be an alias or carry a context-window suffix.
      model: asString(entry.canonicalModel) ?? model,
      ...(asString(entry.provider)
        ? { provider: asString(entry.provider)! }
        : {}),
      tokens,
      ...(cost ? { cost } : {}),
      ...(webSearchRequests.valid && webSearchRequests.present
        ? {
            pricedUnits: [
              {
                name: 'web_search_request',
                quantity: webSearchRequests.value,
              },
            ],
          }
        : {}),
    });
  }

  const totals = sumTokenUsage(records);
  return totals ? { totals, records } : undefined;
}

function readToolUses(rawUsage: unknown, observedToolUses: number): number {
  if (!isUsageRecord(rawUsage)) return observedToolUses;

  const reported = readUsageCounter(rawUsage, ['toolUses', 'tool_uses'], false);
  return Math.max(reported.valid ? reported.value : 0, observedToolUses);
}

/** claude-code-28 uses only main-loop counters to identify a repair no-op. */
function isZeroMainLoopUsage(
  rawUsage: unknown,
  observedToolUses: number,
): boolean {
  if (!isUsageRecord(rawUsage)) return false;

  const baseInput = readUsageCounter(
    rawUsage,
    ['inputTokens', 'input_tokens'],
    true,
  );
  const cacheRead = readUsageCounter(
    rawUsage,
    ['cacheReadInputTokens', 'cache_read_input_tokens'],
    false,
  );
  const cacheCreation = readUsageCounter(
    rawUsage,
    ['cacheCreationInputTokens', 'cache_creation_input_tokens'],
    false,
  );
  const outputTokens = readUsageCounter(
    rawUsage,
    ['outputTokens', 'output_tokens'],
    true,
  );
  const valid =
    baseInput.valid &&
    cacheRead.valid &&
    cacheCreation.valid &&
    outputTokens.valid;
  const inputTokens = baseInput.value + cacheRead.value + cacheCreation.value;
  return (
    valid &&
    Number.isSafeInteger(inputTokens) &&
    inputTokens === 0 &&
    outputTokens.value === 0 &&
    readToolUses(rawUsage, observedToolUses) === 0
  );
}

function toErrorPayload(message: ClaudeErrorMessage): {
  code?: string;
  message: string;
  recoverable: boolean;
} {
  const nested =
    typeof message.error === 'object' && message.error !== null
      ? (message.error as Record<string, unknown>)
      : undefined;

  const code =
    asString(message.code) ??
    asString(nested?.code) ??
    asString((nested as { type?: unknown } | undefined)?.type);

  const text =
    asString(message.message) ??
    asString((nested as { message?: unknown } | undefined)?.message) ??
    'Claude Code SDK error';

  const recoverable =
    typeof message.recoverable === 'boolean'
      ? message.recoverable
      : typeof message.retryable === 'boolean'
        ? message.retryable
        : false;

  return {
    ...(code ? { code: ordinaryErrorCode(code, 'SDK_STREAM_ERROR') } : {}),
    message: text,
    recoverable,
  };
}

function loadSessionId(message: unknown): string | undefined {
  if (typeof message !== 'object' || message === null) return undefined;
  const candidate = message as {
    sessionId?: unknown;
    session_id?: unknown;
    session?: { id?: unknown };
  };

  return (
    asString(candidate.sessionId) ??
    asString(candidate.session_id) ??
    asString(candidate.session?.id)
  );
}

type AssistantContentEvent =
  | { type: 'text'; content: string }
  | { type: 'thinking'; summary: string }
  | {
      type: 'tool_use';
      toolUseId: string;
      toolName: string;
      input: Record<string, unknown>;
    }
  | {
      type: 'tool_result';
      toolUseId: string;
      toolName: string;
      status: 'success' | 'error' | 'denied';
      output: unknown;
      durationMs?: number;
    };

function parseAssistantContent(content: unknown): AssistantContentEvent[] {
  const events: AssistantContentEvent[] = [];

  if (!Array.isArray(content)) {
    return events;
  }

  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue;

    const textBlock = block as ClaudeTextBlock;
    if (textBlock.type === 'text' && typeof textBlock.text === 'string') {
      events.push({ type: 'text', content: textBlock.text });
      continue;
    }

    const toolUse = block as ClaudeToolUseBlock;
    if (toolUse.type === 'tool_use') {
      const toolName =
        asString(toolUse.name) ?? asString(toolUse.toolName) ?? 'unknown_tool';
      const toolUseId =
        asString(toolUse.id) ??
        asString(toolUse.toolUseId) ??
        generateSessionId();
      events.push({
        type: 'tool_use',
        toolUseId,
        toolName,
        input: asRecord(toolUse.input),
      });
      continue;
    }

    const toolResult = block as ClaudeToolResultBlock;
    if (toolResult.type === 'tool_result') {
      const statusText = asString(toolResult.status)?.toLowerCase();
      const isError =
        toolResult.isError === true ||
        toolResult.is_error === true ||
        statusText === 'error';

      events.push({
        type: 'tool_result',
        toolUseId:
          asString(toolResult.toolUseId) ??
          asString(toolResult.tool_use_id) ??
          asString(toolResult.id) ??
          generateSessionId(),
        toolName:
          asString(toolResult.name) ??
          asString(toolResult.toolName) ??
          'unknown_tool',
        status:
          statusText === 'denied' ? 'denied' : isError ? 'error' : 'success',
        output:
          toolResult.output ?? toolResult.result ?? toolResult.content ?? null,
        durationMs:
          typeof toolResult.durationMs === 'number'
            ? toolResult.durationMs
            : typeof toolResult.duration_ms === 'number'
              ? toolResult.duration_ms
              : undefined,
      });
      continue;
    }

    const thinking = block as ClaudeThinkingBlock;
    if (thinking.type === 'thinking') {
      const summary = asString(thinking.summary);
      if (summary) {
        events.push({ type: 'thinking', summary });
      }
      continue;
    }
  }

  return events;
}

function isObjectWithType(value: unknown): value is { type: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

export async function loadClaudeAgentSdk(): Promise<ClaudeAgentSdk> {
  const mod = await importClaudeSdk();

  if (typeof mod.query !== 'function') {
    throw new Error('@anthropic-ai/claude-agent-sdk does not export query()');
  }

  return {
    query: mod.query as ClaudeAgentSdk['query'],
    ...('resolveSettings' in mod && typeof mod.resolveSettings === 'function'
      ? {
          resolveSettings:
            mod.resolveSettings as ClaudeAgentSdk['resolveSettings'],
        }
      : {}),
  };
}

/** @internal */
export function checkClaudeRuntime(
  loadSdk: () => Promise<ClaudeAgentSdk> = loadClaudeAgentSdk,
  probeExecutable: () => ClaudeExecutableProbe = probeClaudeExecutable,
) {
  return assessSdk(
    SDK_TARGET,
    loadSdk,
    probeExecutable,
    loadSdk === loadClaudeAgentSdk,
  );
}

interface MappedClaudeOptions {
  queryOptions: Omit<ClaudeQueryOptions, 'prompt'>;
  cleanupAbort: () => void;
}

interface ClaudeEffortOptions {
  effort?: ClaudeSdkEffort;
  settings?: ClaudeSettings;
}

export function mapEffortToClaudeOptions(
  effort: ClaudeEffort | undefined,
): ClaudeEffortOptions {
  if (effort === undefined) return {};

  assertSupportedEffort(AGENT, effort);

  if (effort === 'ultracode') {
    return {
      effort: 'xhigh',
      settings: { ultracode: true },
    };
  }

  return {
    effort: effort === 'minimal' ? 'low' : effort,
  };
}

/** The literal `subagentModel` value naming the run's own model (DR-029). */
const INHERIT_SUBAGENT_MODEL = 'inherit';

/**
 * What the delegation directive names: the subagents' model, or `'inherit'`
 * for the agent's own, and their effort, omitted when the agent chooses.
 */
export interface SubagentDirectiveSelection {
  model: string;
  effort?: string;
}

/**
 * claude-code-61: the delegation directive an accepted `subagentModel`
 * contributes. A bare model string reads as `{ model }`.
 */
export function subagentDirective(
  selection: string | SubagentDirectiveSelection,
): string {
  const { model, effort } =
    typeof selection === 'string' ? { model: selection } : selection;
  const subject =
    model === INHERIT_SUBAGENT_MODEL
      ? 'Your subagents run on your own model'
      : `Your subagents run on ${model}`;
  const first =
    effort === undefined
      ? `${subject}; give each one the effort its task warrants.`
      : `${subject} at ${effort} effort.`;
  return `${first} ${delegationGuidance(model)}`;
}

/** claude-code-67: the one prompt every registered definition carries. */
const DELEGATE_PROMPT =
  'You are a delegate subagent. Complete exactly the task you are given, ' +
  'within the bounds it sets, using the tools available to you. Do not ' +
  'widen the task or change anything it does not ask for. When you finish, ' +
  'report precisely what you did and what you verified, and name anything ' +
  'you could not do or could not verify.';

function toClaudeSdkEffort(effort: ClaudeSubagentEffort): ClaudeSdkEffort {
  // claude-code-8's mapping; a subagent effort is never `ultracode`.
  return mapEffortToClaudeOptions(effort).effort as ClaudeSdkEffort;
}

/** claude-code-67: what a definition's description says it runs on. */
function runsOn(model: string, effort: ClaudeSdkEffort): string {
  const subject = model === INHERIT_SUBAGENT_MODEL ? 'your model' : model;
  return `${subject} at ${effort} effort`;
}

/**
 * claude-code-67: the effort `general-purpose` runs at where the agent
 * chooses: the level a session runs at when none is set.
 */
const CHOSEN_GENERAL_PURPOSE_EFFORT: ClaudeSdkEffort = 'medium';

const GENERAL_PURPOSE_DESCRIPTION =
  'General-purpose agent for research, code search and multi-step tasks';

/**
 * claude-code-67: the subagent definitions a query registers. A pinned
 * effort registers `delegate`; otherwise one `delegate-<effort>` per
 * distinct SDK effort, so the agent's choice of effort is a choice of
 * definition. Both replace the built-in `general-purpose` by name, the type
 * a call naming none runs as — at the pinned effort, or at `medium` with a
 * pointer to the delegates — so such a call never inherits the agent's
 * effort. `Explore` and `Plan` are left alone, since a replacement would
 * cost them their read-only tool restrictions and their own prompts.
 */
function claudeSubagentDefinitions(
  model: string,
  effort: ClaudeSubagentEffort | undefined,
): Record<string, ClaudeAgentDefinition> {
  const delegate = (sdkEffort: ClaudeSdkEffort): ClaudeAgentDefinition => ({
    description: `Runs on ${runsOn(model, sdkEffort)}.`,
    prompt: DELEGATE_PROMPT,
    model,
    effort: sdkEffort,
  });
  // No model: claude-code-60's environment binds it, as for any built-in.
  const generalPurpose = (
    sdkEffort: ClaudeSdkEffort,
    pointer: string,
  ): ClaudeAgentDefinition => ({
    description: `${GENERAL_PURPOSE_DESCRIPTION}, on ${runsOn(model, sdkEffort)}${pointer}.`,
    prompt: DELEGATE_PROMPT,
    effort: sdkEffort,
  });

  if (effort !== undefined) {
    const sdkEffort = toClaudeSdkEffort(effort);
    return {
      delegate: delegate(sdkEffort),
      'general-purpose': generalPurpose(sdkEffort, ''),
    };
  }

  const agents: Record<string, ClaudeAgentDefinition> = {};
  for (const value of subagentEffortValues(AGENT) ?? []) {
    const sdkEffort = toClaudeSdkEffort(value as ClaudeSubagentEffort);
    agents[`delegate-${sdkEffort}`] ??= delegate(sdkEffort);
  }
  agents['general-purpose'] = generalPurpose(
    CHOSEN_GENERAL_PURPOSE_EFFORT,
    '; start a delegate-<effort> subagent for another effort',
  );
  return agents;
}

/**
 * claude-code-62: compose the SDK `systemPrompt` from ordered parts, joined
 * by one blank line. A future caller-supplied prompt comes first; each
 * Cligent directive follows, so it is joined, never replaced. No part means
 * no `systemPrompt`, leaving the query exactly as it was before any part
 * existed. Unsnapshotted, so a changed or cleared part is phrased afresh on
 * the next request rather than replaying a recorded prompt.
 */
export function composeClaudeSystemPrompt(
  parts: readonly string[],
): ClaudeComposedSystemPrompt | undefined {
  if (parts.length === 0) return undefined;
  return { type: 'custom', prompt: parts.join('\n\n'), snapshot: false };
}

// claude-code-79: the structured user-question tool, which needs answers
// rather than a permission bit, so this adapter cannot serve it.
const STRUCTURED_QUESTION_TOOL = 'AskUserQuestion';

/**
 * claude-code-22: the caller's denylist, withholding the structured
 * user-question tool unless an explicit allowlist names it.
 */
function claudeDisallowedTools(
  options:
    | AgentOptions<ClaudeEffort, boolean, string, ClaudeSubagentEffort>
    | undefined,
): string[] | undefined {
  const denied = options?.disallowedTools;
  if (
    options?.allowedTools?.includes(STRUCTURED_QUESTION_TOOL) ||
    denied?.includes(STRUCTURED_QUESTION_TOOL)
  ) {
    return denied;
  }
  return [...(denied ?? []), STRUCTURED_QUESTION_TOOL];
}

/** The native tool that invokes skills (claude-code-85). */
const SKILL_TOOL = 'Skill';
/** The plugin manifest name the runtime prefixes to each run skill. */
const SKILL_PLUGIN_NAME = 'cligent';

/** A run's materialized skill plugin (claude-code-85). */
interface ClaudeSkillPlugin {
  /** The plugin root passed to the SDK, as created. */
  readonly root: string;
  /** The skill names materialized under the root's `skills` directory. */
  readonly names: readonly string[];
}

/**
 * claude-code-85: a run with skills keeps the `Skill` tool, and each run
 * skill's invocation, available, because an explicit tool restriction is
 * never weakened to admit it (engine-17). A denial covers a run skill when it
 * names the tool or is exactly `Skill(cligent:<name>)` or `Skill(cligent:*)`.
 */
function assertClaudeSkillTools(
  options:
    | AgentOptions<ClaudeEffort, boolean, string, ClaudeSubagentEffort>
    | undefined,
  names: readonly string[],
): void {
  const allowed = options?.allowedTools;
  const covering = new Set([
    SKILL_TOOL,
    `${SKILL_TOOL}(${SKILL_PLUGIN_NAME}:*)`,
    ...names.map((name) => `${SKILL_TOOL}(${SKILL_PLUGIN_NAME}:${name})`),
  ]);
  const denied = options?.disallowedTools?.find((entry) => covering.has(entry));
  let conflict: string | undefined;
  if (allowed !== undefined && allowed.length === 0) {
    conflict = 'an empty allowedTools';
  } else if (allowed !== undefined && !allowed.includes(SKILL_TOOL)) {
    conflict = `an allowedTools without ${SKILL_TOOL}`;
  } else if (denied !== undefined) {
    conflict = `the disallowedTools entry ${denied}`;
  }
  if (conflict !== undefined) {
    throw new CapabilityError(
      'tool-restriction',
      `ClaudeCodeAdapter cannot combine skills with ${conflict}: ` +
        `the ${SKILL_TOOL} tool must stay available to invoke run skills.`,
    );
  }
}

function isAgentTool(name: unknown): boolean {
  return name === 'Agent' || name === 'Task';
}

// The runtime reads a deny entry `Tool()` or `Tool(*)` as the bare `Tool`:
// each removes the whole tool.
function deniedTool(entry: string): string {
  return entry.replace(/\(\*?\)$/, '');
}

// A remote request can fall back to a local launch. Preserve isolation and
// every other argument, leaving the permission decision to the runtime.
const foregroundAgent: ClaudePreToolUse = async (input) => {
  const { tool_name, tool_input } = asRecord(input);
  if (!isAgentTool(tool_name)) return {};
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: { ...asRecord(tool_input), run_in_background: false },
    },
  };
};

export function mapAgentOptionsToClaudeQueryOptions(
  options:
    | AgentOptions<ClaudeEffort, boolean, string, ClaudeSubagentEffort>
    | undefined,
  skillPlugin?: ClaudeSkillPlugin,
): MappedClaudeOptions {
  const mcpServers = normalizeMcpServers(options?.mcpServers);
  assertClaudeMcpAllowlist(options, mcpServers);
  if (skillPlugin !== undefined) {
    assertClaudeSkillTools(options, skillPlugin.names);
  }
  const sdkMcpServers =
    mcpServers === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(mcpServers).map(([name, server]) => [
            name,
            server.type === 'stdio'
              ? {
                  type: 'stdio' as const,
                  command: server.command,
                  ...(server.args === undefined
                    ? {}
                    : { args: [...server.args] }),
                  ...(server.env === undefined
                    ? {}
                    : { env: { ...server.env } }),
                }
              : {
                  type: 'http' as const,
                  url: server.url,
                  ...(server.headers === undefined
                    ? {}
                    : { headers: { ...server.headers } }),
                },
          ]),
        );
  const mcpToolGrants = Object.keys(mcpServers ?? {}).map(
    (name) => `mcp__${name}__*`,
  );
  // claude-code-9 / claude-code-85: one grant per run skill follows the
  // entries the tool list and MCP servers select, so a headless run never
  // waits on a Skill permission ask.
  const skillGrants = (skillPlugin?.names ?? []).map(
    (name) => `${SKILL_TOOL}(${SKILL_PLUGIN_NAME}:${name})`,
  );
  const baseAllowedTools =
    mcpToolGrants.length > 0 ? mcpToolGrants : options?.allowedTools;
  const allowedTools =
    skillGrants.length > 0
      ? [...(baseAllowedTools ?? []), ...skillGrants]
      : baseAllowedTools;
  assertBuiltInFastModeOption(AGENT, options?.fastMode);
  assertUltracodeOption(AGENT, options?.ultracode);
  assertBuiltInSubagentModelOption(AGENT, options?.subagentModel);
  assertBuiltInSubagentEffortOption(
    AGENT,
    options?.subagentModel,
    options?.subagentEffort,
  );
  const permissionOptions = mapPermissionsToClaudeOptions(options?.permissions);
  const effortOptions = mapEffortToClaudeOptions(options?.effort);
  // claude-code-90: native skills off adds bundled skills to the flag
  // settings below and a parent policy and main-thread skill list.
  const nativeSkillsOff = prepareNativeSkills(AGENT, options?.nativeSkills);
  // claude-code-70: a run's MCP surface is the servers the query passes,
  // never the account's auto-fetched claude.ai connectors, whose
  // "connectors need authorizing" reminder otherwise reaches the transcript.
  // `strictMcpConfig` below removes the other ambient MCP sources.
  // claude-code-83: Claude Code adds none of its own attribution, so a
  // commit or pull request the agent makes carries only what it writes. The
  // object is `attribution: false` in the form runtimes that reject a
  // boolean there also accept.
  const settings: ClaudeSettings = {
    disableClaudeAiConnectors: true,
    attribution: { commit: '', pr: '', sessionUrl: false },
    ...effortOptions.settings,
    ...(options?.ultracode !== undefined
      ? { ultracode: options.ultracode }
      : {}),
    ...(options?.fastMode !== undefined ? { fastMode: options.fastMode } : {}),
    ...(nativeSkillsOff
      ? {
          disableBundledSkills: true,
          // The native CLI ships this skill in a default plugin, outside
          // disableBundledSkills. Child agents inherit the per-skill setting.
          skillOverrides: { 'plugin-authoring': 'off' },
        }
      : {}),
  };

  let cleanupAbort = () => {};
  let abortController: AbortController | undefined;

  if (options?.abortSignal) {
    abortController = new AbortController();
    const onAbort = () => abortController?.abort();

    if (options.abortSignal.aborted) {
      onAbort();
    } else {
      options.abortSignal.addEventListener('abort', onAbort, { once: true });
      cleanupAbort = () =>
        options.abortSignal?.removeEventListener('abort', onAbort);
    }
  }

  const env: Record<string, string | undefined> = { ...process.env };
  delete env.CLAUDECODE;

  // claude-code-99: a background report can arrive after the turn's result.
  // Auto mode can deny input changed after review, so disable background
  // tasks up front there. Other modes keep background commands available.
  const toolAvailable = (matches: (name: string) => boolean): boolean =>
    (options?.allowedTools === undefined ||
      options.allowedTools.some(matches)) &&
    !options?.disallowedTools?.some((entry) => matches(deniedTool(entry)));
  const agentAvailable = toolAvailable(isAgentTool);
  let hooks: ClaudeQueryOptions['hooks'];
  if (agentAvailable) {
    if (permissionOptions.permissionMode === 'auto') {
      settings.env = { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' };
    } else {
      hooks = {
        PreToolUse: [{ matcher: '^(Agent|Task)$', hooks: [foregroundAgent] }],
      };
    }
  }

  // claude-code-60 / claude-code-61 / claude-code-67: FORCE makes the model
  // bind every subagent, including built-in ones whose definitions pin a
  // model and any per-call `model` the agent passes; FORCE alone binds them
  // to the run's own model, so `inherit` clears any caller model. The
  // definitions carry the effort, and the directive is the final part.
  // Workflow starts subagents too, so either tool permits delegation.
  const allowsDelegation =
    agentAvailable || toolAvailable((name) => name === 'Workflow');
  const systemPromptParts: string[] = [];
  let agents: Record<string, ClaudeAgentDefinition> | undefined;
  const subagentModel = options?.subagentModel;
  if (subagentModel !== undefined && allowsDelegation) {
    if (subagentModel === INHERIT_SUBAGENT_MODEL) {
      delete env.CLAUDE_CODE_SUBAGENT_MODEL;
    } else {
      env.CLAUDE_CODE_SUBAGENT_MODEL = subagentModel;
    }
    env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE = '1';
    const subagentEffort = options?.subagentEffort;
    agents = claudeSubagentDefinitions(subagentModel, subagentEffort);
    // claude-code-109: the default effort of every subagent whose call and
    // definition name none. A query setting outranks the user's own settings,
    // which the process environment does not.
    if (subagentEffort !== undefined) {
      settings.env = {
        ...settings.env,
        CLAUDE_CODE_SUBAGENT_EFFORT: toClaudeSdkEffort(subagentEffort),
      };
    }
    systemPromptParts.push(
      subagentDirective({
        model: subagentModel,
        ...(subagentEffort !== undefined
          ? { effort: toClaudeSdkEffort(subagentEffort) }
          : {}),
      }),
    );
  }
  const systemPrompt = composeClaudeSystemPrompt(systemPromptParts);

  const toolFreeIsolation = options?.allowedTools?.length === 0;

  return {
    queryOptions: {
      extraArgs: { 'replay-user-messages': null },
      cwd: options?.cwd,
      model: options?.model,
      maxTurns: options?.maxTurns,
      maxBudgetUsd: options?.maxBudgetUsd,
      resume: options?.resume || undefined,
      tools:
        options?.allowedTools !== undefined
          ? [...options.allowedTools]
          : undefined,
      allowedTools,
      disallowedTools: claudeDisallowedTools(options),
      settingSources: toolFreeIsolation ? [] : undefined,
      strictMcpConfig: true,
      ...(sdkMcpServers === undefined ? {} : { mcpServers: sdkMcpServers }),
      // claude-code-85: skipping the plugin's MCP discovery keeps
      // claude-code-70's confinement.
      ...(skillPlugin === undefined
        ? {}
        : {
            plugins: [
              {
                type: 'local' as const,
                path: skillPlugin.root,
                skipMcpDiscovery: true,
              },
            ],
          }),
      // claude-code-90: the parent policy drops the project, user, and
      // synced skill directories in every thread; the SDK skill list filters
      // the main thread to the run's own skills.
      ...(nativeSkillsOff
        ? {
            managedSettings: { strictPluginOnlyCustomization: ['skills'] },
            skills: (skillPlugin?.names ?? []).map(
              (name) => `${SKILL_PLUGIN_NAME}:${name}`,
            ),
          }
        : {}),
      permissionMode: permissionOptions.permissionMode,
      allowDangerouslySkipPermissions:
        permissionOptions.allowDangerouslySkipPermissions,
      canUseTool: permissionOptions.canUseTool,
      abortController,
      env,
      ...effortOptions,
      settings,
      ...(hooks !== undefined ? { hooks } : {}),
      ...(systemPrompt !== undefined ? { systemPrompt } : {}),
      ...(agents !== undefined ? { agents } : {}),
    },
    cleanupAbort,
  };
}

function assertClaudeMcpAllowlist(
  options:
    | AgentOptions<ClaudeEffort, boolean, string, ClaudeSubagentEffort>
    | undefined,
  mcpServers: McpServers | undefined,
): void {
  if (
    options?.allowedTools !== undefined &&
    (options.browser === true || Object.keys(mcpServers ?? {}).length > 0)
  ) {
    throw new CapabilityError(
      'tool-restriction',
      'ClaudeCodeAdapter cannot combine allowedTools with nonempty mcpServers or browser: true; ' +
        'the SDK cannot enforce the portable allowlist on explicit MCP tools. Use disallowedTools to deny selected tools.',
    );
  }
}

/** A materialized skill plugin with its root as the filesystem resolves it. */
interface MaterializedClaudeSkillPlugin extends ClaudeSkillPlugin {
  readonly realRoot: string;
}

/** The manifest whose name the runtime prefixes to each skill (claude-code-85). */
const SKILL_PLUGIN_MANIFEST = JSON.stringify({ name: SKILL_PLUGIN_NAME });

/**
 * claude-code-85: a new private temporary plugin root holding the manifest
 * and a `skills` directory materialized under skills-3, its temporary-name
 * writes staged in `.staging`, beside rather than under the scanned
 * `skills`. `onCreated` learns the root as soon as it exists, so a failed or
 * cancelled materialization can still be removed.
 */
async function createClaudeSkillPlugin(
  skills: readonly PreparedSkill[],
  signal: AbortSignal | undefined,
  onCreated: (root: string) => void,
): Promise<MaterializedClaudeSkillPlugin> {
  const root = await mkdtemp(join(tmpdir(), 'cligent-claude-skills-'));
  onCreated(root);
  await mkdir(join(root, '.claude-plugin'));
  await writeFile(
    join(root, '.claude-plugin', 'plugin.json'),
    SKILL_PLUGIN_MANIFEST,
  );
  await materializeSkills(skills, {
    root: join(root, 'skills'),
    staging: join(root, '.staging'),
    signal,
  });
  return {
    root,
    realRoot: await realpath(root),
    names: skills.map((skill) => skill.name),
  };
}

/**
 * claude-code-89 / skills-4: remove a plugin root no SDK query used before
 * the rejection leaves the adapter, appending each unremoved path to the
 * rejection's message unless the caller signal fired.
 */
async function withSkillRootRemoved(
  error: unknown,
  root: string | undefined,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  if (root === undefined) return error;
  const failures = await removeCarrierPaths([root]);
  if (failures.length === 0 || signal?.aborted) return error;
  const detail = `; skill carrier cleanup failed: ${formatRemovalFailures(failures)}`;
  if (error instanceof Error) {
    error.message += detail;
    return error;
  }
  return new Error(`${String(error)}${detail}`);
}

/**
 * claude-code-86: the first initialization's evidence that the run's plugin
 * and skills did not load, or `undefined` where it shows none, because
 * omitted evidence does not establish failure.
 */
async function claudeSkillPluginFailure(
  system: ClaudeSystemMessage,
  plugin: MaterializedClaudeSkillPlugin,
  cwd: string,
): Promise<string | undefined> {
  const resolvesToRoot = async (value: unknown): Promise<boolean> => {
    const path = asString(value);
    if (path === undefined) return false;
    const absolute = resolve(cwd, path);
    if (absolute === plugin.root || absolute === plugin.realRoot) return true;
    try {
      return (await realpath(absolute)) === plugin.realRoot;
    } catch {
      return false;
    }
  };
  const problems: string[] = [];
  // A present member that is not an array holds no matching entry.
  if (system.plugins !== undefined) {
    let listed = false;
    for (const entry of Array.isArray(system.plugins) ? system.plugins : []) {
      if (await resolvesToRoot(asRecord(entry).path)) {
        listed = true;
        break;
      }
    }
    if (!listed) problems.push('no loaded plugin has that path');
  }
  if (Array.isArray(system.plugin_errors)) {
    for (const entry of system.plugin_errors) {
      const record = asRecord(entry);
      const message = asString(record.message) ?? '';
      if (
        (await resolvesToRoot(record.path)) ||
        message.includes(plugin.root) ||
        message.includes(plugin.realRoot)
      ) {
        const type = asString(record.type);
        problems.push(
          `plugin error${type !== undefined ? ` ${type}` : ''}: ${message}`,
        );
      }
    }
  }
  if (system.skills !== undefined) {
    const listed = new Set(asStringArray(system.skills));
    const missing = plugin.names
      .map((name) => `${SKILL_PLUGIN_NAME}:${name}`)
      .filter((name) => !listed.has(name));
    if (missing.length > 0) {
      problems.push(`missing skills ${missing.join(', ')}`);
    }
  }
  if (problems.length === 0) return undefined;
  return (
    `Claude skills plugin ${plugin.root} did not load: ${problems.join('; ')}. ` +
    'Check the skill directories and native plugin policy before retrying.'
  );
}

// claude-code-102/103: a task finishing and its report reaching Claude
// are different events. Only the latter can establish an answer.
const WORKFLOW_WAIT_MS = 60 * 60 * 1000;

class ClaudeWorkflows {
  readonly toolUses = new Set<string>();
  private readonly registered = new Set<string>();
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();
  private idle?: ReturnType<typeof setTimeout>;
  private betweenTurns = false;
  hadProvisional = false;

  constructor(private readonly timeout: () => void) {}

  get launched(): boolean {
    return this.registered.size > 0;
  }

  resume(): void {
    this.betweenTurns = false;
    clearTimeout(this.idle);
    this.idle = undefined;
  }

  notice(message: Record<string, unknown>): void {
    const id = asString(message.run_id);
    if (!id) return;
    if (
      message.subtype === 'task_started' &&
      message.task_type === 'local_workflow' &&
      typeof message.tool_use_id === 'string' &&
      this.toolUses.has(message.tool_use_id) &&
      !this.registered.has(id)
    ) {
      this.resume();
      this.registered.add(id);
      this.pending.set(id, setTimeout(this.timeout, WORKFLOW_WAIT_MS));
    } else if (
      message.subtype === 'task_notification' &&
      message.status === 'stopped' &&
      this.release(id)
    ) {
      this.checkIdle();
    }
  }

  private release(id: string): boolean {
    clearTimeout(this.pending.get(id));
    return this.pending.delete(id);
  }

  deliver(origin: unknown): boolean {
    const { kind, runId } = asRecord(origin);
    return (
      kind === 'task-notification' &&
      typeof runId === 'string' &&
      this.release(runId)
    );
  }

  provisional(acknowledgement: boolean): boolean {
    if (!this.launched || (this.pending.size === 0 && !acknowledgement)) {
      return false;
    }
    this.hadProvisional = true;
    this.betweenTurns = true;
    this.checkIdle();
    return true;
  }

  private checkIdle(): void {
    if (this.betweenTurns && this.pending.size === 0) {
      this.idle ??= setTimeout(this.timeout, WORKFLOW_WAIT_MS);
    }
  }

  dispose(): void {
    clearTimeout(this.idle);
    for (const timer of this.pending.values()) clearTimeout(timer);
  }
}

// Query.return() initiates SDK cleanup even with an outstanding next().
// The iterator's own return() would queue behind that read.
type ClaudeQuery = AsyncIterable<unknown> &
  Pick<AsyncIterator<unknown>, 'return'>;

async function settleClaudeQuery(
  query?: ClaudeQuery,
  iterator?: AsyncIterator<unknown>,
): Promise<void> {
  try {
    if (query?.return) await query.return(undefined);
    else await iterator?.return?.(undefined);
  } catch {
    // Settlement, not its outcome, is what skill removal waits for.
  }
}

export class ClaudeCodeAdapter implements AgentAdapter<
  ClaudeEffort,
  boolean,
  string,
  ClaudeSubagentEffort
> {
  readonly agent = AGENT;

  private readonly loadSdk: () => Promise<ClaudeAgentSdk>;
  private readonly probeExecutable: () => ClaudeExecutableProbe;

  constructor(deps: ClaudeAdapterDeps = {}) {
    this.loadSdk = deps.loadSdk ?? loadClaudeAgentSdk;
    this.probeExecutable =
      deps.probeExecutable ??
      (deps.loadSdk === undefined
        ? () => probeClaudeExecutable()
        : () => INJECTED_SDK_EXECUTABLE);
  }

  /** claude-code-13: the SDK loads and the native binary it spawns is
   * installed. An importable SDK whose optional platform package npm
   * dropped is not available, since its first run fails on "executable not
   * found". */
  getCapabilities(options?: Parameters<ClaudeCodeAdapter['run']>[1]) {
    return describeCapabilities(
      AGENT,
      async () => {
        assertClaudeMcpAllowlist(
          { ...options, browser: true },
          normalizeMcpServers(options?.mcpServers),
        );
        const mapped = mapAgentOptionsToClaudeQueryOptions(options);
        mapped.cleanupAbort();
      },
      options,
    );
  }

  async isAvailable(): Promise<boolean> {
    return (await checkClaudeRuntime(this.loadSdk, this.probeExecutable)).ok;
  }

  async *run(
    prompt: string,
    options?: AgentOptions<ClaudeEffort, boolean, string, ClaudeSubagentEffort>,
  ): AsyncGenerator<AgentEvent, void, void> {
    yield* withMcpResources(options, (scoped) =>
      this.runWithMcpResources(prompt, scoped),
    );
  }

  private async *runWithMcpResources(
    prompt: string,
    options?: AgentOptions<ClaudeEffort, boolean, string, ClaudeSubagentEffort>,
  ): AsyncGenerator<AgentEvent, void, void> {
    const attachmentPreparationStart = Date.now();
    const content: ClaudeUserMessage['message']['content'] = [
      { type: 'text', text: prompt },
    ];
    let mcpServers: McpServers | undefined;
    let skillPlugin: MaterializedClaudeSkillPlugin | undefined;
    // Set as soon as the plugin root exists (claude-code-89).
    let skillRoot: string | undefined;
    try {
      options?.abortSignal?.throwIfAborted();
      mcpServers = normalizeMcpServers(options?.mcpServers);
      assertClaudeMcpAllowlist(options, mcpServers);
      // skills-2 / claude-code-85: the whole list and the tool lists that
      // must keep the Skill tool are settled before browser preparation.
      const skills = await prepareSkills(
        AGENT,
        options?.skills,
        options?.cwd,
        options?.abortSignal,
      );
      if (skills.length > 0) {
        assertClaudeSkillTools(
          options,
          skills.map((skill) => skill.name),
        );
      }
      // skills-10 / claude-code-90: settled before browser preparation.
      prepareNativeSkills(AGENT, options?.nativeSkills);
      const attachments = await prepareAttachments(
        AGENT,
        options?.attachments,
        options?.cwd,
        options?.abortSignal,
      );
      // Read before constructing the SDK iterable: a generator read failure
      // is otherwise masked by the SDK as "aborted by user".
      for (const attachment of attachments) {
        const data = (
          await readAttachment(attachment, options?.abortSignal)
        ).toString('base64');
        if (attachment.mimeType === 'application/pdf') {
          content.push({
            type: 'document',
            source: { type: 'base64', media_type: 'application/pdf', data },
          });
        } else {
          content.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: attachment.mimeType as
                'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp',
              data,
            },
          });
        }
      }
      mcpServers = await prepareMcpServers({ ...options, mcpServers });
      if (skills.length > 0) {
        skillPlugin = await createClaudeSkillPlugin(
          skills,
          options?.abortSignal,
          (root) => {
            skillRoot = root;
          },
        );
      }
      options?.abortSignal?.throwIfAborted();
    } catch (error) {
      if (!options?.abortSignal?.aborted) {
        throw await withSkillRootRemoved(
          error,
          skillRoot,
          options?.abortSignal,
        );
      }
      // claude-code-89: no SDK query used the root; the caller signal fired,
      // so a removal failure is suppressed (skills-4).
      if (skillRoot !== undefined) await removeCarrierPaths([skillRoot]);
      const sessionId = options.resume || generateSessionId();
      yield createEvent(
        'done',
        AGENT,
        {
          status: 'interrupted',
          ...doneResumeTokenPayload(
            'interrupted',
            false,
            sessionId,
            options.resume,
          ),
          usage: { ...DEFAULT_DONE_USAGE },
          durationMs: Date.now() - attachmentPreparationStart,
        },
        sessionId,
      );
      return;
    }
    let sdk: ClaudeAgentSdk;
    let executablePath: string | undefined;
    let mapped: MappedClaudeOptions;
    try {
      ({ sdk, executable: executablePath } = requireRuntime(
        await checkClaudeRuntime(this.loadSdk, this.probeExecutable),
      ));
      if (this.loadSdk === loadClaudeAgentSdk) {
        assertRuntimeSupported(SDK_TARGET);
      }
      mapped = mapAgentOptionsToClaudeQueryOptions(
        { ...options, browser: false, mcpServers },
        skillPlugin,
      );
    } catch (error) {
      throw await withSkillRootRemoved(error, skillRoot, options?.abortSignal);
    }

    const inboundResume = options?.resume || undefined;
    let sessionId = inboundResume ?? generateSessionId();
    let resumableSessionIdKnown = false;
    const { queryOptions, cleanupAbort } = mapped;
    const explicitPath = explicitClaudeExecutablePath(executablePath);
    if (explicitPath !== undefined)
      queryOptions.pathToClaudeCodeExecutable = explicitPath;
    if (!inboundResume) {
      // The SDK forwards this typed option to `claude --session-id`. It gives
      // fresh runs a stable id once Claude persists the conversation, but an
      // init-only abort is not resumable yet.
      queryOptions.sessionId = sessionId;
      // claude-code-81: an explicit non-sensitive title avoids asking the
      // native CLI to infer a label on a model other than the selected one.
      queryOptions.title = `Cligent ${sessionId}`;
    }

    let providerReady = false;
    let resolveProviderReady!: (ready: boolean) => void;
    const providerInitialization = new Promise<boolean>((resolve) => {
      resolveProviderReady = resolve;
    });
    const awaitProviderInitialization = async (
      nativeSignal?: AbortSignal,
    ): Promise<boolean> => {
      if (providerReady) return true;
      const signals = [nativeSignal, options?.abortSignal].filter(
        (signal): signal is AbortSignal => signal !== undefined,
      );
      if (signals.some((signal) => signal.aborted)) return false;
      let cancel!: () => void;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cancelled = new Promise<boolean>((resolve) => {
        cancel = () => resolve(false);
        for (const signal of signals)
          signal.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(cancel, 600_000);
        timer.unref?.();
      });
      try {
        return await Promise.race([providerInitialization, cancelled]);
      } finally {
        clearTimeout(timer);
        for (const signal of signals)
          signal.removeEventListener('abort', cancel);
      }
    };
    const approvalEvents = new ApprovalEventStream();
    const approvals = new ApprovalController({
      agent: AGENT,
      handler: options?.approvalHandler,
      signal: options?.abortSignal,
      emit: approvalEvents.emit,
    });
    if (options?.approvalHandler) {
      queryOptions.abortController ??= new AbortController();
      const basePermission = queryOptions.canUseTool;
      const policy = normalizePermissionPolicy(options.permissions);
      queryOptions.canUseTool = async (toolName, input, context) => {
        // This structured interaction requires answers, not a permission bit.
        if (toolName === STRUCTURED_QUESTION_TOOL) {
          return {
            behavior: 'deny',
            message:
              'Structured user questions are not supported by the tool approval handler.',
          };
        }
        const capability = identifyCapability(toolName);
        if (basePermission && capability && policy[capability] !== 'ask') {
          return basePermission(toolName, input, context);
        }
        if (
          !context?.toolUseID ||
          !(await awaitProviderInitialization(context.signal))
        ) {
          return {
            behavior: 'deny',
            message: 'The native session was unavailable for host approval.',
          };
        }
        // Explicit grants and native policy resolve before canUseTool. Any
        // remaining callback is an ask, including unknown future tool names.
        const { signal: nativeSignal, toolUseID, ...details } = context;
        const decision = await approvals.request(
          {
            sessionId,
            toolUseId: toolUseID,
            toolName,
            input,
            details,
            ...(context.decisionReason || context.blockedPath
              ? {
                  reason: [
                    context.decisionReason,
                    context.blockedPath
                      ? `Blocked path: ${context.blockedPath}`
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join('\n'),
                }
              : {}),
            choices: ['allow_once', 'deny'],
          },
          nativeSignal,
        );
        return decision === 'allow_once'
          ? { behavior: 'allow', updatedInput: input }
          : {
              behavior: 'deny',
              message:
                'The host declined this tool request or its approval expired.',
            };
      };
    }

    const startTime = Date.now();
    let initYielded = false;
    // True once this call's stream has produced any model-turn output event
    // (text, text_delta, thinking, tool_use, tool_result). Those are exactly
    // the events the adapter derives from assistant messages, tool-result
    // user messages, and stream deltas — the submitted turn doing work — and what downstream
    // consumers capture to synthesize a final text. `init` stays excluded
    // because the system handshake precedes every turn (including the
    // resume-repair no-op), and `error` events are diagnostics rather than
    // turn output. Guards the internal-no-op result skip below: once real
    // activity has streamed, an empty zero-usage result is a legitimate
    // terminal and must not be swallowed.
    let submittedTurnActivity = false;
    const failureEvidence = new ClaudeFailureEvidence();
    const observedToolUseIds = new Set<string>();
    const toolNames = new Map<string, string>();
    // Keep stdin open after the one submitted message. Closing it at the
    // launch turn lets the CLI kill workflows or wait for unrelated tasks.
    let releaseInput!: () => void;
    const inputClosed = new Promise<void>((resolve) => {
      releaseInput = resolve;
    });
    async function* input(): ClaudePrompt {
      yield {
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content },
      };
      await inputClosed;
    }

    let query: ClaudeQuery | undefined;
    let iterator: AsyncIterator<unknown> | undefined;
    let settlement: Promise<void> | undefined;
    let timedOut = false;
    const signal = queryOptions.abortController?.signal;
    const workflows = new ClaudeWorkflows(() => {
      timedOut = true;
      close();
    });
    function close(): void {
      if (settlement) return;
      signal?.removeEventListener('abort', close);
      workflows.dispose();
      approvalEvents.stop();
      approvals.close();
      releaseInput();
      settlement = settleClaudeQuery(query, iterator);
    }

    function* terminal(
      payload: DonePayload,
      diagnostic?: ErrorPayload,
    ): Generator<AgentEvent> {
      close();
      yield* approvalEvents.drain();
      if (diagnostic && !options?.abortSignal?.aborted) {
        yield createEvent('error', AGENT, diagnostic, sessionId);
      }
      // The host can cancel while consuming a final audit or diagnostic.
      if (options?.abortSignal?.aborted) {
        payload = {
          status: 'interrupted',
          ...doneResumeTokenPayload(
            'interrupted',
            resumableSessionIdKnown,
            sessionId,
            inboundResume,
          ),
          usage: { toolUses: observedToolUseIds.size },
          durationMs: Date.now() - startTime,
        };
      }
      yield createEvent('done', AGENT, payload, sessionId);
    }

    function failure(code: string, message: string) {
      return terminal(
        {
          status: 'error',
          usage: { toolUses: observedToolUseIds.size },
          durationMs: Date.now() - startTime,
        },
        { code, message, recoverable: false },
      );
    }

    try {
      query = sdk.query({ prompt: input(), options: queryOptions });
      iterator = query[Symbol.asyncIterator]();
      if (signal?.aborted) close();
      else signal?.addEventListener('abort', close, { once: true });
      for await (const item of approvalEvents.merge(iterator)) {
        if ('event' in item) {
          yield item.event;
          continue;
        }
        // Cancellation can win the handoff from the merged iterator.
        if (settlement) break;
        const message = item.message;
        const messageType = isObjectWithType(message)
          ? message.type
          : undefined;
        const loadedId = loadSessionId(message);
        if (loadedId) {
          sessionId = loadedId;
        }
        if (messageType && messageType !== 'system') {
          resumableSessionIdKnown = true;
        }

        if (!messageType) {
          continue;
        }

        failureEvidence.observe(message, sessionId);
        if (messageType === 'system') {
          // Claude Code emits `system` for many run-time notices — hook
          // lifecycle, compaction boundaries, retries, thinking-token and
          // status updates — and only the handshake, `subtype: 'init'`,
          // carries the tool surface. Notices arrive both before and after
          // it (SessionStart hook events precede it), so the handshake is
          // identified by its subtype, never by its position.
          workflows.notice(asRecord(message));
          const system = message as ClaudeSystemMessage;
          const subtype = asString(system.subtype);
          if ((subtype !== undefined && subtype !== 'init') || initYielded) {
            continue;
          }
          providerReady = true;
          resolveProviderReady(true);
          const fastMode = readFastModeObservation(system);
          const reportedModel = asString(system.model);
          const initCwd = asString(system.cwd) ?? options?.cwd ?? process.cwd();
          yield createEvent(
            'init',
            AGENT,
            {
              model: reportedModel ?? options?.model ?? 'unknown',
              ...(reportedModel !== undefined ? { reportedModel } : {}),
              cwd: initCwd,
              tools: asStringArray(system.tools),
              ...(fastMode !== undefined ? { fastMode } : {}),
            },
            sessionId,
          );
          initYielded = true;
          if (mcpServers && Array.isArray(system.mcp_servers)) {
            // Native cached clients report pending while connecting in the
            // background; only definitive unavailability ends the run here.
            for (const entry of system.mcp_servers) {
              const server = asRecord(entry);
              const name = asString(server.name);
              const status = asString(server.status);
              if (
                name &&
                Object.hasOwn(mcpServers, name) &&
                (status === 'failed' ||
                  status === 'needs-auth' ||
                  status === 'disabled')
              ) {
                throw new Error(
                  `Claude MCP server "${name}" is unavailable (${status}). ` +
                    'Check its command or endpoint, authentication, and native policy before retrying.',
                );
              }
            }
          }
          if (skillPlugin !== undefined) {
            const failure = await claudeSkillPluginFailure(
              system,
              skillPlugin,
              initCwd,
            );
            if (failure !== undefined) throw new Error(failure);
          }
          continue;
        }

        if (messageType === 'assistant') {
          const assistant = message as ClaudeAssistantMessage;
          const main = assistant.parent_tool_use_id === null;
          if (main) workflows.resume();
          const textFromField = asString(assistant.text);
          if (textFromField) {
            submittedTurnActivity = true;
            yield createEvent(
              'text',
              AGENT,
              { content: textFromField },
              sessionId,
            );
          }

          const delta = asString(assistant.delta);
          if (delta) {
            submittedTurnActivity = true;
            yield createEvent('text_delta', AGENT, { delta }, sessionId);
          }

          const contentEvents = parseAssistantContent(
            assistant.content ?? assistant.message?.content,
          );
          if (contentEvents.length > 0) {
            // Every parsed content entry yields one text / thinking /
            // tool_use / tool_result event below.
            submittedTurnActivity = true;
          }

          for (const contentEvent of contentEvents) {
            if (contentEvent.type === 'text') {
              yield createEvent(
                'text',
                AGENT,
                { content: contentEvent.content },
                sessionId,
              );
              continue;
            }

            if (contentEvent.type === 'thinking') {
              yield createEvent(
                'thinking',
                AGENT,
                { summary: contentEvent.summary },
                sessionId,
              );
              continue;
            }

            if (contentEvent.type === 'tool_use') {
              if (main && contentEvent.toolName === 'Workflow') {
                workflows.toolUses.add(contentEvent.toolUseId);
              }
              observedToolUseIds.add(contentEvent.toolUseId);
              toolNames.set(contentEvent.toolUseId, contentEvent.toolName);
              yield createEvent(
                'tool_use',
                AGENT,
                {
                  toolName: contentEvent.toolName,
                  toolUseId: contentEvent.toolUseId,
                  input: contentEvent.input,
                },
                sessionId,
              );
              continue;
            }

            if (contentEvent.type === 'tool_result') {
              yield createEvent(
                'tool_result',
                AGENT,
                {
                  toolName:
                    toolNames.get(contentEvent.toolUseId) ??
                    contentEvent.toolName,
                  toolUseId: contentEvent.toolUseId,
                  status: contentEvent.status,
                  output: contentEvent.output,
                  durationMs: contentEvent.durationMs,
                },
                sessionId,
              );
              for (const media of mediaFromMcpContent(
                contentEvent.output,
                contentEvent.toolUseId,
              )) {
                yield createEvent('media', AGENT, media, sessionId);
              }
              continue;
            }
          }

          continue;
        }

        if (messageType === 'user') {
          const user = message as {
            isReplay?: boolean;
            origin?: unknown;
            message?: { content?: unknown };
          };
          if (user.isReplay === true) {
            if (workflows.deliver(user.origin)) workflows.resume();
            continue;
          }
          if (!Array.isArray(user.message?.content)) {
            continue;
          }
          // Tool execution results are user messages in the real SDK, not
          // assistant messages. Do not echo ordinary user text or attachments.
          const results = parseAssistantContent(
            user.message.content.filter(
              (block: unknown) =>
                isObjectWithType(block) && block.type === 'tool_result',
            ),
          );
          for (const result of results) {
            if (result.type !== 'tool_result') continue;
            submittedTurnActivity = true;
            yield createEvent(
              'tool_result',
              AGENT,
              {
                toolName: toolNames.get(result.toolUseId) ?? result.toolName,
                toolUseId: result.toolUseId,
                status: result.status,
                output: result.output,
                durationMs: result.durationMs,
              },
              sessionId,
            );
            for (const media of mediaFromMcpContent(
              result.output,
              result.toolUseId,
            )) {
              yield createEvent('media', AGENT, media, sessionId);
            }
          }
          continue;
        }

        if (
          messageType === 'stream' ||
          messageType === 'stream_event' ||
          messageType === 'delta'
        ) {
          const delta =
            asString((message as { delta?: unknown; text?: unknown }).delta) ??
            asString((message as { delta?: unknown; text?: unknown }).text);

          if (delta) {
            submittedTurnActivity = true;
            yield createEvent('text_delta', AGENT, { delta }, sessionId);
          }
          continue;
        }

        if (messageType === 'result') {
          const result = message as ClaudeResultMessage;
          const { status, errorText } = classifyResultMessage(result);
          const resultText = asString(result.result);
          // claude-code-28's no-op signature is a property of the main-loop
          // result message, not of the run's total accounting: the repair
          // turn reports zero main-loop tokens while the run as a whole may
          // already have spent some. Detect it on the narrow counters so the
          // whole-run aggregates cannot suppress the skip.
          // Resuming a session whose previous turn ended with a dangling tool
          // call makes Claude Code first run an internal continuation-repair
          // no-op turn and emit a result message for it — success-classified,
          // no result text, zero token/tool usage — before the submitted turn
          // produces anything. Skip exactly that: the shape alone is not
          // enough, so the skip additionally requires (i) this call resumed a
          // session (`inboundResume` — a fresh run cannot carry the repair
          // turn, and its empty zero-usage success is a genuine, if empty,
          // terminal) and (ii) no submitted-turn output has streamed yet
          // (`submittedTurnActivity` — once text/thinking/tool events have
          // been yielded, an empty result is the real turn's terminal and
          // downstream legitimately derives the final text from the captured
          // events). When the skip applies and the stream then ends with no
          // further result, the MISSING_RESULT path below classifies the
          // abandoned turn as an error.
          const isInternalNoOpResult =
            inboundResume !== undefined &&
            !submittedTurnActivity &&
            status === 'success' &&
            errorText === undefined &&
            resultText === undefined &&
            isZeroMainLoopUsage(result.usage, observedToolUseIds.size);
          workflows.deliver(result.origin);
          if (
            isInternalNoOpResult ||
            (status === 'success' &&
              workflows.provisional(result.num_turns === 0 && !resultText))
          ) {
            failureEvidence.reset();
            continue;
          }

          // Only modelUsage covers every request caused by the invocation,
          // including subagents and internal inference. Main-loop `usage`
          // remains useful for the claude-code-28 no-op signature, but must
          // never be presented as whole-run accounting.
          const cost = buildUsageCost(
            asNumber(result.total_cost_usd) ?? asNumber(result.totalCostUsd),
            'agent-estimate',
          );
          const folded = foldModelUsage(result.modelUsage);
          const tokens = folded
            ? buildTokenUsageReport('complete', folded.totals, folded.records)
            : undefined;
          const usage: DonePayload['usage'] = {
            toolUses: observedToolUseIds.size,
            ...(tokens ? { tokens } : {}),
            ...(cost ? { cost } : {}),
          };
          const fastMode = readTerminalFastModeObservation(result);
          const durationMs = workflows.hadProvisional
            ? Date.now() - startTime
            : typeof result.durationMs === 'number'
              ? result.durationMs
              : typeof result.duration_ms === 'number'
                ? result.duration_ms
                : Date.now() - startTime;

          const outsideFailure =
            status === 'error'
              ? failureEvidence.failure(result, sessionId)
              : undefined;
          const outsideFailurePayload = outsideFailure
            ? { outsideFailure }
            : {};
          const diagnostic =
            status === 'error' && errorText
              ? {
                  code:
                    ordinaryErrorCode(
                      asString(result.subtype),
                      'CLAUDE_CODE_RESULT_ERROR',
                    ) ?? 'CLAUDE_CODE_RESULT_ERROR',
                  message: errorText,
                  recoverable: false,
                  ...outsideFailurePayload,
                }
              : undefined;
          yield* terminal(
            {
              status,
              result: resultText ?? errorText,
              ...doneResumeTokenPayload(
                status,
                resumableSessionIdKnown,
                sessionId,
                inboundResume,
              ),
              usage,
              durationMs,
              ...(fastMode !== undefined ? { fastMode } : {}),
              ...outsideFailurePayload,
            },
            diagnostic,
          );
          return;
        }

        if (messageType === 'error') {
          const errorMessage = message as ClaudeErrorMessage;
          yield createEvent(
            'error',
            AGENT,
            toErrorPayload(errorMessage),
            sessionId,
          );
        }
      }

      if (timedOut) {
        yield* failure(
          'WORKFLOW_TIMEOUT',
          'Claude Code Workflow wait timed out after 60 minutes',
        );
      } else {
        yield* failure(
          'MISSING_RESULT',
          workflows.launched
            ? 'Claude Code SDK stream ended before the Workflow answer'
            : 'Protocol violation: Claude Code SDK stream ended without a result message',
        );
      }
    } catch (error) {
      yield* failure(
        'SDK_STREAM_ERROR',
        error instanceof Error
          ? error.message
          : 'Claude Code adapter failed during stream',
      );
    } finally {
      resolveProviderReady(false);
      close();
      cleanupAbort();
      if (skillRoot !== undefined) {
        // claude-code-89: keep the plugin until the native query settles.
        await settlement;
        await removeCarrierPaths([skillRoot]);
      }
    }
  }
}
