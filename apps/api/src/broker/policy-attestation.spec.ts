import { createSecretKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  chownSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_POLICY_ATTESTATION_TIMING,
  PolicyAttestationExpiryTracker,
  PolicyProtocolError,
  createPolicyChallenge,
  loadPrivateSigningKey,
  loadPublicKeyring,
  parsePolicyAttestation,
  parsePolicyChallenge,
  policyBindingsEqual,
  resolvePolicyAttestationTiming,
  serializePolicyDocument,
  signPolicyAttestation,
  validatePolicyAttestation,
  validatePolicyBinding,
  validatePolicyChallenge,
  verifyPolicyAttestation,
  type PolicyAttestation,
  type PolicyBinding,
  type PolicyChallenge,
  type SignPolicyAttestationInput,
} from './policy-attestation.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const INSTANCE = '11111111-1111-4111-8111-111111111111';
const CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';
const ATTESTATION_ID = '33333333-3333-4333-8333-333333333333';

const binding: PolicyBinding = {
  environment: 'development',
  brokerCluster: 'rabbit@local',
  vhost: '/',
  queue: 'audit.events.ingest',
  policyFingerprint: 'a'.repeat(64),
};

const directories: string[] = [];

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'policy-attestation-'));
  directories.push(directory);
  return directory;
}

