import { constants } from 'node:fs';
import {
  createPrivateKey,
  createPublicKey,
  randomBytes,
  randomUUID,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { canonicalizeJson } from '../canonicalization/canonicalize.js';
import { parseStrictJson } from '../validation/strict-json.js';
import type { JsonValue } from '../validation/json.js';

/**
 * Policy-attestation protocol core. A consumer writes a short-lived challenge
 * describing the broker policy it believes it is running under. A single
 * active verifier performs its own read-only policy check and signs the
 * resulting success or bounded failure attestation with an Ed25519 key. The
 * verifier configuration — never the challenge — decides which policy is
 * expected.
 *
 * This module contains no consumer runtime, Compose wiring or broker mutation.
 */

export const POLICY_CHALLENGE_SCHEMA = 'policy-challenge.v1';
export const POLICY_ATTESTATION_SCHEMA = 'policy-attestation.v1';
export const POLICY_NONCE_BYTES = 32;
export const MAX_POLICY_DOCUMENT_BYTES = 8192;
export const MAX_KEY_FILE_BYTES = 16_384;
export const MAX_KEYRING_FILE_BYTES = 65_536;
/** Absolute upper bound on a challenge lifetime, independent of configuration. */
export const MAX_POLICY_CHALLENGE_LIFETIME_MS = 300_000;

export interface PolicyAttestationTiming {
  readonly verifierIntervalMs: number;
  readonly verificationTimeoutMs: number;
  readonly attestationTtlMs: number;
  readonly challengeLifetimeMs: number;
  readonly startupWaitMs: number;
  readonly watchdogMs: number;
  readonly clockSkewMs: number;
}

/** Initial development defaults; every value is configurable by the verifier. */
export const DEFAULT_POLICY_ATTESTATION_TIMING: PolicyAttestationTiming = Object.freeze({
  verifierIntervalMs: 30_000,
  verificationTimeoutMs: 10_000,
  attestationTtlMs: 90_000,
  challengeLifetimeMs: 120_000,
  startupWaitMs: 90_000,
  watchdogMs: 5_000,
  clockSkewMs: 5_000,
});

export type PolicyAttestationResult = 'success' | 'failure';

export const POLICY_FAILURE_REASONS = [
  'broker_unreachable',
  'verification_timeout',
  'verification_error',
  'binding_mismatch',
  'policy_missing',
  'policy_mismatch',
  'fingerprint_mismatch',
] as const;

export type PolicyFailureReason = (typeof POLICY_FAILURE_REASONS)[number];

/**
 * Bounded probe failures. A probe throws one of these instead of surfacing
 * broker or policy text into the attestation/audit record.
 */
export const POLICY_PROBE_REASONS = [
  'broker_unreachable',
  'policy_missing',
  'policy_mismatch',
  'fingerprint_mismatch',
] as const;

export type PolicyProbeReason = (typeof POLICY_PROBE_REASONS)[number];

export class PolicyProbeError extends Error {
  readonly reason: PolicyProbeReason;

  constructor(reason: PolicyProbeReason) {
    super(`policy probe failed: ${reason}`);
    this.name = 'PolicyProbeError';
    this.reason = reason;
  }
}

export type PolicyProtocolErrorCode =
  | 'INVALID_SCHEMA'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_UUID'
  | 'INVALID_NONCE'
  | 'INVALID_RESULT'
  | 'INVALID_SEQUENCE'
  | 'INVALID_SIGNATURE'
  | 'INVALID_KEY'
  | 'INVALID_TIMING'
  | 'SIZE_LIMIT';

export class PolicyProtocolError extends Error {
  readonly code: PolicyProtocolErrorCode;

  constructor(code: PolicyProtocolErrorCode, message: string) {
    super(message);
    this.name = 'PolicyProtocolError';
    this.code = code;
  }
}

export interface PolicyBinding {
  readonly environment: string;
  readonly brokerCluster: string;
  readonly vhost: string;
  readonly queue: string;
  readonly policyFingerprint: string;
}

export interface PolicyChallenge {
  readonly schema: typeof POLICY_CHALLENGE_SCHEMA;
  readonly challengeId: string;
  readonly nonce: string;
  readonly consumerInstanceId: string;
  readonly replicaId: string;
  readonly expected: PolicyBinding;
  readonly issuedAt: string;
  readonly expiresAt: string;
}

export interface PolicyAttestation {
  readonly schema: typeof POLICY_ATTESTATION_SCHEMA;
  readonly attestationId: string;
  readonly challengeId: string;
  readonly nonce: string;
  readonly consumerInstanceId: string;
  readonly replicaId: string;
  readonly sequence: number;
  readonly result: PolicyAttestationResult;
  readonly reason?: PolicyFailureReason;
  readonly expected: PolicyBinding;
  readonly observed: PolicyBinding | null;
  readonly keyId: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly signature: string;
}

const BINDING_KEYS = [
  'environment',
  'brokerCluster',
  'vhost',
  'queue',
  'policyFingerprint',
] as const;

const CHALLENGE_KEYS = [
  'schema',
  'challengeId',
  'nonce',
  'consumerInstanceId',
  'replicaId',
  'expected',
  'issuedAt',
  'expiresAt',
] as const;

const ATTESTATION_KEYS = [
  'schema',
  'attestationId',
  'challengeId',
  'nonce',
  'consumerInstanceId',
  'replicaId',
  'sequence',
  'result',
  'reason',
  'expected',
  'observed',
  'keyId',
  'issuedAt',
  'expiresAt',
  'signature',
] as const;

const TIMING_KEYS = [
  'verifierIntervalMs',
  'verificationTimeoutMs',
  'attestationTtlMs',
  'challengeLifetimeMs',
  'startupWaitMs',
  'watchdogMs',
  'clockSkewMs',
] as const;

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SAFE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;
const FORMAT_CHARACTERS = /\p{Cf}/u;
const PEM_CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const PRIVATE_KEY_PEM = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;

function fail(code: PolicyProtocolErrorCode, message: string): never {
  throw new PolicyProtocolError(code, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    return fail('INVALID_SCHEMA', `${label} must be an object`);
  }
  return value;
}

function requireKnownKeys(
  record: Record<string, unknown>,
  known: readonly string[],
  label: string,
): void {
  for (const key of Object.keys(record)) {
    if (!known.includes(key)) {
      fail('INVALID_SCHEMA', `${label} contains an unknown key`);
    }
  }
}

function requireKeys(
  record: Record<string, unknown>,
  required: readonly string[],
  label: string,
): void {
  for (const key of required) {
    if (!(key in record)) {
      fail('INVALID_SCHEMA', `${label} is missing a required key`);
    }
  }
}

function boundedString(value: unknown, field: string, maxLength = 256): string {
  if (typeof value !== 'string') {
    return fail('INVALID_SCHEMA', `${field} must be a non-empty bounded string`);
  }
  const codePoints = [...value].length;
  if (codePoints === 0 || codePoints > maxLength) {
    return fail('INVALID_SCHEMA', `${field} must be a non-empty bounded string`);
  }
  if (CONTROL_CHARACTERS.test(value) || FORMAT_CHARACTERS.test(value)) {
    return fail('INVALID_SCHEMA', `${field} contains a control or format character`);
  }
  return value;
}

function safeIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE_IDENTIFIER.test(value)) {
    return fail('INVALID_SCHEMA', `${field} must be a bounded safe identifier`);
  }
  return value;
}

