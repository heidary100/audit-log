import { describe, expect, it, vi } from 'vitest';
import {
  PolicyVerificationGateError,
  runPolicyVerificationGate,
  sanitizeConsumerEnvironment,
  stripConsumerOperatorEnvironment,
  type SpawnFunction,
} from './policy-startup.js';

describe('sanitizeConsumerEnvironment', () => {
  it('removes every operator-only key and keeps runtime values', () => {
    const sanitized = sanitizeConsumerEnvironment({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
      AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev@127.0.0.1:5672',
      RABBITMQ_DEFAULT_USER: 'audit',
      RABBITMQ_POLICY_MANAGER_USER: 'audit-policy-manager',
      RABBITMQ_POLICY_MANAGER_PASSWORD: 'policy-manager-password',
      RABBITMQ_POLICY_MANAGEMENT_URL: 'http://127.0.0.1:15672',
      RABBITMQ_POLICY_AUDIT_FILE: '/tmp/opencode/audit.jsonl',
      RABBITMQ_POLICY_APPROVAL_REFERENCE: 'AUDIT-REF',
      KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD: 'secret',
      POLICY_ATTESTATION_PRIVATE_KEY_FILE: '/run/secrets/verifier.pem',
      POLICY_ATTESTATION_SEQUENCE_FILE: '/run/verifier/sequence.json',
      POLICY_ATTESTATION_LOCK_FILE: '/run/verifier/verifier.lock',
      POLICY_ATTESTATION_MANAGEMENT_URL: 'http://127.0.0.1:15672',
      POLICY_ATTESTATION_MANAGEMENT_USER: 'probe',
      POLICY_ATTESTATION_MANAGEMENT_PASSWORD: 'probe-password',
      POLICY_ATTESTATION_AUDIT_FILE: '/tmp/opencode/verifier-audit.jsonl',
      POLICY_ATTESTATION_KEYRING_FILE: '/run/keys/keyring.json',
      UNRELATED: 'keep',
    });

    expect(sanitized).toEqual({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
      AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev@127.0.0.1:5672',
      POLICY_ATTESTATION_KEYRING_FILE: '/run/keys/keyring.json',
      UNRELATED: 'keep',
    });
  });

  it('strips operator-only keys from a process environment in place', () => {
    const env: NodeJS.ProcessEnv = {
      DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
      RABBITMQ_POLICY_MANAGER_PASSWORD: 'policy-manager-password',
      POLICY_ATTESTATION_PRIVATE_KEY_FILE: '/run/secrets/verifier.pem',
      POLICY_ATTESTATION_MANAGEMENT_PASSWORD: 'probe-password',
    };
    stripConsumerOperatorEnvironment(env);
    expect(env).toEqual({
      DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
    });
  });
});

describe('runPolicyVerificationGate', () => {
  it('runs verify with the operator environment and returns a sanitized environment', () => {
    const spawn = vi.fn<SpawnFunction>(() => ({ status: 0 }));
    const env = {
      RABBITMQ_POLICY_MANAGER_PASSWORD: 'policy-manager-password',
      DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
    };
    const result = runPolicyVerificationGate({
      env,
      command: 'pnpm',
      args: ['exec', 'tsx', 'scripts/broker-policy.ts', 'verify'],
      cwd: '/app/apps/api',
      spawn,
    });

    expect(spawn).toHaveBeenCalledWith(
      'pnpm',
      ['exec', 'tsx', 'scripts/broker-policy.ts', 'verify'],
      { env, stdio: 'inherit', cwd: '/app/apps/api' },
    );
    expect(result).toEqual({
      DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
    });
  });

  it('omits cwd when none is provided', () => {
    const spawn = vi.fn<SpawnFunction>(() => ({ status: 0 }));
    runPolicyVerificationGate({ env: {}, command: 'verify', args: [], spawn });
    expect(spawn).toHaveBeenCalledWith('verify', [], { env: {}, stdio: 'inherit' });
  });

  it.each([1, null])('fails closed on a non-zero or unknown status %s', (status) => {
    const spawn = vi.fn<SpawnFunction>(() => ({ status }));
    expect(() =>
      runPolicyVerificationGate({ env: {}, command: 'verify', args: [], spawn }),
    ).toThrow(PolicyVerificationGateError);
  });

  it('uses the real spawn for a successful gate', () => {
    const result = runPolicyVerificationGate({
      env: { NODE_ENV: 'test' },
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
    });
    expect(result).toEqual({ NODE_ENV: 'test' });
  });

  it('uses the real spawn for a failing gate', () => {
    expect(() =>
      runPolicyVerificationGate({
        env: {},
        command: process.execPath,
        args: ['-e', 'process.exit(3)'],
      }),
    ).toThrow(PolicyVerificationGateError);
  });

  it('uses the real spawn with an explicit cwd', () => {
    const result = runPolicyVerificationGate({
      env: {},
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: process.cwd(),
    });
    expect(result).toEqual({});
  });
});
