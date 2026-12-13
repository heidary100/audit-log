import type { KeyObject } from 'node:crypto';
import {
  PolicyAttestationExpiryTracker,
  PolicyProtocolError,
  resolvePolicyAttestationTiming,
  verifyPolicyAttestation,
  type PolicyAttestation,
  type PolicyAttestationTiming,
  type PolicyChallenge,
} from './policy-attestation.js';

/**
 * Consumer-side startup verification helper for the policy-attestation
 * protocol. It owns no verifier state: it reads the attestation directory,
 * filters by challenge and consumer instance, and accepts only a
 * signature/key/binding/expiry/sequence-verified document.
 *
 * The caller owns post-startup freshness: it must supply a monotonic expiry
 * tracker. This helper resets that tracker at start and advances it only after
 * a signed success verifies; a signed failure never seeds freshness.
 */

export interface PolicyAttestationSource {
  listAttestations(): Promise<readonly PolicyAttestation[]>;
}

export interface PolicyAttestationSleeper {
  sleep(milliseconds: number): Promise<void>;
}

const SYSTEM_SLEEPER: PolicyAttestationSleeper = {
  sleep: (milliseconds) =>
    new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    }),
};

/** Bounded failure raised when no attestation verifies inside the window. */
export class PolicyAttestationTimeoutError extends Error {
  constructor() {
    super('no verified policy attestation within the startup window');
    this.name = 'PolicyAttestationTimeoutError';
  }
}

export interface WaitForVerifiedAttestationInput {
  readonly store: PolicyAttestationSource;
  readonly challenge: PolicyChallenge;
  readonly keyring: ReadonlyMap<string, KeyObject>;
  readonly consumerInstanceId: string;
  readonly lastAcceptedSequence: number;
  readonly timeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly now?: () => Date;
  readonly monotonicNow?: () => number;
  readonly timing?: Partial<PolicyAttestationTiming>;
  readonly sleeper?: PolicyAttestationSleeper;
  readonly expiryTracker: PolicyAttestationExpiryTracker;
}

/**
 * Poll until a challenge/instance-bound attestation verifies, then return the
 * highest-sequence valid document. Stale, wrong-instance, tampered, expired and
 * lower-sequence candidates are ignored. Throws a bounded timeout otherwise.
 */
export async function waitForVerifiedAttestation(
  input: WaitForVerifiedAttestationInput,
): Promise<PolicyAttestation> {
  const timing = resolvePolicyAttestationTiming(input.timing);
  if (!(input.expiryTracker instanceof PolicyAttestationExpiryTracker)) {
    throw new PolicyProtocolError(
      'INVALID_TIMING',
      'a monotonic expiry tracker is required so the caller owns post-startup freshness',
    );
  }
  const timeoutMs = input.timeoutMs ?? timing.startupWaitMs;
  const pollIntervalMs = input.pollIntervalMs ?? timing.watchdogMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new PolicyProtocolError('INVALID_TIMING', 'startup wait must be a positive safe integer');
  }
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs <= 0) {
    throw new PolicyProtocolError('INVALID_TIMING', 'poll interval must be a positive safe integer');
  }
  if (
    !Number.isSafeInteger(input.lastAcceptedSequence) ||
    input.lastAcceptedSequence < 0
  ) {
    throw new PolicyProtocolError(
      'INVALID_SEQUENCE',
      'last accepted sequence must be a non-negative safe integer',
    );
  }
  const now = input.now ?? (() => new Date());
  const monotonicNow = input.monotonicNow ?? (() => performance.now());
  const sleeper = input.sleeper ?? SYSTEM_SLEEPER;
  // A previous attempt must not seed freshness into this call.
  input.expiryTracker.reset();
  const started = monotonicNow();
  for (;;) {
    const candidates = (await input.store.listAttestations())
      .filter(
        (attestation) =>
          attestation.challengeId === input.challenge.challengeId &&
          attestation.consumerInstanceId === input.consumerInstanceId,
      )
      .sort((left, right) => right.sequence - left.sequence);
    for (const candidate of candidates) {
      const verifiedAt = now();
      const verdict = verifyPolicyAttestation({
        attestation: candidate,
        challenge: input.challenge,
        keyring: input.keyring,
        lastAcceptedSequence: input.lastAcceptedSequence,
        now: verifiedAt,
        ...(input.timing === undefined ? {} : { timing: input.timing }),
      });
      if (verdict.valid && verdict.result === 'success') {
        input.expiryTracker.accept(verdict.attestation.expiresAt, verifiedAt);
        return verdict.attestation;
      }
    }
    if (monotonicNow() - started >= timeoutMs) {
      throw new PolicyAttestationTimeoutError();
    }
    await sleeper.sleep(pollIntervalMs);
  }
}