function boundedPem(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_KEYRING_FILE_BYTES
  ) {
    return fail('INVALID_SCHEMA', `${field} must be a non-empty bounded string`);
  }
  if (PEM_CONTROL_CHARACTERS.test(value)) {
    return fail('INVALID_SCHEMA', `${field} contains a control character`);
  }
  return value;
}

function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_V4.test(value)) {
    return fail('INVALID_UUID', `${field} must be a UUID v4`);
  }
  return value;
}

function nonce(value: unknown): string {
  if (typeof value !== 'string') {
    return fail('INVALID_NONCE', 'nonce must be a base64url string');
  }
  const decoded = Buffer.from(value, 'base64url');
  if (
    decoded.length !== POLICY_NONCE_BYTES ||
    decoded.toString('base64url') !== value
  ) {
    return fail('INVALID_NONCE', `nonce must encode exactly ${POLICY_NONCE_BYTES} bytes`);
  }
  return value;
}

function timestamp(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    return fail('INVALID_TIMESTAMP', `${field} must be an ISO-8601 timestamp`);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
    return fail('INVALID_TIMESTAMP', `${field} must be a canonical ISO-8601 timestamp`);
  }
  return value;
}

function signature(value: unknown): string {
  if (typeof value !== 'string') {
    return fail('INVALID_SIGNATURE', 'signature must be a base64url string');
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.length !== 64 || decoded.toString('base64url') !== value) {
    return fail('INVALID_SIGNATURE', 'signature must encode a 64-byte Ed25519 signature');
  }
  return value;
}

