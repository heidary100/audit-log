import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertRuntimeTransactionTimeout } from '../../src/config/transaction-timeout.js';
import { appPool, integrationEnabled } from './helpers.js';

describe.skipIf(!integrationEnabled)('audit_app transaction_timeout inheritance', () => {
  let apiPool: Pool;
  let consumerPool: Pool;

  beforeAll(() => {
    apiPool = appPool();
    consumerPool = appPool();
  });

  afterAll(async () => {
    await apiPool.end();
    await consumerPool.end();
  });

  it.each([
    ['API', () => apiPool],
    ['consumer', () => consumerPool],
  ])('verifies the inherited non-zero bound on the %s connection', async (_label, poolOf) => {
    await expect(
      assertRuntimeTransactionTimeout(
        { lagSeconds: 30, transactionTimeoutMs: 25_000 },
        async () => (await poolOf().query('SHOW transaction_timeout')).rows,
      ),
    ).resolves.toBe(25_000);
  });

  it('fails closed when the configured maximum is below the live bound', async () => {
    await expect(
      assertRuntimeTransactionTimeout(
        { lagSeconds: 30, transactionTimeoutMs: 1_000 },
        async () => (await apiPool.query('SHOW transaction_timeout')).rows,
      ),
    ).rejects.toThrow(/greater than INGEST_TRANSACTION_TIMEOUT_MS/);
  });
});
