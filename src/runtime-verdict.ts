// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  packageManagerCommand,
  packageManagerInvocation,
} from './npm-repair-command.js';
import { peerRepair } from './peer-repair.js';
export { cligentRoot } from './peer-repair.js';
import type { ClaudeExecutableProbe } from './adapters/claude-executable.js';
import type { CodexExecutableProbe } from './adapters/codex-executable.js';
import { compareVersions, type RuntimeTarget } from './runtime-targets.js';
import type { SdkObservation } from './runtime-version.js';

/** Whether an installed version sits below a target's supported floor. */
export function isBelowFloor(
  installed: string | undefined,
  target: RuntimeTarget,
): boolean {
  if (installed === undefined) return false;
  return compareVersions(installed, target.supportedFrom) < 0;
}

/** Whether an installed version sits above the version this release tested. */
export function isAboveTested(
  installed: string | undefined,
  target: RuntimeTarget,
): boolean {
  if (installed === undefined) return false;
  return compareVersions(installed, target.tested) > 0;
}

/** The state of one runtime an adapter requires, per engine-26. */
export type RuntimeReadinessState =
  'satisfied' | 'missing' | 'unsupported' | 'untested' | 'unknown';

/** The version-only readiness shape supported since 0.40.0. */
export interface RuntimeReadiness {
  readonly state: RuntimeReadinessState;
  readonly target: RuntimeTarget;
  /** The version found, absent when not installed or unreadable. */
  readonly installed?: string;
  /**
   * The `node_modules` tree a peer runtime resolved from, when known. A CLI's
   * portable identity remains `target.command`; native spawning does not
   * expose the host-selected absolute executable path.
   */
  readonly resolvedFrom?: string;
  readonly repair: {
    readonly spec: string;
    readonly steps: readonly string[];
  };
}

export type RuntimeVersionClassification = RuntimeReadiness;

export function classify(
  target: RuntimeTarget,
  available: boolean,
  installed?: string,
  resolvedFrom?: string,
): RuntimeVersionClassification {
  const base = {
    target,
    repair: { spec: target.repairSpec, steps: target.steps ?? [] },
    ...(resolvedFrom ? { resolvedFrom } : {}),
  };
  if (installed === undefined) {
    // An adapter that loads without a readable version is working; only an
    // adapter that also fails to load is missing.
    return available
      ? { state: 'unknown', ...base }
      : { state: 'missing', ...base };
  }
  if (isBelowFloor(installed, target)) {
    return { state: 'unsupported', installed, ...base };
  }
  // At or above the floor, an adapter that still cannot load is missing a
  // piece the version cannot show, such as the native executable its SDK
  // spawns; no version, however new, makes that runtime usable.
  if (!available) {
    return { state: 'missing', installed, ...base };
  }
  return isAboveTested(installed, target)
    ? { state: 'untested', installed, ...base }
    : { state: 'satisfied', installed, ...base };
}

/** Describe the observed runtime and include actionable guidance on a refusal. */
export function describeRuntimeReadiness(
  readiness: RuntimeVersionClassification,
): string {
  if ('diagnostic' in readiness && typeof readiness.diagnostic === 'string') {
    return readiness.diagnostic;
  }
  const { target, installed, state } = readiness;
  const named = runtimeIdentity(target);
  switch (state) {
    case 'satisfied':
      return `${named} ${installed} is supported`;
    case 'missing':
      return installed === undefined
        ? `${named} is not installed (requires >=${target.supportedFrom})`
        : `${named} ${installed} is installed but unavailable`;
    case 'unsupported':
      return `${named} ${installed} is too old (requires >=${target.supportedFrom}, tested at ${target.tested})`;
    case 'untested':
      return `${named} ${installed} is newer than this release tested (${target.tested})`;
    case 'unknown':
      return `${named} is installed at an unreadable version`;
  }
}

/** The stable runtime identity a readiness result can honestly report. */
export function runtimeIdentity(target: RuntimeTarget): string {
  if (target.kind === 'cli') return target.command;
  return target.bundles ?? target.package;
}

/** Compatibility refusals retain this public discriminator across package copies. */
const UNSUPPORTED_RUNTIME = Symbol.for('cligent.unsupportedRuntime');

