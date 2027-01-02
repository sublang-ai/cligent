// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { Effort } from './effort.js';
import type { DefaultSubagentEffort } from './subagent-model.js';
import type { McpServers } from './mcp.js';

import type { Attachment } from './attachments.js';

export type {
  ClaudeEffort,
  CodexEffort,
  Effort,
  OpenCodeEffort,
  PortableEffort,
} from './effort.js';

export type AgentEventType =
  | 'init'
  | 'text'
  | 'text_delta'
  | 'media'
  | 'tool_use'
  | 'tool_result'
  | 'thinking'
  | 'error'
  | 'permission_request'
  | 'approval_request'
  | 'approval_response'
  | 'done';

export type AgentType =
  'claude-code' | 'codex' | 'opencode' | (string & {});

export interface BaseEvent {
  type: AgentEventType | (string & {});
  agent: AgentType;
  timestamp: number;
  sessionId: string;
  metadata?: Record<string, unknown>;
}

export type FastModeState = 'off' | 'cooldown' | 'on';

export type FastModeDisabledReason =
  | 'free'
  | 'preference'
  | 'extra_usage_disabled'
  | 'network_error'
  | 'unknown'
  | 'not_first_party'
  | 'disabled_by_env'
  | 'model_not_allowed'
  | 'sdk_opt_in_required'
  | 'pending';

export type FastModeResponseSpeed = 'standard' | 'fast';

export interface FastModeObservation<RS extends FastModeResponseSpeed = never> {
  state?: FastModeState;
  disabledReason?: FastModeDisabledReason;
  responseSpeed?: RS;
}

export type FastModeTerminalObservation =
  FastModeObservation<FastModeResponseSpeed>;

export interface InitPayload {
  /**
   * The runtime-named model, otherwise the requested model, otherwise
   * `'unknown'`; kept for compatibility. Read `reportedModel` for evidence.
   */
  model: string;
  /**
   * The model the runtime itself names for this call, verbatim. Absent when
   * the runtime names none; never filled from the requested model, a
   * Cligent-internal alias, or a placeholder.
   */
  reportedModel?: string;
  cwd: string;
  tools: string[];
  capabilities?: Record<string, unknown>;
  fastMode?: FastModeObservation;
}

export interface TextPayload {
  content: string;
}

export interface TextDeltaPayload {
  delta: string;
}

export interface ThinkingPayload {
  summary: string;
}

/** Native media or resource output; rendering and URI access belong to the host. */
export interface MediaPayload {
  mimeType: string;
  source: { type: 'base64'; data: string } | { type: 'uri'; uri: string };
  name?: string;
  toolUseId?: string;
}

/** Structured runtime evidence. The host decides whether and when to retry. */
export type OutsideFailure =
  | {
      kind: 'rate_limit';
      /** Provider-reported reset or retry instant in Unix epoch milliseconds. */
      retryAtMs?: number;
    }
  | { kind: 'unavailable' }
  | { kind: 'authentication' };

export interface ErrorPayload {
  code?: string;
  message: string;
  recoverable: boolean;
  outsideFailure?: OutsideFailure;
}

export interface PermissionRequestPayload {
  toolName: string;
  toolUseId: string;
  input: Record<string, unknown>;
  reason?: string;
}

/** One native tool decision; never a persistent permission grant. */
export type ApprovalDecision = 'allow_once' | 'deny';

export interface ApprovalRequest {
  readonly id: string;
  readonly kind: 'tool';
  readonly agent: AgentType;
  readonly sessionId: string;
  readonly toolUseId: string;
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly reason?: string;
  /** Native action scope and display metadata; descriptive, never extra decisions. */
  readonly details?: Readonly<Record<string, unknown>>;
  readonly choices: readonly ApprovalDecision[];
  /** Epoch milliseconds. */
  readonly createdAt: number;
  /** Epoch milliseconds; unresolved requests fail closed at this deadline. */
  readonly expiresAt: number;
}

export type ApprovalHandler = (
  request: ApprovalRequest,
  context: { readonly signal: AbortSignal },
) => Promise<ApprovalDecision>;

/** A host decision, not evidence that the native tool executed. */
export interface ApprovalResponsePayload {
  readonly requestId: string;
  readonly decision: ApprovalDecision;
  readonly source: 'host' | 'timeout' | 'cancelled' | 'error';
}

export interface ToolUsePayload {
  toolName: string;
  toolUseId: string;
  input: Record<string, unknown>;
  description?: string;
}

export interface ToolResultPayload {
  toolUseId: string;
  toolName: string;
  status: 'success' | 'error' | 'denied';
  output: unknown;
  durationMs?: number;
}

export type UsageCoverage = 'complete' | 'partial';

/** Inclusive input-token accounting for one measured scope. */
export interface InputTokenUsage {
  /** All input tokens, including every reported cache tier. */
  total: number;
  /** Input tokens that were neither cache reads nor cache writes. */
  uncached?: number;
  /** Input tokens served from a prompt cache. */
  cacheRead?: number;
  /** Input tokens written into a prompt cache. */
  cacheWrite?: number;
}

