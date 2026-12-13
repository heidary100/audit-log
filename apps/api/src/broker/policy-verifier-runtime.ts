import type { KeyObject } from 'node:crypto';
import { policyVerifierReady } from '../metrics/metrics.registry.js';
import type { PolicyAttestationVerifierConfig } from './policy-attestation-runtime-config.js';
import type { PolicyChallengeStore } from './policy-challenge-store.js';
import {
  PolicyVerifierLoop,
  type PolicySequenceState,
  type PolicyVerifierAuditEvent,
  type PolicyVerifierIterationResult,
  type PolicyVerifierLock,
  type PolicyVerifierTimers,
  type ReadOnlyPolicyProbe,
} from './policy-verifier-loop.js';

/**
 * Verifier runtime orchestration. The loop, store, sequence and lock are the
 * reviewed Phase 1 modules; this module owns only lifecycle, bounded audit
 * mapping and readiness. The API and consumer never import it.
 */

export type PolicyVerifierAuditRecord =
  | {
      readonly event: 'policy_verifier';
      readonly type: 'attestation';
      readonly challengeId: string;
      readonly consumerInstanceId: string;
      readonly sequence: number;
      readonly result: 'success' | 'failure';
      readonly reason?: string;
      readonly durationMs: number;
    }
  | {
      readonly event: 'policy_verifier';
      readonly type: 'skipped';
      readonly challengeId: string;
      readonly reason: string;
    }
  | {
      readonly event: 'policy_verifier';
      readonly type: 'slow';
      readonly durationMs: number;
    }
  | {
      readonly event: 'policy_verifier';
      readonly type: 'iteration_error';
      readonly code: string;
    };

export interface PolicyVerifierAuditSink {
  record(record: PolicyVerifierAuditRecord): void | Promise<void>;
}

/** Copy only the bounded allowlisted fields from a loop audit event. */
export function sanitizeVerifierAuditEvent(
  event: PolicyVerifierAuditEvent,
): PolicyVerifierAuditRecord {
  if (event.type === 'attestation') {
    return {
      event: 'policy_verifier',
      type: 'attestation',
      challengeId: event.challengeId,
      consumerInstanceId: event.consumerInstanceId,
      sequence: event.sequence,
      result: event.result,
      ...(event.reason === undefined ? {} : { reason: event.reason }),
      durationMs: event.durationMs,
    };
  }
  if (event.type === 'skipped') {
    return {
      event: 'policy_verifier',
      type: 'skipped',
      challengeId: event.challengeId,
      reason: event.reason,
    };
  }
  if (event.type === 'slow') {
    return {
      event: 'policy_verifier',
      type: 'slow',
      durationMs: event.durationMs,
    };
  }
  return {
    event: 'policy_verifier',
    type: 'iteration_error',
    code: event.code,
  };
}

export interface BuildPolicyVerifierLoopOptions {
  readonly config: PolicyAttestationVerifierConfig;
  readonly store: PolicyChallengeStore;
  readonly sequence: PolicySequenceState;
  readonly lock: PolicyVerifierLock;
  readonly privateKey: KeyObject;
  readonly probe: ReadOnlyPolicyProbe;
  readonly audit?: PolicyVerifierAuditSink;
  readonly now?: () => Date;
  readonly timers?: PolicyVerifierTimers;
}

export function buildPolicyVerifierLoop(
  options: BuildPolicyVerifierLoopOptions,
): PolicyVerifierLoop {
  const audit =
    options.audit === undefined
      ? undefined
      : {
          record: async (event: PolicyVerifierAuditEvent): Promise<void> => {
            await options.audit?.record(sanitizeVerifierAuditEvent(event));
          },
        };
  return new PolicyVerifierLoop({
    store: options.store,
    sequence: options.sequence,
    lock: options.lock,
    keyId: options.config.keyId,
    privateKey: options.privateKey,
    config: {
      expected: options.config.expected,
      timing: options.config.timing,
    },
    probe: options.probe,
    ...(audit === undefined ? {} : { audit }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.timers === undefined ? {} : { timers: options.timers }),
  });
}

export interface PolicyVerifierLoopLike {
  readonly isRunning: boolean;
  start(): Promise<void>;
  stop(): Promise<void>;
  runOnce(): Promise<PolicyVerifierIterationResult>;
}

export interface PolicyVerifierLockLike {
  readonly isHeld: boolean;
}

export interface PolicyVerifierStoreLike {
  initialize(): Promise<void>;
}

export interface PolicyVerifierHealthLike {
  start(): Promise<void>;
  close(): Promise<void>;
}

export interface PolicyVerifierRuntimeDependencies {
  readonly store: PolicyVerifierStoreLike;
  readonly loop: PolicyVerifierLoopLike;
  readonly lock: PolicyVerifierLockLike;
  readonly health: PolicyVerifierHealthLike;
}

export interface PolicyVerifierRuntime {
  isReady(): boolean;
  runOnce(): Promise<PolicyVerifierIterationResult>;
  stop(): Promise<void>;
}

/**
 * Initialize the transport, acquire the lock and start bounded iterations and
 * the health listener. A health start failure stops the loop so startup fails
 * closed without a half-running verifier.
 */
export async function startPolicyVerifier(
  dependencies: PolicyVerifierRuntimeDependencies,
): Promise<PolicyVerifierRuntime> {
  policyVerifierReady.set(0);
  await dependencies.store.initialize();
  await dependencies.loop.start();
  try {
    await dependencies.health.start();
  } catch (error) {
    await dependencies.loop.stop();
    policyVerifierReady.set(0);
    throw error;
  }
  policyVerifierReady.set(1);
  let stopped = false;
  return {
    isReady: () =>
      dependencies.loop.isRunning && dependencies.lock.isHeld,
    runOnce: () => dependencies.loop.runOnce(),
    stop: async (): Promise<void> => {
      if (stopped) {
        return;
      }
      stopped = true;
      await dependencies.loop.stop();
      await dependencies.health.close();
      policyVerifierReady.set(0);
    },
  };
}