function sequenceValue(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 1
  ) {
    return fail('INVALID_SEQUENCE', 'sequence must be a positive safe integer');
  }
  return value;
}

function keyIdValue(value: unknown): string {
  if (typeof value !== 'string' || !KEY_ID.test(value)) {
    return fail('INVALID_KEY', 'keyId must be a bounded key identifier');
  }
  return value;
}

function resultValue(value: unknown): PolicyAttestationResult {
  if (value !== 'success' && value !== 'failure') {
    return fail('INVALID_RESULT', 'result must be success or failure');
  }
  return value;
}

function reasonValue(value: unknown): PolicyFailureReason {
  if (
    typeof value !== 'string' ||
    !(POLICY_FAILURE_REASONS as readonly string[]).includes(value)
  ) {
    return fail('INVALID_RESULT', 'failure reason is not a bounded failure code');
  }
  return value as PolicyFailureReason;
}

export function validatePolicyBinding(value: unknown): PolicyBinding {
  const record = requireRecord(value, 'policy binding');
  requireKnownKeys(record, BINDING_KEYS, 'policy binding');
  requireKeys(record, BINDING_KEYS, 'policy binding');
  return {
    environment: boundedString(record['environment'], 'environment'),
    brokerCluster: boundedString(record['brokerCluster'], 'brokerCluster'),
    vhost: boundedString(record['vhost'], 'vhost'),
    queue: boundedString(record['queue'], 'queue'),
    policyFingerprint: boundedString(record['policyFingerprint'], 'policyFingerprint'),
  };
}

export function policyBindingsEqual(left: PolicyBinding, right: PolicyBinding): boolean {
  return (
    left.environment === right.environment &&
    left.brokerCluster === right.brokerCluster &&
    left.vhost === right.vhost &&
    left.queue === right.queue &&
    left.policyFingerprint === right.policyFingerprint
  );
}

export function validatePolicyChallenge(value: unknown): PolicyChallenge {
  const record = requireRecord(value, 'challenge');
  requireKnownKeys(record, CHALLENGE_KEYS, 'challenge');
  requireKeys(record, CHALLENGE_KEYS, 'challenge');
  if (record['schema'] !== POLICY_CHALLENGE_SCHEMA) {
    return fail('INVALID_SCHEMA', 'unsupported challenge schema');
  }
  const issuedAt = timestamp(record['issuedAt'], 'issuedAt');
  const expiresAt = timestamp(record['expiresAt'], 'expiresAt');
  const lifetimeMs = Date.parse(expiresAt) - Date.parse(issuedAt);
  if (lifetimeMs <= 0) {
    return fail('INVALID_TIMESTAMP', 'challenge expiry must be after issue time');
  }
  if (lifetimeMs > MAX_POLICY_CHALLENGE_LIFETIME_MS) {
    return fail('INVALID_TIMESTAMP', 'challenge lifetime exceeds the maximum');
  }
  return {
    schema: POLICY_CHALLENGE_SCHEMA,
    challengeId: uuid(record['challengeId'], 'challengeId'),
    nonce: nonce(record['nonce']),
    consumerInstanceId: uuid(record['consumerInstanceId'], 'consumerInstanceId'),
    replicaId: safeIdentifier(record['replicaId'], 'replicaId'),
    expected: validatePolicyBinding(record['expected']),
    issuedAt,
    expiresAt,
  };
}