/** Inclusive output-token accounting for one measured scope. */
export interface OutputTokenUsage {
  /** All model-generated output, including reasoning or thinking. */
  total: number;
  /** Model-visible output excluding reasoning or thinking. */
  visible?: number;
  /** Reasoning or thinking tokens included in `total`. */
  reasoning?: number;
}

/**
 * Authentic inclusive token totals plus any exact subsets the runtime
 * exposes. An absent detail is unreported; a present zero is measured.
 */
export interface TokenUsage {
  input: InputTokenUsage;
  output: OutputTokenUsage;
}

export type UsageCostSource =
  'agent-estimate' | 'provider-reported' | 'account-estimate';

/** Cost reported by an upstream runtime. Cligent never computes this value. */
export interface UsageCost {
  amount: number;
  currency: 'USD';
  source: UsageCostSource;
}

/** A non-token rate-card unit reported by the runtime. */
export interface PricedUsageUnit {
  name: string;
  quantity: number;
}

/**
 * One rate-card group of a run's work per DR-014. A caller combines these
 * authentic dimensions with the applicable price table; Cligent does not
 * assume that tokens alone capture every billed unit or modifier.
 */
export interface UsageRecord {
  /**
   * Rate-card key as the runtime named it. Absent when the runtime does not
   * report which model ran — never a placeholder such as `'unknown'`.
   */
  model?: string;
  /** Rate-card family, where the runtime distinguishes one. */
  provider?: string;
  /**
   * API requests this record covers. `1` means a context-length pricing tier
   * is determinable from `tokens`; a greater value means it is not, because
   * tiers are selected per request and these counts are a sum.
   */
  requests?: number;
  /** Inclusive totals and exact subsets for this rate-card group. */
  tokens: TokenUsage;
  /** Cost reported by the runtime for this group, where available. */
  cost?: UsageCost;
  /** Separately priced non-token units, where the runtime reports them. */
  pricedUnits?: PricedUsageUnit[];
}

/** Token accounting observed for one `AgentAdapter.run()` invocation. */
export interface TokenUsageReport {
  /** Whether the report covers every model request caused by the invocation. */
  coverage: UsageCoverage;
  /** Inclusive totals for the requests this report covers. */
  totals: TokenUsage;
  /** Optional rate-card decomposition of those same totals. */
  records?: UsageRecord[];
}

export interface DoneUsage {
  /** Unique tool calls independently observed during the invocation. */
  toolUses: number;
  /** Omitted when authentic token accounting is unavailable. */
  tokens?: TokenUsageReport;
  /** Whole-invocation cost reported by the runtime, where available. */
  cost?: UsageCost;
}

export interface DonePayload {
  status: 'success' | 'error' | 'interrupted' | 'max_turns' | 'max_budget';
  /** Only for the failure that ended this run with error status. */
  outsideFailure?: OutsideFailure;
  result?: string;
  resumeToken?: string;
  usage: DoneUsage;
  durationMs: number;
  fastMode?: FastModeTerminalObservation;
}

export type AgentEvent =
  | (BaseEvent & { type: 'init'; payload: InitPayload })
  | (BaseEvent & { type: 'text'; payload: TextPayload })
  | (BaseEvent & { type: 'text_delta'; payload: TextDeltaPayload })
  | (BaseEvent & { type: 'media'; payload: MediaPayload })
  | (BaseEvent & { type: 'tool_use'; payload: ToolUsePayload })
  | (BaseEvent & { type: 'tool_result'; payload: ToolResultPayload })
  | (BaseEvent & { type: 'thinking'; payload: ThinkingPayload })
  | (BaseEvent & { type: 'error'; payload: ErrorPayload })
  | (BaseEvent & {
      type: 'permission_request';
      payload: PermissionRequestPayload;
    })
  | (BaseEvent & { type: 'approval_request'; payload: ApprovalRequest })
  | (BaseEvent & {
      type: 'approval_response';
      payload: ApprovalResponsePayload;
    })
  | (BaseEvent & { type: 'done'; payload: DonePayload })
  | (BaseEvent & { type: `${string}:${string}`; payload: unknown });

export type PermissionLevel = 'allow' | 'ask' | 'deny';
export type PermissionCapability =
  'fileWrite' | 'shellExecute' | 'networkAccess';
export type WritablePathsEnforcement = 'profile' | 'sandbox' | 'ambient';

export interface WritablePathsPermissionMapping {
  paths: string[];
  enforcement: WritablePathsEnforcement;
}

export interface PermissionPolicy {
  /**
   * Session-wide automation posture per engine-52. When set, it selects the
   * adapter's automation-posture knob: `'auto'` maps to the adapter/provider's
   * native automation, whose protection and approval semantics are
   * adapter-specific, and `'bypass'` maps to unchecked bypass where supported
   * (other adapters reject it at mapping time). Where the SDK models local
   * capability rules independently, explicitly supplied
   * `fileWrite` / `shellExecute` / `networkAccess` levels may compose with
   * `mode`; otherwise `mode` takes precedence. When unset, those levels derive
   * the effective posture as before.
   */
  mode?: 'auto' | 'bypass';
  fileWrite?: PermissionLevel;
  shellExecute?: PermissionLevel;
  networkAccess?: PermissionLevel;
  /**
   * Additional workspace-relative subpaths that should be writable for local
   * execution after adapter-specific validation and mapping.
   */
  writablePaths?: string[];
}

