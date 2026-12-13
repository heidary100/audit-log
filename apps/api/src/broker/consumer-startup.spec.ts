import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startGatedConsumer, startVerifiedConsumer } from './consumer-startup.js';
import type { SpawnFunction } from './policy-startup.js';

describe('startVerifiedConsumer', () => {
  it('starts the consumer only after successful verification with a sanitized environment', () => {
    const spawn = vi
      .fn<SpawnFunction>()
      .mockReturnValueOnce({ status: 0 })
      .mockReturnValueOnce({ status: 7 });
    const env = {
      DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
      RABBITMQ_POLICY_MANAGER_PASSWORD: 'policy-manager-password',
      RABBITMQ_DEFAULT_PASS: 'admin-password',
    };

    const result = startVerifiedConsumer({ env, appDir: '/app/apps/api', spawn });

    expect(result).toEqual({ exitCode: 7, verificationFailed: false });
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawn).toHaveBeenNthCalledWith(
      1,
      'pnpm',
      ['exec', 'tsx', 'scripts/broker-policy.ts', 'verify'],
      { env, stdio: 'inherit', cwd: '/app/apps/api' },
    );
    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'pnpm',
      ['exec', 'tsx', 'scripts/consumer.ts'],
      {
        env: { DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs' },
        stdio: 'inherit',
        cwd: '/app/apps/api',
      },
    );
  });

  it('does not start the consumer when policy verification fails', () => {
    const spawn = vi.fn<SpawnFunction>().mockReturnValue({ status: 2 });
    const result = startVerifiedConsumer({ env: {}, appDir: '/app/apps/api', spawn });

    expect(result.verificationFailed).toBe(true);
    expect(result.exitCode).toBe(1);
    expect(result.message).toMatch(/consumer will not start/);
    expect(spawn).toHaveBeenCalledOnce();
  });

  it('surfaces a thrown spawn error without starting the consumer', () => {
    const spawn = vi.fn<SpawnFunction>().mockImplementation(() => {
      throw new Error('pnpm missing');
    });
    const result = startVerifiedConsumer({ env: {}, appDir: '/app/apps/api', spawn });
    expect(result).toEqual({
      exitCode: 1,
      verificationFailed: true,
      message: 'pnpm missing',
    });
    expect(spawn).toHaveBeenCalledOnce();
  });

  it('stringifies a non-Error thrown spawn failure', () => {
    const spawn = vi.fn<SpawnFunction>().mockImplementation(() => {
      throw 'spawn string failure';
    });
    const result = startVerifiedConsumer({ env: {}, appDir: '/app/apps/api', spawn });
    expect(result).toEqual({
      exitCode: 1,
      verificationFailed: true,
      message: 'spawn string failure',
    });
  });

  it('returns exit code 1 when the consumer child has no status', () => {
    const spawn = vi
      .fn<SpawnFunction>()
      .mockReturnValueOnce({ status: 0 })
      .mockReturnValueOnce({ status: null });
    const result = startVerifiedConsumer({ env: {}, appDir: '/app/apps/api', spawn });
    expect(result).toEqual({ exitCode: 1, verificationFailed: false });
  });

  it('uses the real inherited spawn when none is injected', () => {
    const result = startVerifiedConsumer({ env: {}, appDir: process.cwd() });
    expect(result.verificationFailed).toBe(true);
  });

  it('uses the real inherited spawn on success', () => {
    const result = startVerifiedConsumer({
      env: {},
      appDir: process.cwd(),
      spawn: (command, args) => {
        if (command === 'pnpm' && args.includes('verify')) {
          return { status: 0 };
        }
        return { status: 0 };
      },
    });
    expect(result.verificationFailed).toBe(false);
    expect(result.exitCode).toBe(0);
  });
});

describe('startGatedConsumer', () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('starts the gated consumer with a sanitized environment and no B1 gate', () => {
    const spawn = vi.fn<SpawnFunction>().mockReturnValue({ status: 7 });
    const env = {
      DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
      POLICY_ATTESTATION_KEYRING_FILE: '/run/keys/keyring.json',
      POLICY_ATTESTATION_PRIVATE_KEY_FILE: '/run/secrets/verifier.pem',
      POLICY_ATTESTATION_MANAGEMENT_PASSWORD: 'probe-password',
      POLICY_ATTESTATION_CONSUMER_STATE_FILE: '/run/consumer/accepted.json',
      RABBITMQ_POLICY_MANAGER_PASSWORD: 'policy-manager-password',
    };

    const result = startGatedConsumer({ env, appDir: '/app/apps/api', spawn });

    expect(result).toEqual({ exitCode: 7, verificationFailed: false });
    expect(spawn).toHaveBeenCalledOnce();
    expect(spawn).toHaveBeenCalledWith(
      'pnpm',
      ['exec', 'tsx', 'scripts/consumer.ts'],
      {
        env: {
          DATABASE_URL: 'postgresql://audit_app@127.0.0.1:5433/audit_logs',
          POLICY_ATTESTATION_KEYRING_FILE: '/run/keys/keyring.json',
          POLICY_ATTESTATION_CONSUMER_STATE_FILE: '/run/consumer/accepted.json',
        },
        stdio: 'inherit',
        cwd: '/app/apps/api',
      },
    );
  });

  it('returns exit code 1 when the child has no status', () => {
    const spawn = vi.fn<SpawnFunction>().mockReturnValue({ status: null });
    const result = startGatedConsumer({ env: {}, appDir: '/app/apps/api', spawn });
    expect(result).toEqual({ exitCode: 1, verificationFailed: false });
  });

  it('surfaces a thrown spawn error', () => {
    const spawn = vi.fn<SpawnFunction>().mockImplementation(() => {
      throw new Error('pnpm missing');
    });
    const result = startGatedConsumer({ env: {}, appDir: '/app/apps/api', spawn });
    expect(result).toEqual({
      exitCode: 1,
      verificationFailed: true,
      message: 'pnpm missing',
    });

    const stringSpawn = vi.fn<SpawnFunction>().mockImplementation(() => {
      throw 'spawn string failure';
    });
    expect(
      startGatedConsumer({ env: {}, appDir: '/app/apps/api', spawn: stringSpawn }),
    ).toEqual({
      exitCode: 1,
      verificationFailed: true,
      message: 'spawn string failure',
    });
  });

  it('uses the real inherited spawn when none is injected', () => {
    const appDir = mkdtempSync(join(tmpdir(), 'gated-consumer-'));
    directories.push(appDir);
    const result = startGatedConsumer({ env: {}, appDir });
    expect(result.verificationFailed).toBe(false);
    expect(result.exitCode).toBe(1);
  });
});