export function validatePolicyAttestation(value: unknown): PolicyAttestation {
  const record = requireRecord(value, 'attestation');
  requireKnownKeys(record, ATTESTATION_KEYS, 'attestation');
  requireKeys(
    record,
    ATTESTATION_KEYS.filter((key) => key !== 'reason'),
    'attestation',
  );
  if (record['schema'] !== POLICY_ATTESTATION_SCHEMA) {
    return fail('INVALID_SCHEMA', 'unsupported attestation schema');
  }
  const issuedAt = timestamp(record['issuedAt'], 'issuedAt');
  const expiresAt = timestamp(record['expiresAt'], 'expiresAt');
  if (Date.parse(expiresAt) <= Date.parse(issuedAt)) {
    return fail('INVALID_TIMESTAMP', 'attestation expiry must be after issue time');
  }
  const result = resultValue(record['result']);
  let reason: PolicyFailureReason | undefined;
  if (result === 'failure') {
    reason = reasonValue(record['reason']);
  } else if ('reason' in record) {
    return fail('INVALID_RESULT', 'successful attestation must not carry a failure reason');
  }
  const observedRaw = record['observed'];
  const observed =
    observedRaw === null ? null : validatePolicyBinding(observedRaw);
  if (result === 'success' && observed === null) {
    return fail('INVALID_RESULT', 'successful attestation must carry an observed policy binding');
  }
  return {
    schema: POLICY_ATTESTATION_SCHEMA,
    attestationId: uuid(record['attestationId'], 'attestationId'),
    challengeId: uuid(record['challengeId'], 'challengeId'),
    nonce: nonce(record['nonce']),
    consumerInstanceId: uuid(record['consumerInstanceId'], 'consumerInstanceId'),
    replicaId: safeIdentifier(record['replicaId'], 'replicaId'),
    sequence: sequenceValue(record['sequence']),
    result,
    ...(reason === undefined ? {} : { reason }),
    expected: validatePolicyBinding(record['expected']),
    observed,
    keyId: keyIdValue(record['keyId']),
    issuedAt,
    expiresAt,
    signature: signature(record['signature']),
  };
}

function parseJsonDocument(raw: string | Uint8Array, label: string): unknown {
  const byteLength =
    typeof raw === 'string' ? Buffer.byteLength(raw, 'utf8') : raw.byteLength;
  if (byteLength > MAX_POLICY_DOCUMENT_BYTES) {
    return fail('SIZE_LIMIT', `${label} exceeds ${MAX_POLICY_DOCUMENT_BYTES} bytes`);
  }
  const text = typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8');
  try {
    return parseStrictJson(text);
  } catch {
    return fail('INVALID_SCHEMA', `${label} is not valid strict JSON`);
  }
}

export function serializePolicyDocument(value: PolicyChallenge | PolicyAttestation): string {
  const canonical = canonicalizeJson(value as unknown as JsonValue);
  const byteLength = Buffer.byteLength(canonical, 'utf8');
  if (byteLength > MAX_POLICY_DOCUMENT_BYTES) {
    return fail('SIZE_LIMIT', `policy document exceeds ${MAX_POLICY_DOCUMENT_BYTES} bytes`);
  }
  return canonical;
}

export function parsePolicyChallenge(raw: string | Uint8Array): PolicyChallenge {
  return validatePolicyChallenge(parseJsonDocument(raw, 'challenge'));
}

export function parsePolicyAttestation(raw: string | Uint8Array): PolicyAttestation {
  return validatePolicyAttestation(parseJsonDocument(raw, 'attestation'));
}

export function resolvePolicyAttestationTiming(
  overrides: Partial<PolicyAttestationTiming> = {},
): PolicyAttestationTiming {
  for (const key of Object.keys(overrides)) {
    if (!(TIMING_KEYS as readonly string[]).includes(key)) {
      return fail('INVALID_TIMING', 'timing overrides contain an unknown key');
    }
  }
  const timing: PolicyAttestationTiming = {
    ...DEFAULT_POLICY_ATTESTATION_TIMING,
    ...overrides,
  };
  for (const value of Object.values(timing)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      return fail('INVALID_TIMING', 'timing values must be positive safe integers');
    }
  }
  if (timing.watchdogMs > timing.verifierIntervalMs) {
    return fail('INVALID_TIMING', 'watchdog must not exceed the verifier interval');
  }
  if (timing.verificationTimeoutMs > timing.verifierIntervalMs) {
    return fail('INVALID_TIMING', 'verification timeout must not exceed the verifier interval');
  }
  if (timing.startupWaitMs < timing.verifierIntervalMs) {
    return fail('INVALID_TIMING', 'startup wait must cover at least one verifier interval');
  }
  if (timing.attestationTtlMs > timing.challengeLifetimeMs) {
    return fail('INVALID_TIMING', 'attestation TTL must not exceed the challenge lifetime');
  }
  if (timing.attestationTtlMs < timing.verificationTimeoutMs + timing.clockSkewMs) {
    return fail(
      'INVALID_TIMING',
      'attestation TTL must cover the verification timeout plus clock skew',
    );
  }
  if (timing.challengeLifetimeMs > MAX_POLICY_CHALLENGE_LIFETIME_MS) {
    return fail('INVALID_TIMING', 'challenge lifetime exceeds the maximum');
  }
  return timing;
}

