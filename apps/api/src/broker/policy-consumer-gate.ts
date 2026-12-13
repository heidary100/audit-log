import { randomUUID } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import {
  PolicyAttestationExpiryTracker,
  createPolicyChallenge,
  resolvePolicyAttestationTiming,
  verifyPolicyAttestation,
  type PolicyAttestation,
  type PolicyAttestationTiming,
  type PolicyBinding,
  type PolicyChallenge,
  type PolicyFailureReason,
} from './policy-attestation.js';
import {
  PolicyAttestationTimeoutError,
  waitForVerifiedAttestation,
  type PolicyAttestationSleeper,
} from './policy-consumer-verification.js';
import type { ConsumerAcceptanceState } from './consumer-acceptance-state.js';
import {
  policyAttestationTotal,
  type PolicyAttestationResultLabel,
} from '../metrics/metrics.registry.js';

/**
 * Consumer startup gate for the policy-attestation protocol.
 *
 * The gate creates a fresh per-process challenge, waits for a verifier-signed
 * **success** attestation, verifies signature/key/binding/expiry/sequence via
 * the reviewed Phase 1 helper, persists the accepted sequence durably and only
 * then returns. A signed failure, timeout, invalid/replayed/expired/mismatched
 * evidence, missing verifier or store/permission failure prevents startup.
 * There is no unverified fallback.
 */

export type PolicyGateFailureCode =
  | 'GATE_KEYRING_EMPTY'
  | 'GATE_STATE_ERROR'
  | 'GATE_STORE_ERROR'
  | 'GATE_SIGNED_FAILURE'
  | 'GATE_TIMEOUT'
  | 'GATE_SEQUENCE_ERROR';

export class PolicyGateError extends Error {
  readonly code: PolicyGateFailureCode;
  readonly signedReason: PolicyFailureReason | undefined;

  constructor(
    code: PolicyGateFailureCode,
    message: string,
    signedReason?: PolicyFailureReason,
  ) {
    super(message);
    this.name = 'PolicyGateError';
    this.code = code;
    this.signedReason = signedReason;
  }
}

export interface ConsumerGateStore {
  writeChallenge(challenge: PolicyChallenge): Promise<void>;
  listAttestations(): Promise<readonly PolicyAttestation[]>;
}

export interface PolicyConsumerGateAuditEvent {
  readonly type: 'policy_attestation_gate';
  readonly outcome: 'success' | 'failure';
  readonly code?: PolicyGateFailureCode;
  readonly signedReason?: PolicyFailureReason;
  readonly sequence?: number;
  readonly durationMs: number;
}

export interface PolicyConsumerGateDependencies {
  readonly store: ConsumerGateStore;
  readonly keyring: ReadonlyMap<string, KeyObject>;
  readonly acceptanceState: ConsumerAcceptanceState;
  readonly expected: PolicyBinding;
  readonly replicaId: string;
  readonly consumerInstanceId?: string;
  readonly timing?: Partial<PolicyAttestationTiming>;
  readonly timeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly now?: () => Date;
  readonly monotonicNow?: () => number;
  readonly sleeper?: PolicyAttestationSleeper;
  readonly id?: () => string;
  readonly nonce?: () => Buffer;
  readonly audit?: (
    event: PolicyConsumerGateAuditEvent,
  ) => void | Promise<void>;
}

export interface PolicyConsumerGateResult {
  readonly attestation: PolicyAttestation;
  readonly sequence: number;
}

const FAILURE_DETAILS: Readonly<Record<PolicyGateFailureCode, string>> = {
  GATE_KEYRING_EMPTY:
    'the public keyring is empty; a verifier-signed success cannot be verified',
  GATE_STATE_ERROR:
    'the consumer acceptance state is missing or invalid; explicit operator recovery is required before ingestion starts',
  GATE_STORE_ERROR:
    'the policy-attestation transport store failed; ingestion will not start',
  GATE_SIGNED_FAILURE:
    'the verifier signed a bounded policy failure; ingestion will not start',
  GATE_TIMEOUT:
    'no verified policy attestation arrived within the startup window; ingestion will not start',
  GATE_SEQUENCE_ERROR:
    'the accepted attestation sequence could not be persisted; ingestion will not start',
};

function gateError(
  code: PolicyGateFailureCode,
  signedReason?: PolicyFailureReason,
): PolicyGateError {
  return new PolicyGateError(code, FAILURE_DETAILS[code], signedReason);
}

function metricResultFor(
  code: PolicyGateFailureCode,
): PolicyAttestationResultLabel {
  if (code === 'GATE_SIGNED_FAILURE') {
    return 'failure';
  }
  if (code === 'GATE_TIMEOUT') {
    return 'timeout';
  }
  return 'error';
}