function challenge(overrides: Partial<PolicyChallenge> = {}): PolicyChallenge {
  return {
    ...createPolicyChallenge(
      { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
      {
        now: NOW,
        nonce: () => Buffer.alloc(32, 7),
        id: () => CHALLENGE_ID,
      },
    ),
    ...overrides,
  };
}

function keys(): { privateKey: KeyObject; publicKey: KeyObject } {
  return generateKeyPairSync('ed25519');
}

function keyring(publicKey: KeyObject, keyId = 'key-1'): Map<string, KeyObject> {
  return new Map([[keyId, publicKey]]);
}

function signed(
  privateKey: KeyObject,
  overrides: Partial<SignPolicyAttestationInput> = {},
  challengeValue: PolicyChallenge = challenge(),
): PolicyAttestation {
  return signPolicyAttestation(
    {
      challenge: challengeValue,
      expected: binding,
      sequence: 1,
      result: 'success',
      observed: binding,
      keyId: 'key-1',
      now: NOW,
      id: ATTESTATION_ID,
      ...overrides,
    },
    privateKey,
  );
}

function expectCode(run: () => unknown, code: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(PolicyProtocolError);
    expect((error as PolicyProtocolError).code).toBe(code);
    return;
  }
  throw new Error('expected a PolicyProtocolError');
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('challenge creation and validation', () => {
  it('creates a deterministic challenge with a 32-byte nonce and 120s lifetime', () => {
    const value = challenge();
    expect(value).toEqual({
      schema: 'policy-challenge.v1',
      challengeId: CHALLENGE_ID,
      nonce: Buffer.alloc(32, 7).toString('base64url'),
      consumerInstanceId: INSTANCE,
      replicaId: 'replica-1',
      expected: binding,
      issuedAt: NOW.toISOString(),
      expiresAt: '2026-12-13T00:02:00.000Z',
    });
    expect(validatePolicyChallenge(value)).toEqual(value);
  });

  it('uses the CSPRNG, UUID and wall clock by default', () => {
    const value = createPolicyChallenge({
      consumerInstanceId: INSTANCE,
      replicaId: 'replica-1',
      expected: binding,
    });
    expect(value.challengeId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(Buffer.from(value.nonce, 'base64url')).toHaveLength(32);
    expect(new Date(value.expiresAt).getTime() - new Date(value.issuedAt).getTime()).toBe(
      120_000,
    );
  });

  it('honours a challenge-lifetime override', () => {
    const value = createPolicyChallenge(
      { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
      {
        now: NOW,
        timing: {
          challengeLifetimeMs: 5_000,
          attestationTtlMs: 3_000,
          verificationTimeoutMs: 1_000,
          clockSkewMs: 1_000,
        },
      },
    );
    expect(value.expiresAt).toBe('2026-12-13T00:00:05.000Z');
  });

  it('rejects an invalid challenge issue time', () => {
    expectCode(
      () =>
        createPolicyChallenge(
          { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
          { now: new Date(Number.NaN) },
        ),
      'INVALID_TIMESTAMP',
    );
  });

  it('rejects a nonce source with the wrong length', () => {
    expectCode(
      () =>
        createPolicyChallenge(
          { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
          { nonce: () => Buffer.alloc(8) },
        ),
      'INVALID_NONCE',
    );
  });

  it('rejects invalid identifiers and bindings at creation', () => {
    expectCode(
      () =>
        createPolicyChallenge(
          { consumerInstanceId: 'not-a-uuid', replicaId: 'replica-1', expected: binding },
          { now: NOW },
        ),
      'INVALID_UUID',
    );
    expectCode(
      () =>
        createPolicyChallenge(
          { consumerInstanceId: INSTANCE, replicaId: '', expected: binding },
          { now: NOW },
        ),
      'INVALID_SCHEMA',
    );
    expectCode(
      () =>
        createPolicyChallenge(
          {
            consumerInstanceId: INSTANCE,
            replicaId: 'replica-1',
            expected: { ...binding, queue: '' },
          },
          { now: NOW },
        ),
      'INVALID_SCHEMA',
    );
  });

  it('rejects unknown, missing and malformed challenge fields', () => {
    expectCode(() => validatePolicyChallenge(null), 'INVALID_SCHEMA');
    expectCode(() => validatePolicyChallenge([]), 'INVALID_SCHEMA');
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), extra: true }),
      'INVALID_SCHEMA',
    );
    const missing = { ...challenge() } as Record<string, unknown>;
    delete missing['nonce'];
    expectCode(() => validatePolicyChallenge(missing), 'INVALID_SCHEMA');
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), schema: 'policy-challenge.v2' }),
      'INVALID_SCHEMA',
    );
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), challengeId: 'not-a-uuid' }),
      'INVALID_UUID',
    );
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), challengeId: 1 }),
      'INVALID_UUID',
    );
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), nonce: 'short' }),
      'INVALID_NONCE',
    );
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), nonce: 1 }),
      'INVALID_NONCE',
    );
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), nonce: 'A'.repeat(42) }),
      'INVALID_NONCE',
    );
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), replicaId: 'bad\u0000value' }),
      'INVALID_SCHEMA',
    );
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), issuedAt: 'yesterday' }),
      'INVALID_TIMESTAMP',
    );
    expectCode(
      () => validatePolicyChallenge({ ...challenge(), issuedAt: 1 }),
      'INVALID_TIMESTAMP',
    );
    expectCode(
      () =>
        validatePolicyChallenge({
          ...challenge(),
          expiresAt: challenge().issuedAt,
        }),
      'INVALID_TIMESTAMP',
    );
  });

  it('rejects a challenge lifetime beyond the configured maximum', () => {
    expectCode(
      () =>
        validatePolicyChallenge({
          ...challenge(),
          expiresAt: new Date(NOW.getTime() + 400_000).toISOString(),
        }),
      'INVALID_TIMESTAMP',
    );
  });

  it('rejects unsafe replica identifiers while accepting safe ones', () => {
    expect(validatePolicyChallenge(challenge({ replicaId: 'replica-42' })).replicaId).toBe(
      'replica-42',
    );
    for (const replicaId of ['user@example.com', '-leading', 'with space', 'x'.repeat(129)]) {
      expectCode(
        () => validatePolicyChallenge({ ...challenge(), replicaId }),
        'INVALID_SCHEMA',
      );
    }
  });

  it('rejects duplicate keys, lone surrogates and non-finite numbers before canonicalization', () => {
    expectCode(
      () => parsePolicyChallenge('{"schema":"policy-challenge.v1","schema":"policy-challenge.v1"}'),
      'INVALID_SCHEMA',
    );
    expectCode(() => parsePolicyChallenge('{"replicaId":"\\ud800"}'), 'INVALID_SCHEMA');
    expectCode(() => parsePolicyChallenge('{"replicaId":1e999}'), 'INVALID_SCHEMA');
  });

  it('validates every binding field and rejects extra or missing keys', () => {
    expect(validatePolicyBinding(binding)).toEqual(binding);
    expectCode(() => validatePolicyBinding([]), 'INVALID_SCHEMA');
    expectCode(
      () => validatePolicyBinding({ ...binding, extra: 'x' }),
      'INVALID_SCHEMA',
    );
    const missing = { ...binding } as Record<string, unknown>;
    delete missing['queue'];
    expectCode(() => validatePolicyBinding(missing), 'INVALID_SCHEMA');
    expectCode(
      () => validatePolicyBinding({ ...binding, vhost: 1 }),
      'INVALID_SCHEMA',
    );
    expectCode(
      () => validatePolicyBinding({ ...binding, vhost: 'x'.repeat(257) }),
      'INVALID_SCHEMA',
    );
    expectCode(
      () => validatePolicyBinding({ ...binding, environment: 'bad\u0000value' }),
      'INVALID_SCHEMA',
    );
    expect(policyBindingsEqual(binding, { ...binding })).toBe(true);
    expect(policyBindingsEqual(binding, { ...binding, queue: 'other' })).toBe(false);
    for (const field of [
      'environment',
      'brokerCluster',
      'vhost',
      'queue',
      'policyFingerprint',
    ] as const) {
      expect(policyBindingsEqual(binding, { ...binding, [field]: 'different' })).toBe(
        false,
      );
    }
  });

  it('rejects bidi/format controls and counts binding length by code points', () => {
    for (const environment of [
      'dev\u202e',
      'dev\u200b',
      'dev\ufeff',
      'dev\u061c',
      'dev\u0085',
      'dev\u2028',
      'dev\u2029',
    ]) {
      expectCode(
        () => validatePolicyBinding({ ...binding, environment }),
        'INVALID_SCHEMA',
      );
    }
    const emojis = '😀'.repeat(256);
    expect(validatePolicyBinding({ ...binding, environment: emojis }).environment).toBe(
      emojis,
    );
    expectCode(
      () => validatePolicyBinding({ ...binding, environment: '😀'.repeat(257) }),
      'INVALID_SCHEMA',
    );
  });

  it('parses a challenge from text and bytes, and rejects invalid or oversized input', () => {
    const value = challenge();
    const serialized = serializePolicyDocument(value);
    expect(parsePolicyChallenge(serialized)).toEqual(value);
    expect(parsePolicyChallenge(Buffer.from(serialized))).toEqual(value);
    expectCode(() => parsePolicyChallenge('{'), 'INVALID_SCHEMA');
    expectCode(() => parsePolicyChallenge('x'.repeat(9000)), 'SIZE_LIMIT');
    expectCode(
      () => serializePolicyDocument({ ...value, nonce: 'x'.repeat(9000) }),
      'SIZE_LIMIT',
    );
    expect(serialized).toBe(
      `{"challengeId":"${CHALLENGE_ID}","consumerInstanceId":"${INSTANCE}"` +
        `,"expected":{"brokerCluster":"rabbit@local","environment":"development"` +
        `,"policyFingerprint":"${'a'.repeat(64)}","queue":"audit.events.ingest","vhost":"/"}` +
        `,"expiresAt":"2026-12-13T00:02:00.000Z","issuedAt":"2026-12-13T00:00:00.000Z"` +
        `,"nonce":"${Buffer.alloc(32, 7).toString('base64url')}"` +
        `,"replicaId":"replica-1","schema":"policy-challenge.v1"}`,
    );
  });
});