export function isUnsupportedRuntimeError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as Record<PropertyKey, unknown>)[UNSUPPORTED_RUNTIME] === true
  );
}

export type RuntimeRepairGuidance =
  | { readonly kind: 'none'; readonly reason: 'ready' | 'restart' }
  | {
      readonly kind: 'none';
      readonly reason: 'node-version';
      readonly running: string;
      readonly required: string;
    }
  | {
      readonly kind: 'none';
      readonly reason: 'unsupported-host';
      readonly platform: NodeJS.Platform;
      readonly arch: string;
    }
  | {
      readonly kind: 'command';
      readonly commands: readonly string[];
      readonly location?: string;
      /** The dependency tree targeted by an npm peer repair. */
      readonly destinationTree?: string;
    }
  | { readonly kind: 'host'; readonly owner: string; readonly path: string }
  | {
      readonly kind: 'manual';
      readonly location: string;
      readonly instruction: string;
    };

export interface AgentRuntimeReadiness extends RuntimeVersionClassification {
  readonly repair: RuntimeVersionClassification['repair'] & {
    readonly guidance: RuntimeRepairGuidance;
  };
  /** Full direct refusal, including the observed fault and applicable repair. */
  readonly diagnostic?: string;
}

export class RuntimeRefusal extends Error {
  constructor(
    readonly readiness: AgentRuntimeReadiness,
    cause?: unknown,
  ) {
    super(readiness.diagnostic, { cause });
    if (cause && typeof cause === 'object' && 'code' in cause) {
      Object.assign(this, { code: cause.code });
    }
  }
}

export type RuntimeCheck<T> =
  | {
      readonly ok: true;
      readonly readiness: AgentRuntimeReadiness;
      readonly value: T;
    }
  | {
      readonly ok: false;
      readonly readiness: AgentRuntimeReadiness;
      readonly error: Error;
    };

export function requireRuntime<T>(check: RuntimeCheck<T>): T {
  if (!check.ok) throw check.error;
  return check.value;
}

export type NativeProbe = ClaudeExecutableProbe | CodexExecutableProbe;
export type RuntimeFault =
  | { kind: 'absent' | 'floor' | 'restart' }
  | { kind: 'node-version'; required: string }
  | {
      kind: 'native';
      probe: Exclude<NativeProbe, { state: 'present' | 'no-sdk' }>;
    }
  | { kind: 'probe'; detail: string };

function repairGuidance(
  target: RuntimeTarget,
  fault: RuntimeFault,
  observation: SdkObservation,
): RuntimeRepairGuidance {
  if (fault.kind === 'restart') return { kind: 'none', reason: 'restart' };
  if (fault.kind === 'node-version') {
    return {
      kind: 'none',
      reason: 'node-version',
      running: process.versions.node,
      required: fault.required,
    };
  }
  if (fault.kind === 'native' && fault.probe.state === 'unsupported') {
    return {
      kind: 'none',
      reason: 'unsupported-host',
      platform: fault.probe.platform,
      arch: fault.probe.arch,
    };
  }
  if (target.kind === 'cli') {
    if (fault.kind === 'absent' || fault.kind === 'floor') {
      const npm = packageManagerInvocation('npm');
      return npm
        ? {
            kind: 'command',
            commands: [
              packageManagerCommand(npm, ['install', '-g', target.repairSpec]),
            ],
          }
        : {
            kind: 'manual',
            location: target.command,
            instruction: `A usable npm CLI could not be identified. Restore npm and install ${target.repairSpec} globally.`,
          };
    }
    return {
      kind: 'manual',
      location: target.command,
      instruction: `Check ${target.command} --version: ${fault.kind === 'probe' ? fault.detail : 'probe failed'}`,
    };
  }
  return peerRepair(target, fault.kind, observation);
}