function assertEd25519PrivateKey(key: KeyObject): void {
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') {
    fail('INVALID_KEY', 'signing key must be an Ed25519 private key');
  }
}

function canonicalAttestationBytes(attestation: PolicyAttestation): Buffer {
  const { signature: rawSignature, ...unsigned } = attestation;
  void rawSignature;
  return Buffer.from(canonicalizeJson(unsigned as unknown as JsonValue), 'utf8');
}

export interface CreatePolicyChallengeInput {
  readonly consumerInstanceId: string;
  readonly replicaId: string;
  readonly expected: PolicyBinding;
}

export interface CreatePolicyChallengeOptions {
  readonly now?: Date;
  readonly nonce?: () => Buffer;
  readonly id?: () => string;
  readonly timing?: Partial<PolicyAttestationTiming>;
}

export function createPolicyChallenge(
  input: CreatePolicyChallengeInput,
  options: CreatePolicyChallengeOptions = {},
): PolicyChallenge {
  const timing = resolvePolicyAttestationTiming(options.timing);
  const now = options.now ?? new Date();
  if (Number.isNaN(now.getTime())) {
    return fail('INVALID_TIMESTAMP', 'challenge issue time is invalid');
  }
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + timing.challengeLifetimeMs).toISOString();
  const nonceBytes = (options.nonce ?? (() => randomBytes(POLICY_NONCE_BYTES)))();
  if (nonceBytes.length !== POLICY_NONCE_BYTES) {
    return fail('INVALID_NONCE', `nonce source must produce ${POLICY_NONCE_BYTES} bytes`);
  }
  const challenge: PolicyChallenge = {
    schema: POLICY_CHALLENGE_SCHEMA,
    challengeId: (options.id ?? randomUUID)(),
    nonce: nonceBytes.toString('base64url'),
    consumerInstanceId: input.consumerInstanceId,
    replicaId: input.replicaId,
    expected: validatePolicyBinding(input.expected),
    issuedAt,
    expiresAt,
  };
  return validatePolicyChallenge(challenge);
}

export interface SignPolicyAttestationInput {
  readonly challenge: PolicyChallenge;
  readonly expected: PolicyBinding;
  readonly sequence: number;
  readonly result: PolicyAttestationResult;
  readonly observed: PolicyBinding | null;
  readonly reason?: PolicyFailureReason;
  readonly keyId: string;
  readonly now?: Date;
  readonly id?: string;
  readonly timing?: Partial<PolicyAttestationTiming>;
}

export function signPolicyAttestation(
  input: SignPolicyAttestationInput,
  privateKey: KeyObject,
): PolicyAttestation {
  assertEd25519PrivateKey(privateKey);
  const timing = resolvePolicyAttestationTiming(input.timing);
  const challenge = validatePolicyChallenge(input.challenge);
  const expected = validatePolicyBinding(input.expected);
  const observed =
    input.observed === null ? null : validatePolicyBinding(input.observed);
  const result = resultValue(input.result);
  let reason: PolicyFailureReason | undefined;
  if (result === 'failure') {
    reason = reasonValue(input.reason);
  } else if (input.reason !== undefined) {
    return fail('INVALID_RESULT', 'successful attestation must not carry a failure reason');
  }
  if (result === 'success' && observed === null) {
    return fail('INVALID_RESULT', 'successful attestation needs an observed binding');
  }
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) {
    return fail('INVALID_TIMESTAMP', 'attestation issue time is invalid');
  }
  if (now.getTime() >= Date.parse(challenge.expiresAt)) {
    return fail('INVALID_TIMESTAMP', 'challenge has expired');
  }
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + timing.attestationTtlMs).toISOString();
  const unsigned: Omit<PolicyAttestation, 'signature'> = {
    schema: POLICY_ATTESTATION_SCHEMA,
    attestationId: input.id ?? randomUUID(),
    challengeId: challenge.challengeId,
    nonce: challenge.nonce,
    consumerInstanceId: challenge.consumerInstanceId,
    replicaId: challenge.replicaId,
    sequence: sequenceValue(input.sequence),
    result,
    ...(reason === undefined ? {} : { reason }),
    expected,
    observed,
    keyId: keyIdValue(input.keyId),
    issuedAt,
    expiresAt,
  };
  const signed = sign(
    null,
    Buffer.from(canonicalizeJson(unsigned as unknown as JsonValue), 'utf8'),
    privateKey,
  ).toString('base64url');
  return validatePolicyAttestation({ ...unsigned, signature: signed });
}