describe('attestation validation', () => {
  const { privateKey } = keys();

  it('accepts a signed success attestation', () => {
    expect(validatePolicyAttestation(signed(privateKey))).toEqual(signed(privateKey));
  });

  it('accepts a signed failure attestation with a bounded reason and null observation', () => {
    const value = signed(privateKey, {
      result: 'failure',
      reason: 'broker_unreachable',
      observed: null,
    });
    expect(value.reason).toBe('broker_unreachable');
    expect(validatePolicyAttestation(value).observed).toBeNull();
  });

  it('accepts a failure attestation with a differing observation', () => {
    const value = signed(privateKey, {
      result: 'failure',
      reason: 'policy_mismatch',
      observed: { ...binding, policyFingerprint: 'b'.repeat(64) },
    });
    expect(value.observed).not.toEqual(value.expected);
  });

  it('rejects malformed attestation shapes', () => {
    const valid = signed(privateKey);
    expectCode(() => validatePolicyAttestation(null), 'INVALID_SCHEMA');
    expectCode(
      () => validatePolicyAttestation({ ...valid, extra: true }),
      'INVALID_SCHEMA',
    );
    const missing = { ...valid } as Record<string, unknown>;
    delete missing['signature'];
    expectCode(() => validatePolicyAttestation(missing), 'INVALID_SCHEMA');
    expectCode(
      () => validatePolicyAttestation({ ...valid, schema: 'policy-attestation.v2' }),
      'INVALID_SCHEMA',
    );
    expectCode(
      () => validatePolicyAttestation({ ...valid, attestationId: 'bad' }),
      'INVALID_UUID',
    );
    expectCode(
      () => validatePolicyAttestation({ ...valid, sequence: 0 }),
      'INVALID_SEQUENCE',
    );
    expectCode(
      () => validatePolicyAttestation({ ...valid, sequence: 1.5 }),
      'INVALID_SEQUENCE',
    );
    expectCode(
      () => validatePolicyAttestation({ ...valid, keyId: 'bad key' }),
      'INVALID_KEY',
    );
    expectCode(
      () => validatePolicyAttestation({ ...valid, signature: 'bad' }),
      'INVALID_SIGNATURE',
    );
    expectCode(
      () => validatePolicyAttestation({ ...valid, signature: 1 }),
      'INVALID_SIGNATURE',
    );
    expectCode(
      () => validatePolicyAttestation({ ...valid, issuedAt: 'not-a-date' }),
      'INVALID_TIMESTAMP',
    );
    expectCode(
      () =>
        validatePolicyAttestation({
          ...valid,
          expiresAt: valid.issuedAt,
        }),
      'INVALID_TIMESTAMP',
    );
    expectCode(
      () => validatePolicyAttestation({ ...valid, result: 'unknown' }),
      'INVALID_RESULT',
    );
    expectCode(
      () =>
        validatePolicyAttestation({
          ...valid,
          result: 'failure',
          observed: null,
        }),
      'INVALID_RESULT',
    );
    expectCode(
      () =>
        validatePolicyAttestation({
          ...valid,
          result: 'failure',
          reason: 'unbounded_reason',
          observed: null,
        }),
      'INVALID_RESULT',
    );
    expectCode(
      () =>
        validatePolicyAttestation({
          ...valid,
          reason: 'broker_unreachable',
        }),
      'INVALID_RESULT',
    );
    expectCode(
      () =>
        validatePolicyAttestation({
          ...valid,
          observed: null,
        }),
      'INVALID_RESULT',
    );
  });

  it('parses an attestation from canonical JSON and rejects invalid input', () => {
    const value = signed(privateKey);
    const serialized = serializePolicyDocument(value);
    expect(parsePolicyAttestation(serialized)).toEqual(value);
    expectCode(() => parsePolicyAttestation('nope'), 'INVALID_SCHEMA');
    expectCode(() => parsePolicyAttestation('x'.repeat(9000)), 'SIZE_LIMIT');
  });

  it('signs with an injected id and emits an Ed25519 signature', () => {
    const value = signed(privateKey);
    expect(value.attestationId).toBe(ATTESTATION_ID);
    expect(Buffer.from(value.signature, 'base64url')).toHaveLength(64);
  });

  it('uses random UUID, current time and default TTL when options are omitted', () => {
    const currentChallenge = createPolicyChallenge({
      consumerInstanceId: INSTANCE,
      replicaId: 'replica-1',
      expected: binding,
    });
    const value = signPolicyAttestation(
      {
        challenge: currentChallenge,
        expected: binding,
        sequence: 1,
        result: 'success',
        observed: binding,
        keyId: 'key-1',
      },
      privateKey,
    );
    expect(value.attestationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(new Date(value.expiresAt).getTime() - new Date(value.issuedAt).getTime()).toBe(
      DEFAULT_POLICY_ATTESTATION_TIMING.attestationTtlMs,
    );
  });

  it('rejects a non-Ed25519 private key and invalid signing input', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expectCode(
      () =>
        signPolicyAttestation(
          {
            challenge: challenge(),
            expected: binding,
            sequence: 1,
            result: 'success',
            observed: binding,
            keyId: 'key-1',
            now: NOW,
          },
          rsa.privateKey,
        ),
      'INVALID_KEY',
    );
    expectCode(
      () => signed(privateKey, { sequence: 0 }),
      'INVALID_SEQUENCE',
    );
    expectCode(
      () => signed(privateKey, { result: 'failure', observed: null }),
      'INVALID_RESULT',
    );
    expectCode(
      () => signed(privateKey, { now: new Date(Number.NaN) }),
      'INVALID_TIMESTAMP',
    );
    expectCode(
      () => signed(privateKey, { observed: null }),
      'INVALID_RESULT',
    );
    expectCode(
      () => signed(privateKey, { keyId: '' }),
      'INVALID_KEY',
    );
    expectCode(
      () => signed(privateKey, { reason: 'policy_missing' }),
      'INVALID_RESULT',
    );
    const shortLived = challenge({
      expiresAt: new Date(NOW.getTime() + 1_000).toISOString(),
    });
    expectCode(
      () => signed(privateKey, { now: new Date(NOW.getTime() + 1_000) }, shortLived),
      'INVALID_TIMESTAMP',
    );
  });
});