async function latestSignedFailure(
  dependencies: PolicyConsumerGateDependencies,
  challenge: PolicyChallenge,
  consumerInstanceId: string,
  lastAcceptedSequence: number,
  now: () => Date,
  timing: PolicyAttestationTiming,
): Promise<PolicyFailureReason | undefined> {
  const candidates = (
    await dependencies.store.listAttestations()
  )
    .filter(
      (attestation) =>
        attestation.challengeId === challenge.challengeId &&
        attestation.consumerInstanceId === consumerInstanceId,
    )
    .sort((left, right) => right.sequence - left.sequence);
  for (const candidate of candidates) {
    const verdict = verifyPolicyAttestation({
      attestation: candidate,
      challenge,
      keyring: dependencies.keyring,
      lastAcceptedSequence,
      now: now(),
      timing,
    });
    if (verdict.valid && verdict.result === 'failure') {
      return verdict.reason;
    }
  }
  return undefined;
}

/**
 * Run the one-shot startup gate. Returns only after the accepted sequence is
 * durable; every other outcome throws a bounded `PolicyGateError`.
 */
export async function runPolicyAttestationGate(
  dependencies: PolicyConsumerGateDependencies,
): Promise<PolicyConsumerGateResult> {
  const monotonicNow = dependencies.monotonicNow ?? (() => performance.now());
  const now = dependencies.now ?? (() => new Date());
  const started = monotonicNow();
  const audit = async (
    event: Omit<PolicyConsumerGateAuditEvent, 'type' | 'durationMs'>,
  ): Promise<void> => {
    await dependencies.audit?.({
      type: 'policy_attestation_gate',
      ...event,
      durationMs: monotonicNow() - started,
    });
  };
  const fail = async (
    code: PolicyGateFailureCode,
    signedReason?: PolicyFailureReason,
  ): Promise<never> => {
    policyAttestationTotal.inc({ result: metricResultFor(code) });
    await audit({
      outcome: 'failure',
      code,
      ...(signedReason === undefined ? {} : { signedReason }),
    });
    throw gateError(code, signedReason);
  };

  if (dependencies.keyring.size === 0) {
    return fail('GATE_KEYRING_EMPTY');
  }

  let lastAcceptedSequence: number;
  try {
    lastAcceptedSequence = await dependencies.acceptanceState.read();
  } catch {
    return fail('GATE_STATE_ERROR');
  }

  const timing = resolvePolicyAttestationTiming(dependencies.timing);
  const consumerInstanceId =
    dependencies.consumerInstanceId ?? randomUUID();
  const expiryTracker = new PolicyAttestationExpiryTracker(
    timing.attestationTtlMs,
    monotonicNow,
  );
  const challenge = createPolicyChallenge(
    {
      consumerInstanceId,
      replicaId: dependencies.replicaId,
      expected: dependencies.expected,
    },
    {
      timing,
      now: now(),
      ...(dependencies.id === undefined ? {} : { id: dependencies.id }),
      ...(dependencies.nonce === undefined
        ? {}
        : { nonce: dependencies.nonce }),
    },
  );
  try {
    await dependencies.store.writeChallenge(challenge);
  } catch {
    return fail('GATE_STORE_ERROR');
  }

  let attestation: PolicyAttestation;
  try {
    attestation = await waitForVerifiedAttestation({
      store: dependencies.store,
      challenge,
      keyring: dependencies.keyring,
      consumerInstanceId,
      lastAcceptedSequence,
      expiryTracker,
      ...(dependencies.timeoutMs === undefined
        ? {}
        : { timeoutMs: dependencies.timeoutMs }),
      ...(dependencies.pollIntervalMs === undefined
        ? {}
        : { pollIntervalMs: dependencies.pollIntervalMs }),
      now,
      monotonicNow,
      ...(dependencies.sleeper === undefined
        ? {}
        : { sleeper: dependencies.sleeper }),
      timing,
    });
  } catch (error) {
    if (error instanceof PolicyAttestationTimeoutError) {
      let signedReason: PolicyFailureReason | undefined;
      try {
        signedReason = await latestSignedFailure(
          dependencies,
          challenge,
          consumerInstanceId,
          lastAcceptedSequence,
          now,
          timing,
        );
      } catch {
        return fail('GATE_STORE_ERROR');
      }
      if (signedReason !== undefined) {
        return fail('GATE_SIGNED_FAILURE', signedReason);
      }
      return fail('GATE_TIMEOUT');
    }
    return fail('GATE_STORE_ERROR');
  }

  try {
    await dependencies.acceptanceState.accept(attestation.sequence);
  } catch {
    return fail('GATE_SEQUENCE_ERROR');
  }

  policyAttestationTotal.inc({ result: 'success' });
  await audit({ outcome: 'success', sequence: attestation.sequence });
  return { attestation, sequence: attestation.sequence };
}