export type AttestationVerificationCode =
  | 'OK'
  | 'INVALID_ATTESTATION'
  | 'INVALID_CHALLENGE'
  | 'UNKNOWN_KEY'
  | 'INVALID_SIGNATURE'
  | 'CHALLENGE_EXPIRED'
  | 'ATTESTATION_EXPIRED'
  | 'TIMESTAMP_IN_FUTURE'
  | 'TIMESTAMP_ORDER'
  | 'BINDING_MISMATCH'
  | 'INVALID_SEQUENCE'
  | 'SEQUENCE_REPLAY'
  | 'RESULT_INVALID';

export type PolicyAttestationVerification =
  | {
      readonly valid: true;
      readonly code: 'OK';
      readonly attestation: PolicyAttestation;
      readonly result: PolicyAttestationResult;
      readonly reason?: PolicyFailureReason;
    }
  | {
      readonly valid: false;
      readonly code: AttestationVerificationCode;
      readonly detail: string;
    };

export interface VerifyPolicyAttestationInput {
  readonly attestation: PolicyAttestation;
  readonly challenge: PolicyChallenge;
  readonly keyring: ReadonlyMap<string, KeyObject>;
  readonly lastAcceptedSequence: number;
  readonly now?: Date;
  readonly timing?: Partial<PolicyAttestationTiming>;
  readonly expiryTracker?: PolicyAttestationExpiryTracker;
}

function invalidAttestation(
  code: AttestationVerificationCode,
  detail: string,
): PolicyAttestationVerification {
  return { valid: false, code, detail };
}

export function verifyPolicyAttestation(
  input: VerifyPolicyAttestationInput,
): PolicyAttestationVerification {
  let attestation: PolicyAttestation;
  try {
    attestation = validatePolicyAttestation(input.attestation);
  } catch (error) {
    const detail =
      error instanceof PolicyProtocolError ? error.code : 'INVALID_ATTESTATION';
    return invalidAttestation('INVALID_ATTESTATION', detail);
  }
  let challenge: PolicyChallenge;
  try {
    challenge = validatePolicyChallenge(input.challenge);
  } catch (error) {
    const detail =
      error instanceof PolicyProtocolError ? error.code : 'INVALID_CHALLENGE';
    return invalidAttestation('INVALID_CHALLENGE', detail);
  }

  if (
    !Number.isSafeInteger(input.lastAcceptedSequence) ||
    input.lastAcceptedSequence < 0
  ) {
    return invalidAttestation(
      'INVALID_SEQUENCE',
      'last accepted sequence must be a non-negative safe integer',
    );
  }

  const timing = resolvePolicyAttestationTiming(input.timing);
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) {
    return invalidAttestation('TIMESTAMP_ORDER', 'verification time is invalid');
  }
  const nowMs = now.getTime();
  if (
    Date.parse(challenge.expiresAt) - Date.parse(challenge.issuedAt) >
    timing.challengeLifetimeMs
  ) {
    return invalidAttestation(
      'INVALID_CHALLENGE',
      'challenge lifetime exceeds the configured maximum',
    );
  }
  const bytes = canonicalAttestationBytes(attestation);

  const key = input.keyring.get(attestation.keyId);
  if (key === undefined || key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') {
    return invalidAttestation('UNKNOWN_KEY', 'attestation keyId is not in the keyring');
  }
  const signatureValid = verify(
    null,
    bytes,
    key,
    Buffer.from(attestation.signature, 'base64url'),
  );
  if (!signatureValid) {
    return invalidAttestation('INVALID_SIGNATURE', 'Ed25519 signature verification failed');
  }

  const issuedMs = Date.parse(attestation.issuedAt);
  const expiresMs = Date.parse(attestation.expiresAt);
  const challengeIssuedMs = Date.parse(challenge.issuedAt);
  const challengeExpiresMs = Date.parse(challenge.expiresAt);
  if (
    issuedMs > nowMs + timing.clockSkewMs ||
    challengeIssuedMs > nowMs + timing.clockSkewMs
  ) {
    return invalidAttestation('TIMESTAMP_IN_FUTURE', 'timestamp is beyond the clock skew');
  }
  if (
    issuedMs < challengeIssuedMs - timing.clockSkewMs ||
    issuedMs > challengeExpiresMs + timing.clockSkewMs ||
    expiresMs - issuedMs > timing.attestationTtlMs + timing.clockSkewMs
  ) {
    return invalidAttestation('TIMESTAMP_ORDER', 'attestation timestamps are out of order');
  }
  if (challengeExpiresMs <= nowMs) {
    return invalidAttestation('CHALLENGE_EXPIRED', 'challenge has expired');
  }
  if (expiresMs <= nowMs) {
    return invalidAttestation('ATTESTATION_EXPIRED', 'attestation has expired');
  }

  if (
    attestation.challengeId !== challenge.challengeId ||
    attestation.nonce !== challenge.nonce ||
    attestation.consumerInstanceId !== challenge.consumerInstanceId ||
    attestation.replicaId !== challenge.replicaId ||
    !policyBindingsEqual(attestation.expected, challenge.expected)
  ) {
    return invalidAttestation('BINDING_MISMATCH', 'attestation is not bound to the challenge');
  }
  if (attestation.sequence <= input.lastAcceptedSequence) {
    return invalidAttestation('SEQUENCE_REPLAY', 'sequence is not greater than the last accepted value');
  }
  if (
    attestation.result === 'success' &&
    (attestation.observed === null ||
      !policyBindingsEqual(attestation.observed, attestation.expected))
  ) {
    return invalidAttestation('RESULT_INVALID', 'successful attestation observed a different policy');
  }

  input.expiryTracker?.accept(attestation.expiresAt, now);
  return {
    valid: true,
    code: 'OK',
    attestation,
    result: attestation.result,
    ...(attestation.reason === undefined ? {} : { reason: attestation.reason }),
  };
}