describe('attestation verification', () => {
  const { privateKey, publicKey } = keys();

  it('accepts a correctly signed, fresh, bound attestation', () => {
    const value = signed(privateKey);
    const result = verifyPolicyAttestation({
      attestation: value,
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: NOW,
    });
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.code).toBe('OK');
      expect(result.result).toBe('success');
      expect(result.attestation).toEqual(value);
    }
  });

  it('accepts a signed failure result and returns its reason', () => {
    const value = signed(privateKey, {
      result: 'failure',
      reason: 'policy_missing',
      observed: null,
    });
    const result = verifyPolicyAttestation({
      attestation: value,
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: NOW,
    });
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.result).toBe('failure');
      expect(result.reason).toBe('policy_missing');
    }
  });

  it('rejects an invalid schema or challenge', () => {
    expect(
      verifyPolicyAttestation({
        attestation: {} as PolicyAttestation,
        challenge: challenge(),
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'INVALID_ATTESTATION' });
    expect(
      verifyPolicyAttestation({
        attestation: signed(privateKey),
        challenge: {} as PolicyChallenge,
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'INVALID_CHALLENGE' });

    const hostile = { ...challenge() };
    Object.defineProperty(hostile, 'schema', {
      enumerable: true,
      get() {
        throw new Error('hostile challenge accessor');
      },
    });
    expect(
      verifyPolicyAttestation({
        attestation: signed(privateKey),
        challenge: hostile,
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'INVALID_CHALLENGE' });
  });

  it('uses the wall clock when no verification time is supplied', () => {
    const now = new Date();
    const value = createPolicyChallenge(
      { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
      { now, nonce: () => Buffer.alloc(32, 7), id: () => CHALLENGE_ID },
    );
    const attestation = signPolicyAttestation(
      {
        challenge: value,
        expected: binding,
        sequence: 1,
        result: 'success',
        observed: binding,
        keyId: 'key-1',
        now,
      },
      privateKey,
    );
    expect(
      verifyPolicyAttestation({
        attestation,
        challenge: value,
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
      }),
    ).toMatchObject({ valid: true });
  });

  it('rejects an invalid verification clock', () => {
    const result = verifyPolicyAttestation({
      attestation: signed(privateKey),
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: new Date(Number.NaN),
    });
    expect(result).toMatchObject({ valid: false, code: 'TIMESTAMP_ORDER' });
  });

  it('rejects an unknown key, a secret key and a non-Ed25519 keyring entry', () => {
    expect(
      verifyPolicyAttestation({
        attestation: signed(privateKey),
        challenge: challenge(),
        keyring: new Map(),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'UNKNOWN_KEY' });
    expect(
      verifyPolicyAttestation({
        attestation: signed(privateKey),
        challenge: challenge(),
        keyring: new Map([['key-1', createSecretKey(Buffer.alloc(32))]]),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'UNKNOWN_KEY' });
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(
      verifyPolicyAttestation({
        attestation: signed(privateKey),
        challenge: challenge(),
        keyring: keyring(rsa.publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'UNKNOWN_KEY' });
  });

  it('rejects a tampered signature', () => {
    const value = { ...signed(privateKey), sequence: 2 };
    expect(
      verifyPolicyAttestation({
        attestation: value,
        challenge: challenge(),
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'INVALID_SIGNATURE' });
    expect(
      verifyPolicyAttestation({
        attestation: { ...signed(privateKey), signature: Buffer.alloc(64).toString('base64url') },
        challenge: challenge(),
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'INVALID_SIGNATURE' });
  });

  it('rejects a future timestamp', () => {
    const result = verifyPolicyAttestation({
      attestation: signed(privateKey),
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: new Date(NOW.getTime() - 10_000),
    });
    expect(result).toMatchObject({ valid: false, code: 'TIMESTAMP_IN_FUTURE' });
  });

  it('rejects a challenge issued in the future', () => {
    const futureChallenge = challenge({
      issuedAt: new Date(NOW.getTime() + 10_000).toISOString(),
      expiresAt: new Date(NOW.getTime() + 20_000).toISOString(),
    });
    const result = verifyPolicyAttestation({
      attestation: signed(privateKey, {}, futureChallenge),
      challenge: futureChallenge,
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: NOW,
    });
    expect(result).toMatchObject({ valid: false, code: 'TIMESTAMP_IN_FUTURE' });
  });

  it('rejects an expired challenge', () => {
    const result = verifyPolicyAttestation({
      attestation: signed(privateKey),
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: new Date(NOW.getTime() + 130_000),
    });
    expect(result).toMatchObject({ valid: false, code: 'CHALLENGE_EXPIRED' });
  });

  it('rejects a challenge longer than the configured lifetime and accepts the control', () => {
    const longChallenge = createPolicyChallenge(
      { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
      {
        now: NOW,
        nonce: () => Buffer.alloc(32, 7),
        id: () => CHALLENGE_ID,
        timing: { challengeLifetimeMs: 121_000, attestationTtlMs: 90_000 },
      },
    );
    const longAttestation = signed(
      privateKey,
      { timing: { challengeLifetimeMs: 121_000 } },
      longChallenge,
    );
    expect(
      verifyPolicyAttestation({
        attestation: longAttestation,
        challenge: longChallenge,
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
        timing: { challengeLifetimeMs: 120_000 },
      }),
    ).toMatchObject({ valid: false, code: 'INVALID_CHALLENGE' });

    expect(
      verifyPolicyAttestation({
        attestation: signed(privateKey),
        challenge: challenge(),
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: true });
  });

  it('verifies with old and new keys and fails after the old key is removed', () => {
    const oldKey = generateKeyPairSync('ed25519');
    const newKey = generateKeyPairSync('ed25519');
    const value = signPolicyAttestation(
      {
        challenge: challenge(),
        expected: binding,
        sequence: 1,
        result: 'success',
        observed: binding,
        keyId: 'old',
        now: NOW,
        id: ATTESTATION_ID,
      },
      oldKey.privateKey,
    );
    const rotated = new Map([
      ['old', oldKey.publicKey],
      ['new', newKey.publicKey],
    ]);
    expect(
      verifyPolicyAttestation({
        attestation: value,
        challenge: challenge(),
        keyring: rotated,
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: true });
    expect(
      verifyPolicyAttestation({
        attestation: value,
        challenge: challenge(),
        keyring: new Map([['new', newKey.publicKey]]),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'UNKNOWN_KEY' });
  });

  it('rejects an expired attestation', () => {
    const longChallenge = createPolicyChallenge(
      { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
      { now: NOW, nonce: () => Buffer.alloc(32, 7), id: () => CHALLENGE_ID, timing: { challengeLifetimeMs: 300_000 } },
    );
    const result = verifyPolicyAttestation({
      attestation: signed(privateKey, {}, longChallenge),
      challenge: longChallenge,
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: new Date(NOW.getTime() + 100_000),
      timing: { challengeLifetimeMs: 300_000 },
    });
    expect(result).toMatchObject({ valid: false, code: 'ATTESTATION_EXPIRED' });
  });

  it('rejects attestation timestamps before the challenge or beyond the TTL', () => {
    const early = verifyPolicyAttestation({
      attestation: signed(privateKey, { now: new Date(NOW.getTime() - 10_000) }),
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: NOW,
    });
    expect(early).toMatchObject({ valid: false, code: 'TIMESTAMP_ORDER' });

    const longChallenge = createPolicyChallenge(
      { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
      {
        now: NOW,
        nonce: () => Buffer.alloc(32, 7),
        id: () => CHALLENGE_ID,
        timing: { challengeLifetimeMs: 300_000, attestationTtlMs: 200_000 },
      },
    );
    const tooLong = signed(
      privateKey,
      { timing: { challengeLifetimeMs: 300_000, attestationTtlMs: 200_000 } },
      longChallenge,
    );
    const beyond = verifyPolicyAttestation({
      attestation: tooLong,
      challenge: longChallenge,
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: NOW,
      timing: { challengeLifetimeMs: 300_000 },
    });
    expect(beyond).toMatchObject({ valid: false, code: 'TIMESTAMP_ORDER' });
  });

  it('rejects every binding mismatch', () => {
    const verify = (attestation: PolicyAttestation, expectedChallenge: PolicyChallenge) =>
      verifyPolicyAttestation({
        attestation,
        challenge: expectedChallenge,
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      });

    const differentNonce = challenge({
      nonce: Buffer.alloc(32, 9).toString('base64url'),
    });
    const differentInstance = challenge({
      consumerInstanceId: '55555555-5555-4555-8555-555555555555',
    });
    const differentReplica = challenge({ replicaId: 'replica-2' });
    const differentId = challenge({
      challengeId: '44444444-4444-4444-8444-444444444444',
    });
    for (const differentChallenge of [
      differentNonce,
      differentInstance,
      differentReplica,
      differentId,
    ]) {
      const value = signed(privateKey, {}, differentChallenge);
      expect(verify(value, challenge())).toMatchObject({
        valid: false,
        code: 'BINDING_MISMATCH',
      });
    }

    const wrongExpected = signPolicyAttestation(
      {
        challenge: challenge(),
        expected: { ...binding, queue: 'other' },
        sequence: 1,
        result: 'success',
        observed: { ...binding, queue: 'other' },
        keyId: 'key-1',
        now: NOW,
      },
      privateKey,
    );
    expect(verify(wrongExpected, challenge())).toMatchObject({
      valid: false,
      code: 'BINDING_MISMATCH',
    });
  });

  it('rejects a replayed or non-advancing sequence', () => {
    const result = verifyPolicyAttestation({
      attestation: signed(privateKey),
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 1,
      now: NOW,
    });
    expect(result).toMatchObject({ valid: false, code: 'SEQUENCE_REPLAY' });
    expect(
      verifyPolicyAttestation({
        attestation: signed(privateKey),
        challenge: challenge(),
        keyring: keyring(publicKey),
        lastAcceptedSequence: 2,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'SEQUENCE_REPLAY' });
  });

  it('rejects an invalid last accepted sequence', () => {
    for (const lastAcceptedSequence of [-1, 1.5, Number.NaN]) {
      expect(
        verifyPolicyAttestation({
          attestation: signed(privateKey),
          challenge: challenge(),
          keyring: keyring(publicKey),
          lastAcceptedSequence,
          now: NOW,
        }),
      ).toMatchObject({ valid: false, code: 'INVALID_SEQUENCE' });
    }
  });

  it('rejects an attestation issued after the challenge expiry outside the skew', () => {
    // The signature covers attestation fields only. A challenge with the same
    // identity but an earlier expiry proves the timestamp-order guard.
    const earlierChallenge = challenge({
      issuedAt: new Date(NOW.getTime() - 20_000).toISOString(),
      expiresAt: new Date(NOW.getTime() - 6_000).toISOString(),
    });
    const result = verifyPolicyAttestation({
      attestation: signed(privateKey),
      challenge: earlierChallenge,
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: NOW,
    });
    expect(result).toMatchObject({ valid: false, code: 'TIMESTAMP_ORDER' });
  });

  it('updates an injected monotonic expiry tracker only after successful verification', () => {
    const tracker = new PolicyAttestationExpiryTracker(90_000, () => 1_000);
    const accepted = verifyPolicyAttestation({
      attestation: signed(privateKey),
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: NOW,
      expiryTracker: tracker,
    });
    expect(accepted.valid).toBe(true);
    expect(tracker.deadlineMonotonic()).toBe(91_000);

    tracker.reset();
    verifyPolicyAttestation({
      attestation: signed(privateKey),
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 1,
      now: NOW,
      expiryTracker: tracker,
    });
    expect(tracker.isExpired()).toBe(true);
  });

  it('rejects a success attestation with a different observed policy', () => {
    const value = signPolicyAttestation(
      {
        challenge: challenge(),
        expected: binding,
        sequence: 1,
        result: 'success',
        observed: { ...binding, queue: 'other' },
        keyId: 'key-1',
        now: NOW,
      },
      privateKey,
    );
    expect(
      verifyPolicyAttestation({
        attestation: value,
        challenge: challenge(),
        keyring: keyring(publicKey),
        lastAcceptedSequence: 0,
        now: NOW,
      }),
    ).toMatchObject({ valid: false, code: 'RESULT_INVALID' });
  });

  it('treats a non-protocol error as an invalid attestation', () => {
    const hostile = { ...signed(privateKey) };
    Object.defineProperty(hostile, 'schema', {
      enumerable: true,
      get() {
        throw new Error('hostile accessor');
      },
    });
    const result = verifyPolicyAttestation({
      attestation: hostile,
      challenge: challenge(),
      keyring: keyring(publicKey),
      lastAcceptedSequence: 0,
      now: NOW,
    });
    expect(result).toMatchObject({ valid: false, code: 'INVALID_ATTESTATION' });
  });
});

describe('key loading and rotation', () => {
  const { privateKey, publicKey } = keys();

  function writePrivate(mode: number, pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string): string {
    const path = join(tempDirectory(), 'signing.pem');
    writeFileSync(path, pem, { mode });
    return path;
  }

  it('loads a 0600 Ed25519 PKCS#8 private key', async () => {
    const loaded = await loadPrivateSigningKey(writePrivate(0o600));
    expect(loaded.type).toBe('private');
    expect(loaded.asymmetricKeyType).toBe('ed25519');
  });

  it('accepts a 0400 private key file', async () => {
    const loaded = await loadPrivateSigningKey(writePrivate(0o400));
    expect(loaded.asymmetricKeyType).toBe('ed25519');
  });

  it('rejects non-exact, malformed, non-Ed25519, oversized and symlink private keys', async () => {
    await expect(loadPrivateSigningKey(writePrivate(0o644))).rejects.toThrow(/exact mode/);
    await expect(loadPrivateSigningKey(writePrivate(0o640))).rejects.toThrow(/exact mode/);
    await expect(loadPrivateSigningKey(writePrivate(0o500))).rejects.toThrow(/exact mode/);
    await expect(loadPrivateSigningKey(writePrivate(0o600, 'not a key'))).rejects.toThrow(
      /PKCS#8/,
    );
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await expect(
      loadPrivateSigningKey(
        writePrivate(0o600, rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string),
      ),
    ).rejects.toThrow(/Ed25519/);
    const oversized = join(tempDirectory(), 'oversized.pem');
    writeFileSync(oversized, 'x'.repeat(20_000), { mode: 0o600 });
    await expect(loadPrivateSigningKey(oversized)).rejects.toThrow(/exceeds/);

    const directory = join(tempDirectory(), 'private-key-parent');
    mkdirSync(directory, { mode: 0o700 });
    const target = join(directory, 'target.pem');
    writeFileSync(target, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, {
      mode: 0o600,
    });
    const link = join(directory, 'link.pem');
    symlinkSync(target, link);
    await expect(loadPrivateSigningKey(link)).rejects.toThrow(/symbolic link/);

    await expect(
      loadPrivateSigningKey(join(directory, 'missing.pem')),
    ).rejects.toThrow(/ENOENT/);
    await expect(loadPrivateSigningKey(directory)).rejects.toThrow(/regular file/);
  });

  it.skipIf(process.platform !== 'linux')('bounds a file that reports a small size and then grows', async () => {
    // `/proc` files report size 0 but can yield more than the read bound. The
    // bounded read must reject the over-read instead of escaping the limit.
    await expect(
      loadPrivateSigningKey(`/proc/${process.pid}/smaps`),
    ).rejects.toThrow(/exceeds/);
  });

  it.skipIf(process.platform !== 'linux')('rejects a FIFO key without blocking', async () => {
    const directory = tempDirectory();
    const fifo = join(directory, 'signing.pem');
    execFileSync('mkfifo', [fifo]);
    await expect(loadPrivateSigningKey(fifo)).rejects.toThrow(/regular file/);
  });

  it('rejects a parent reached through an intermediate symlink', async () => {
    const root = tempDirectory();
    const real = join(root, 'real');
    mkdirSync(real, { mode: 0o700 });
    const nested = join(real, 'nested');
    mkdirSync(nested, { mode: 0o700 });
    const keyPath = join(nested, 'signing.pem');
    writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, {
      mode: 0o600,
    });
    const link = join(root, 'link');
    symlinkSync(real, link);
    await expect(
      loadPrivateSigningKey(join(link, 'nested', 'signing.pem')),
    ).rejects.toThrow(/parent path resolves through a symbolic link/);
  });

  it('rejects a key parent owned by another uid', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'getuid');
    if (descriptor === undefined || typeof process.getuid !== 'function') {
      return;
    }
    const directory = tempDirectory();
    const keyPath = join(directory, 'signing.pem');
    writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, {
      mode: 0o600,
    });
    const uid = process.getuid();
    if (uid === 0) {
      chownSync(directory, 65534, 65534);
    }
    Object.defineProperty(process, 'getuid', {
      value: () => uid + 1,
      configurable: true,
    });
    try {
      await expect(loadPrivateSigningKey(keyPath)).rejects.toThrow(
        /owned by root or the current uid/,
      );
    } finally {
      Object.defineProperty(process, 'getuid', descriptor);
    }
  });

  it('accepts a parent when the platform exposes no uid source', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'getuid');
    const directory = tempDirectory();
    const keyPath = join(directory, 'signing.pem');
    writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, {
      mode: 0o600,
    });
    Object.defineProperty(process, 'getuid', { value: undefined, configurable: true });
    try {
      await expect(loadPrivateSigningKey(keyPath)).resolves.toMatchObject({
        type: 'private',
      });
    } finally {
      if (descriptor !== undefined) {
        Object.defineProperty(process, 'getuid', descriptor);
      }
    }
  });

  it('rejects key parents that are group or world writable', async () => {
    const directory = tempDirectory();
    chmodSync(directory, 0o777);
    const privatePath = join(directory, 'signing.pem');
    writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, {
      mode: 0o600,
    });
    await expect(loadPrivateSigningKey(privatePath)).rejects.toThrow(
      /parent must not be group or world writable/,
    );
    const keyringPath = join(directory, 'keyring.json');
    writeFileSync(
      keyringPath,
      JSON.stringify({ keys: [entry(publicKey)] }),
      { mode: 0o644 },
    );
    await expect(loadPublicKeyring(keyringPath)).rejects.toThrow(
      /parent must not be group or world writable/,
    );
  });

  it('rejects a non-directory key parent', async () => {
    const directory = tempDirectory();
    const blocker = join(directory, 'blocker');
    writeFileSync(blocker, 'x', { mode: 0o600 });
    await expect(
      loadPrivateSigningKey(join(blocker, 'signing.pem')),
    ).rejects.toThrow(/parent must be a directory/);
  });

  it('rejects symlinked key and keyring parents', async () => {
    const directory = tempDirectory();
    const real = join(directory, 'real');
    mkdirSync(real, { mode: 0o700 });
    const privatePath = join(real, 'signing.pem');
    writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, {
      mode: 0o600,
    });
    const keyringPath = join(real, 'keyring.json');
    writeFileSync(
      keyringPath,
      JSON.stringify({ keys: [entry(publicKey)] }),
      { mode: 0o644 },
    );
    const link = join(directory, 'link');
    symlinkSync(real, link);
    await expect(
      loadPrivateSigningKey(join(link, 'signing.pem')),
    ).rejects.toThrow(/parent must not be a symbolic link/);
    await expect(
      loadPublicKeyring(join(link, 'keyring.json')),
    ).rejects.toThrow(/parent must not be a symbolic link/);
  });

  function writeKeyring(body: unknown, mode = 0o644): string {
    const path = join(tempDirectory(), 'keyring.json');
    writeFileSync(path, JSON.stringify(body), { mode });
    return path;
  }

  function entry(key: KeyObject, keyId = 'key-1'): { keyId: string; publicKeyPem: string } {
    return { keyId, publicKeyPem: key.export({ type: 'spki', format: 'pem' }) as string };
  }

  it('loads a public keyring and supports rotation', async () => {
    const next = keys();
    const path = writeKeyring({
      keys: [entry(publicKey, 'old'), entry(next.publicKey, 'new')],
    });
    const loaded = await loadPublicKeyring(path);
    expect([...loaded.keys()]).toEqual(['old', 'new']);
    const oldOnly = await loadPublicKeyring(writeKeyring({ keys: [entry(publicKey, 'old')] }));
    expect(oldOnly.has('old')).toBe(true);
    expect(oldOnly.has('new')).toBe(false);
  });

  it('rejects malformed, duplicate, empty, invalid and non-Ed25519 keyrings', async () => {
    await expect(
      loadPublicKeyring(writeKeyring({ keys: [] })),
    ).rejects.toThrow(/at least one key/);
    await expect(
      loadPublicKeyring(writeKeyring({ keys: [entry(publicKey), entry(publicKey)] })),
    ).rejects.toThrow(/duplicate/);
    await expect(
      loadPublicKeyring(writeKeyring({ keys: [{ keyId: 'key-1' }] })),
    ).rejects.toThrow(/missing/);
    await expect(
      loadPublicKeyring(
        writeKeyring({ keys: [{ ...entry(publicKey), extra: true }] }),
      ),
    ).rejects.toThrow(/unknown key/);
    await expect(
      loadPublicKeyring(writeKeyring({ keys: [{ keyId: 'bad key', publicKeyPem: 'x' }] })),
    ).rejects.toThrow(/keyId/);
    await expect(
      loadPublicKeyring(writeKeyring({ keys: [entry(publicKey, 'key-1')], extra: true })),
    ).rejects.toThrow(/unknown key/);
    await expect(loadPublicKeyring(writeKeyring({ nope: true }))).rejects.toThrow(/unknown key/);
    await expect(loadPublicKeyring(writeKeyring({ keys: 'nope' }))).rejects.toThrow(
      /at least one key/,
    );
    await expect(
      loadPublicKeyring(writeKeyring({ keys: [{ keyId: 'key-1', publicKeyPem: 'nope' }] })),
    ).rejects.toThrow(/invalid public key/);
    await expect(
      loadPublicKeyring(
        writeKeyring({ keys: [{ keyId: 'key-1', publicKeyPem: 'bad\u0000pem' }] }),
      ),
    ).rejects.toThrow(/control character/);
    await expect(
      loadPublicKeyring(
        writeKeyring({ keys: [{ keyId: 'key-1', publicKeyPem: 1 }] }),
      ),
    ).rejects.toThrow(/bounded string/);
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await expect(
      loadPublicKeyring(writeKeyring({ keys: [entry(rsa.publicKey)] })),
    ).rejects.toThrow(/Ed25519/);

    const jsonPath = join(tempDirectory(), 'invalid.json');
    writeFileSync(jsonPath, '{', { mode: 0o600 });
    await expect(loadPublicKeyring(jsonPath)).rejects.toThrow(/valid JSON/);

    const oversized = join(tempDirectory(), 'oversized.json');
    writeFileSync(oversized, 'x'.repeat(70_000), { mode: 0o600 });
    await expect(loadPublicKeyring(oversized)).rejects.toThrow(/exceeds/);

    const directory = tempDirectory();
    const link = join(directory, 'link.json');
    symlinkSync(writeKeyring({ keys: [entry(publicKey)] }), link);
    await expect(loadPublicKeyring(link)).rejects.toThrow(/symbolic link/);
  });

  it('accepts a 0600 public keyring', async () => {
    const loaded = await loadPublicKeyring(
      writeKeyring({ keys: [entry(publicKey)] }, 0o600),
    );
    expect(loaded.size).toBe(1);
  });

  it('rejects group/world-writable keyrings and private-key material', async () => {
    const groupWritable = writeKeyring({ keys: [entry(publicKey)] });
    chmodSync(groupWritable, 0o664);
    await expect(loadPublicKeyring(groupWritable)).rejects.toThrow(
      /group or world writable/,
    );

    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    await expect(
      loadPublicKeyring(
        writeKeyring({ keys: [{ keyId: 'key-1', publicKeyPem: privatePem }] }),
      ),
    ).rejects.toThrow(/private key material/);

    const unparsablePrivateLabel =
      '-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----\n';
    await expect(
      loadPublicKeyring(
        writeKeyring({
          keys: [{ keyId: 'key-1', publicKeyPem: unparsablePrivateLabel }],
        }),
      ),
    ).rejects.toThrow(/private key material/);
  });
});

describe('timing and monotonic expiry', () => {
  it('exposes the development defaults', () => {
    expect(DEFAULT_POLICY_ATTESTATION_TIMING).toEqual({
      verifierIntervalMs: 30_000,
      verificationTimeoutMs: 10_000,
      attestationTtlMs: 90_000,
      challengeLifetimeMs: 120_000,
      startupWaitMs: 90_000,
      watchdogMs: 5_000,
      clockSkewMs: 5_000,
    });
  });

  it('merges valid overrides', () => {
    expect(resolvePolicyAttestationTiming({ watchdogMs: 1_000 })).toMatchObject({
      watchdogMs: 1_000,
      verifierIntervalMs: 30_000,
    });
  });

  it('rejects unknown and non-integer timing overrides', () => {
    expectCode(
      () => resolvePolicyAttestationTiming({ watchdogMs: 0 }),
      'INVALID_TIMING',
    );
    expectCode(
      () => resolvePolicyAttestationTiming({ watchdogMs: 1.5 }),
      'INVALID_TIMING',
    );
    expectCode(
      () =>
        resolvePolicyAttestationTiming({
          unknownKey: 1,
        } as unknown as Partial<typeof DEFAULT_POLICY_ATTESTATION_TIMING>),
      'INVALID_TIMING',
    );
  });

  it('enforces the documented timing relationships', () => {
    // watchdog <= interval
    expectCode(
      () =>
        resolvePolicyAttestationTiming({
          verifierIntervalMs: 1_000,
          watchdogMs: 2_000,
        }),
      'INVALID_TIMING',
    );
    // verification timeout <= interval
    expectCode(
      () =>
        resolvePolicyAttestationTiming({
          verifierIntervalMs: 1_000,
          watchdogMs: 1_000,
          verificationTimeoutMs: 2_000,
        }),
      'INVALID_TIMING',
    );
    // startup wait >= interval
    expectCode(
      () => resolvePolicyAttestationTiming({ verifierIntervalMs: 100_000 }),
      'INVALID_TIMING',
    );
    // TTL <= challenge lifetime
    expectCode(
      () => resolvePolicyAttestationTiming({ challengeLifetimeMs: 80_000 }),
      'INVALID_TIMING',
    );
    // skew < TTL
    expectCode(
      () => resolvePolicyAttestationTiming({ attestationTtlMs: 5_000 }),
      'INVALID_TIMING',
    );
    // TTL covers the verification timeout plus skew
    expectCode(
      () =>
        resolvePolicyAttestationTiming({
          challengeLifetimeMs: 10_000,
          attestationTtlMs: 5_000,
          verificationTimeoutMs: 10_000,
          clockSkewMs: 1_000,
        }),
      'INVALID_TIMING',
    );
    // challenge lifetime <= absolute maximum
    expectCode(
      () => resolvePolicyAttestationTiming({ challengeLifetimeMs: 400_000 }),
      'INVALID_TIMING',
    );
  });

  it('accepts a fully consistent override set', () => {
    expect(
      resolvePolicyAttestationTiming({
        verifierIntervalMs: 1_000,
        watchdogMs: 500,
        verificationTimeoutMs: 500,
        startupWaitMs: 1_000,
        challengeLifetimeMs: 10_000,
        attestationTtlMs: 5_000,
        clockSkewMs: 1_000,
      }),
    ).toEqual({
      verifierIntervalMs: 1_000,
      watchdogMs: 500,
      verificationTimeoutMs: 500,
      startupWaitMs: 1_000,
      challengeLifetimeMs: 10_000,
      attestationTtlMs: 5_000,
      clockSkewMs: 1_000,
    });
  });

  it('bounds the monotonic deadline by the signed expiry and the TTL', () => {
    let monotonic = 1_000;
    const tracker = new PolicyAttestationExpiryTracker(90_000, () => monotonic);
    expect(tracker.isExpired()).toBe(true);
    expect(tracker.remainingMs()).toBe(0);
    expect(tracker.deadlineMonotonic()).toBeNull();

    const wallNow = new Date('2026-12-13T00:00:00.000Z');
    tracker.accept(new Date(wallNow.getTime() + 90_000), wallNow);
    expect(tracker.deadlineMonotonic()).toBe(91_000);
    expect(tracker.isExpired()).toBe(false);
    expect(tracker.remainingMs()).toBe(90_000);

    monotonic = 90_999;
    expect(tracker.isExpired()).toBe(false);
    expect(tracker.remainingMs()).toBe(1);
    monotonic = 91_000;
    expect(tracker.isExpired()).toBe(true);
    expect(tracker.remainingMs()).toBe(0);

    // A near-expiry signed document gets only its remaining validity, not a
    // fresh full TTL.
    tracker.accept(new Date(wallNow.getTime() + 10_000), wallNow);
    expect(tracker.deadlineMonotonic()).toBe(101_000);
    expect(tracker.remainingMs()).toBe(10_000);

    tracker.reset();
    expect(tracker.isExpired()).toBe(true);
    expect(tracker.deadlineMonotonic()).toBeNull();
  });

  it('does not extend validity when the wall clock rolls back', () => {
    let wall = new Date('2026-12-13T00:00:00.000Z');
    let monotonic = 0;
    const tracker = new PolicyAttestationExpiryTracker(90_000, () => monotonic);
    tracker.accept(new Date(wall.getTime() + 90_000), wall);
    const deadline = tracker.deadlineMonotonic();
    expect(deadline).toBe(90_000);

    // The tracker never reads the wall clock after acceptance, so a rollback
    // cannot move the deadline or extend the remaining validity.
    wall = new Date('2026-12-12T23:00:00.000Z');
    expect(tracker.deadlineMonotonic()).toBe(deadline);
    expect(tracker.remainingMs()).toBe(90_000);
    monotonic = 89_999;
    expect(tracker.remainingMs()).toBe(1);
    monotonic = 90_000;
    expect(tracker.isExpired()).toBe(true);
  });

  it('accepts a canonical signed expiry string', () => {
    const tracker = new PolicyAttestationExpiryTracker(90_000, () => 0);
    tracker.accept('2026-12-13T00:01:30.000Z', new Date('2026-12-13T00:00:00.000Z'));
    expect(tracker.deadlineMonotonic()).toBe(90_000);
  });

  it('uses the default monotonic clock and TTL', () => {
    const tracker = new PolicyAttestationExpiryTracker();
    tracker.accept(new Date(Date.now() + 90_000));
    expect(tracker.isExpired()).toBe(false);
    expect(tracker.remainingMs()).toBeGreaterThan(0);
  });

  it('rejects an invalid tracker TTL or timestamp', () => {
    expectCode(() => new PolicyAttestationExpiryTracker(0), 'INVALID_TIMING');
    expectCode(() => new PolicyAttestationExpiryTracker(-1), 'INVALID_TIMING');
    const tracker = new PolicyAttestationExpiryTracker();
    expectCode(() => tracker.accept('not-a-date'), 'INVALID_TIMESTAMP');
    expectCode(() => tracker.accept(new Date(Number.NaN)), 'INVALID_TIMESTAMP');
  });
});