export interface AgentAdapter<
  E extends string = Effort,
  FM extends boolean = never,
  SM extends string = never,
  SE extends string = DefaultSubagentEffort<E, SM>,
> {
  readonly agent: AgentType;

  run(
    prompt: string,
    options?: AgentOptions<E, FM, SM, SE>,
  ): AsyncGenerator<AgentEvent, void, void>;

  isAvailable(): Promise<boolean>;

  getCapabilities?(
    options?: import('./capabilities.js').AdapterCapabilityOptions<
      E,
      FM,
      SM,
      SE
    >,
  ):
    | import('./capabilities.js').AgentCapabilities
    | Promise<import('./capabilities.js').AgentCapabilities>;
}

export interface AgentOptions<
  E extends string = Effort,
  FM extends boolean = never,
  SM extends string = never,
  SE extends string = DefaultSubagentEffort<E, SM>,
> {
  /** Handle unresolved native tool asks for this invocation only. */
  approvalHandler?: ApprovalHandler;
  /** Local files for this call only; support depends on the adapter. */
  attachments?: readonly Attachment[];
  /** Caller-selected native tools; per-call maps replace instance defaults. */
  mcpServers?: McpServers;
  /** Prepare an isolated browser so ordinary prompts can inspect and capture pages. */
  browser?: boolean;
  /** Skill directories, or their SKILL.md files, delivered to the runtime for this run per DR-036; a per-call list replaces the instance list. */
  skills?: readonly string[];
  /** `false` turns the runtime's own skill discovery off for this run, leaving `skills` delivered, per DR-037; support depends on the adapter. */
  nativeSkills?: boolean;
  cwd?: string;
  model?: string;
  permissions?: PermissionPolicy;
  maxTurns?: number;
  maxBudgetUsd?: number;
  effort?: E;
  fastMode?: FM;
  /** Claude native orchestration switch, independent of effort. */
  ultracode?: boolean;
  /**
   * The model requested for delegation, per engine-91: a model ID or
   * alias, or the literal `'inherit'` for the run's own model. Adapter-scoped:
   * Claude forces the model; Codex sets the native spawn default.
   */
  subagentModel?: SM;
  /**
   * The effort the run's subagents use, per engine-97. On Claude it is the
   * default for every subagent, including Workflow agents and the built-in
   * Explore and Plan; an effort an Agent call or Workflow script call names,
   * the definition's effort of an agent type a Workflow script call names, a
   * spawning subagent's or turn's own effort, and a user-set
   * `CLAUDE_CODE_EFFORT_LEVEL` come first, and Claude Code lowers any
   * subagent effort to what the subagent's model supports and to the lowest
   * maximum effort that user, project, managed or organization settings
   * set. Codex sets the native
   * spawn effort default. Requires `subagentModel`;
   * when omitted with it, the agent chooses an effort per task.
   * Adapter-scoped: only adapters binding `SE` accept it.
   */
  subagentEffort?: SE;
  resume?: string;
  abortSignal?: AbortSignal;
  allowedTools?: string[];
  disallowedTools?: string[];
}

export type CligentEvent = AgentEvent & { role?: string };

export interface CligentOptions<
  E extends string = Effort,
  FM extends boolean = never,
  SM extends string = never,
  SE extends string = DefaultSubagentEffort<E, SM>,
> {
  role?: string;
  /** Caller-selected native tools; per-call maps replace instance defaults. */
  mcpServers?: McpServers;
  /** Prepare an isolated browser so ordinary prompts can inspect and capture pages. */
  browser?: boolean;
  /** Skill directories, or their SKILL.md files, delivered to the runtime per DR-036; a per-call list replaces this one. */
  skills?: readonly string[];
  /** `false` turns the runtime's own skill discovery off, leaving `skills` delivered, per DR-037; a per-call value replaces this one. */
  nativeSkills?: boolean;
  cwd?: string;
  model?: string;
  permissions?: PermissionPolicy;
  maxTurns?: number;
  maxBudgetUsd?: number;
  effort?: E;
  fastMode?: FM;
  /** Claude native orchestration switch, independent of effort. */
  ultracode?: boolean;
  subagentModel?: SM;
  subagentEffort?: SE;
  allowedTools?: string[];
  disallowedTools?: string[];
}

export interface RunOptions<
  E extends string = Effort,
  FM extends boolean = never,
  SM extends string = never,
  SE extends string = DefaultSubagentEffort<E, SM>,
> extends Omit<CligentOptions<E, FM, SM, SE>, 'role'> {
  /** Handle unresolved native tool asks for this invocation only. */
  approvalHandler?: ApprovalHandler;
  /** Local files for this turn; never reused automatically on resume. */
  attachments?: readonly Attachment[];
  abortSignal?: AbortSignal;
  resume?: string | false;
}