interface BoundedFileRead {
  readonly text: string;
  readonly mode: number;
}

/**
 * Open a path without following a final symlink, bound the read from the open
 * handle and re-check the size after reading, so a growing or replaced file
 * cannot escape the maximum.
 */
async function readBoundedRegularFile(
  path: string,
  maxBytes: number,
  label: string,
): Promise<BoundedFileRead> {
  const parentPath = dirname(path);
  const parent = await lstat(parentPath);
  if (parent.isSymbolicLink()) {
    return fail('INVALID_KEY', `${label} parent must not be a symbolic link`);
  }
  if (!parent.isDirectory()) {
    return fail('INVALID_KEY', `${label} parent must be a directory`);
  }
  if ((await realpath(parentPath)) !== resolve(parentPath)) {
    return fail('INVALID_KEY', `${label} parent path resolves through a symbolic link`);
  }
  if ((parent.mode & 0o022) !== 0) {
    return fail('INVALID_KEY', `${label} parent must not be group or world writable`);
  }
  const currentUid = typeof process.getuid === 'function' ? process.getuid() : parent.uid;
  if (parent.uid !== 0 && parent.uid !== currentUid) {
    return fail('INVALID_KEY', `${label} parent must be owned by root or the current uid`);
  }
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    if (isErrno(error, 'ELOOP')) {
      return fail('INVALID_KEY', `${label} must not be a symbolic link`);
    }
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      return fail('INVALID_KEY', `${label} must be a regular file`);
    }
    if (info.size > maxBytes) {
      return fail('SIZE_LIMIT', `${label} exceeds ${maxBytes} bytes`);
    }
    const buffer = Buffer.alloc(maxBytes + 1);
    let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(
        buffer,
        total,
        maxBytes + 1 - total,
        null,
      );
      if (bytesRead === 0) {
        break;
      }
      total += bytesRead;
    }
    if (total > maxBytes) {
      return fail('SIZE_LIMIT', `${label} exceeds ${maxBytes} bytes`);
    }
    return { text: buffer.subarray(0, total).toString('utf8'), mode: info.mode & 0o777 };
  } finally {
    await handle.close();
  }
}

/** Load an operator-only Ed25519 PKCS#8 private key from a mounted secret file. */
export async function loadPrivateSigningKey(path: string): Promise<KeyObject> {
  const file = await readBoundedRegularFile(path, MAX_KEY_FILE_BYTES, 'private key');
  if (file.mode !== 0o400 && file.mode !== 0o600) {
    return fail('INVALID_KEY', 'private key must have exact mode 0400 or 0600');
  }
  let key: KeyObject;
  try {
    key = createPrivateKey(file.text);
  } catch {
    return fail('INVALID_KEY', 'private key is not a valid PKCS#8 key');
  }
  assertEd25519PrivateKey(key);
  return key;
}

interface PublicKeyringEntry {
  readonly keyId: string;
  readonly publicKeyPem: string;
}