function faultDescription(
  target: RuntimeTarget,
  fault: RuntimeFault,
  verdict: RuntimeVersionClassification,
): string {
  if (fault.kind === 'absent') {
    const name = target.kind === 'peer' ? target.package : target.command;
    return `${name} is not installed (requires >=${target.supportedFrom}, tested at ${target.tested}).`;
  }
  const named = runtimeIdentity(target);
  const identity = verdict.installed ? `${named} ${verdict.installed}` : named;
  if (
    fault.kind === 'floor' ||
    (fault.kind === 'restart' && verdict.state === 'unsupported')
  ) {
    const tree = verdict.resolvedFrom
      ? `, resolved from ${verdict.resolvedFrom}`
      : '';
    return `${identity} is older than this release of @sublang/cligent supports (requires >=${target.supportedFrom}, tested at ${target.tested})${tree}.`;
  }
  switch (fault.kind) {
    case 'restart':
      return `${identity} changed on disk.`;
    case 'node-version':
      return `${target.package} requires Node ${fault.required}. Running Node ${process.versions.node}.`;
    case 'native': {
      const probe = fault.probe;
      const host = `${probe.platform}-${probe.arch}`;
      if (probe.state === 'unsupported')
        return `${target.package} publishes no native binary for ${host}.`;
      if (probe.state === 'no-entry')
        return `${probe.error.message}\nHost: ${host}.`;
      return `${target.package} cannot start its native binary: the optional platform package ${probe.package} is not installed for ${host} or its executable is missing.`;
    }
    case 'probe':
      return `${target.kind === 'peer' ? target.package : target.command} failed its runtime probe: ${fault.detail}`;
  }
}

function renderGuidance(
  guidance: RuntimeRepairGuidance,
  target: RuntimeTarget,
): string {
  switch (guidance.kind) {
    case 'command':
      if (target.kind === 'peer') {
        const destination = guidance.destinationTree
          ? `The repair targets ${guidance.destinationTree}. `
          : '';
        return [
          `${destination}Run the repair for this installation (tested with ${target.repairSpec}).`,
          ...guidance.commands,
          ...(target.steps ?? []),
          'Recheck readiness in a fresh process.',
        ].join('\n');
      }
      return [...guidance.commands, ...(target.steps ?? [])].join('\n');
    case 'host':
      return `Upgrade or reinstall ${guidance.owner} at ${guidance.path} to supply a compatible ${target.package} SDK.`;
    case 'manual':
      return guidance.instruction;
    case 'none':
      if (guidance.reason === 'restart')
        return 'Restart the process to load the replacement.';
      if (guidance.reason === 'node-version')
        return 'Use a compatible Node runtime and restart.';
      return '';
  }
}

export function runtimeRefusal(
  target: RuntimeTarget,
  fault: RuntimeFault,
  observation: SdkObservation,
  cause?: unknown,
): RuntimeRefusal {
  const verdict = classify(
    target,
    false,
    observation.installed,
    observation.sdk?.tree,
  );
  const guidance = repairGuidance(target, fault, observation);
  const cliInstall =
    target.kind === 'cli' &&
    (fault.kind === 'absent' || fault.kind === 'floor');
  // For a CLI operational failure the manual instruction already identifies
  // both command and fault. Preserve subprocess diagnostics only once.
  const diagnostic =
    target.kind === 'cli' && guidance.kind === 'manual' && !cliInstall
      ? guidance.instruction
      : [
          faultDescription(target, fault, verdict),
          renderGuidance(guidance, target),
          ...(cliInstall && guidance.kind === 'manual'
            ? (target.steps ?? [])
            : []),
        ]
          .filter(Boolean)
          .join(cliInstall && process.platform === 'win32' ? '\n' : ' ');
  const error = new RuntimeRefusal(
    { ...verdict, repair: { ...verdict.repair, guidance }, diagnostic },
    cause,
  );
  if (fault.kind === 'absent' && target.kind === 'peer')
    Object.assign(error, { code: 'ERR_MODULE_NOT_FOUND' });
  if (
    fault.kind === 'floor' ||
    fault.kind === 'restart' ||
    fault.kind === 'node-version'
  )
    Object.assign(error, { [UNSUPPORTED_RUNTIME]: true });
  return error;
}

export function admitted<T>(
  target: RuntimeTarget,
  value: T,
  observation: SdkObservation,
): RuntimeCheck<T> {
  const verdict = classify(
    target,
    true,
    observation.installed,
    observation.sdk?.tree,
  );
  return {
    ok: true,
    value,
    readiness: {
      ...verdict,
      repair: {
        ...verdict.repair,
        guidance: { kind: 'none', reason: 'ready' },
      },
    },
  };
}

export function refused(error: RuntimeRefusal): RuntimeCheck<never> {
  return { ok: false, error, readiness: error.readiness };
}