function parseKeyring(value: unknown): PublicKeyringEntry[] {
  const record = requireRecord(value, 'public keyring');
  requireKnownKeys(record, ['keys'], 'public keyring');
  requireKeys(record, ['keys'], 'public keyring');
  const keys = record['keys'];
  if (!Array.isArray(keys) || keys.length === 0) {
    return fail('INVALID_KEY', 'public keyring must contain at least one key');
  }
  const entries: PublicKeyringEntry[] = [];
  const seen = new Set<string>();
  for (const item of keys) {
    const entry = requireRecord(item, 'public keyring entry');
    requireKnownKeys(entry, ['keyId', 'publicKeyPem'], 'public keyring entry');
    requireKeys(entry, ['keyId', 'publicKeyPem'], 'public keyring entry');
    const keyId = keyIdValue(entry['keyId']);
    if (seen.has(keyId)) {
      return fail('INVALID_KEY', 'public keyring contains a duplicate keyId');
    }
    seen.add(keyId);
    entries.push({
      keyId,
      publicKeyPem: boundedPem(entry['publicKeyPem'], 'publicKeyPem'),
    });
  }
  return entries;
}

/** A PEM that parses as, or is labelled as, a private key is never a keyring entry. */
function containsPrivateKeyMaterial(pem: string): boolean {
  try {
    createPrivateKey(pem);
    return true;
  } catch {
    return PRIVATE_KEY_PEM.test(pem);
  }
}

/** Load the verifier-signed public keyring. Private keys are never accepted. */
export async function loadPublicKeyring(path: string): Promise<ReadonlyMap<string, KeyObject>> {
  const file = await readBoundedRegularFile(path, MAX_KEYRING_FILE_BYTES, 'public keyring');
  if ((file.mode & 0o022) !== 0) {
    return fail('INVALID_KEY', 'public keyring must not be group or world writable');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.text) as unknown;
  } catch {
    return fail('INVALID_KEY', 'public keyring is not valid JSON');
  }
  const entries = parseKeyring(parsed);
  const keyring = new Map<string, KeyObject>();
  for (const entry of entries) {
    if (containsPrivateKeyMaterial(entry.publicKeyPem)) {
      return fail('INVALID_KEY', 'public keyring must not contain private key material');
    }
    let key: KeyObject;
    try {
      key = createPublicKey(entry.publicKeyPem);
    } catch {
      return fail('INVALID_KEY', 'public keyring contains an invalid public key');
    }
    if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') {
      return fail('INVALID_KEY', 'public keyring keys must be Ed25519 public keys');
    }
    keyring.set(entry.keyId, key);
  }
  return keyring;
}

/**
 * In-process freshness tracker for an accepted attestation. It uses only the
 * injected monotonic clock, so a wall-clock rollback cannot extend validity.
 * The deadline is bounded by both the signed expiry and the configured TTL, so
 * an already-near-expiry attestation does not receive a full fresh TTL.
 */
export class PolicyAttestationExpiryTracker {
  private readonly ttlMs: number;
  private readonly monotonicNow: () => number;
  private deadline: number | null = null;

  constructor(
    ttlMs: number = DEFAULT_POLICY_ATTESTATION_TIMING.attestationTtlMs,
    monotonicNow: () => number = () => performance.now(),
  ) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
      fail('INVALID_TIMING', 'attestation TTL must be a positive safe integer');
    }
    this.ttlMs = ttlMs;
    this.monotonicNow = monotonicNow;
  }

  accept(expiresAt: string | Date, now: Date = new Date()): void {
    const expiresMs =
      typeof expiresAt === 'string' ? Date.parse(expiresAt) : expiresAt.getTime();
    const nowMs = now.getTime();
    if (!Number.isFinite(expiresMs) || Number.isNaN(nowMs)) {
      fail('INVALID_TIMESTAMP', 'expiry tracker requires valid timestamps');
    }
    const remainingMs = Math.max(0, Math.min(this.ttlMs, expiresMs - nowMs));
    this.deadline = this.monotonicNow() + remainingMs;
  }

  reset(): void {
    this.deadline = null;
  }

  isExpired(): boolean {
    return this.deadline === null || this.monotonicNow() >= this.deadline;
  }

  remainingMs(): number {
    if (this.deadline === null) {
      return 0;
    }
    return Math.max(0, this.deadline - this.monotonicNow());
  }

  deadlineMonotonic(): number | null {
    return this.deadline;
  }
}
