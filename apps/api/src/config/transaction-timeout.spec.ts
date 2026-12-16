import { describe, expect, it } from 'vitest';
import {
  assertRuntimeTransactionTimeout,
  assertVisibilityHorizon,
  buildPgRuntimeTimeoutOptions,
  deriveTransactionTimeoutSetting,
  parseServerVersionNum,
  parseTransactionTimeoutSetting,
  verifyTransactionTimeout,
  type SqlRows,
} from './transaction-timeout.js';

function rowsReturning(value: unknown): SqlRows {
  return async () => [{ transaction_timeout: value }];
}

describe('deriveTransactionTimeoutSetting', () => {
  it('derives the PostgreSQL setting from milliseconds', () => {
    expect(deriveTransactionTimeoutSetting(25_000)).toBe('25000ms');
  });

  it.each([0, -1, 1.5])('rejects %s', (value) => {
    expect(() => deriveTransactionTimeoutSetting(value)).toThrow(/positive integer/);
  });
});

describe('buildPgRuntimeTimeoutOptions', () => {
  it('builds statement and idle-in-transaction session timeout flags', () => {
    expect(buildPgRuntimeTimeoutOptions(25_000)).toBe(
      '-c statement_timeout=25000ms -c idle_in_transaction_session_timeout=25000ms',
    );
  });

  it('rejects non-positive timeouts', () => {
    expect(() => buildPgRuntimeTimeoutOptions(0)).toThrow(/positive integer/);
  });
});

describe('assertVisibilityHorizon', () => {
  it('accepts a lag strictly greater than the transaction duration', () => {
    expect(() =>
      assertVisibilityHorizon({ lagSeconds: 30, transactionTimeoutMs: 25_000 }),
    ).not.toThrow();
  });

  it.each([1, 25])('rejects a lag of %s seconds against 25000ms (equality/below)', (lag) => {
    expect(() => assertVisibilityHorizon({ lagSeconds: lag, transactionTimeoutMs: 25_000 })).toThrow(
      /strictly greater/,
    );
  });

  it.each([0, -1, 1.5])('rejects a lag of %s', (lagSeconds) => {
    expect(() => assertVisibilityHorizon({ lagSeconds, transactionTimeoutMs: 1 })).toThrow(
      /INGEST_VISIBILITY_LAG_SECONDS must be a positive integer/,
    );
  });

  it.each([0, -1, 1.5])('rejects a transaction timeout of %s', (transactionTimeoutMs) => {
    expect(() => assertVisibilityHorizon({ lagSeconds: 30, transactionTimeoutMs })).toThrow(
      /INGEST_TRANSACTION_TIMEOUT_MS must be a positive integer/,
    );
  });
});

describe('parseTransactionTimeoutSetting', () => {
  it.each([
    ['0', 0],
    ['25s', 25_000],
    ['25000ms', 25_000],
    ['1min', 60_000],
    ['1h', 3_600_000],
    ['1d', 86_400_000],
    ['1000', 1_000],
    ['1.5s', 1_500],
    ['500us', 0.5],
  ])('parses %s', (raw, expected) => {
    expect(parseTransactionTimeoutSetting(raw)).toBe(expected);
  });

  it('rejects a non-finite duration', () => {
    expect(() => parseTransactionTimeoutSetting(`${'9'.repeat(400)}s`)).toThrow(
      /not a valid duration/,
    );
  });

  it.each([undefined, '', '   ', 'abc', '25 fortnights'])('rejects %s', (raw) => {
    expect(() => parseTransactionTimeoutSetting(raw)).toThrow();
  });

  it('rejects a missing/empty value with the documented message', () => {
    expect(() => parseTransactionTimeoutSetting(undefined)).toThrow(
      /transaction_timeout is missing or empty/,
    );
  });
});

describe('parseServerVersionNum', () => {
  it('parses positive integer numbers and digit strings', () => {
    expect(parseServerVersionNum(170_000)).toBe(170_000);
    expect(parseServerVersionNum('160004')).toBe(160_004);
    expect(parseServerVersionNum(' 180007 ')).toBe(180_007);
  });

  it.each([undefined, null, 0, -1, 16.5, '', '0', 'abc', '16.4'])(
    'returns undefined for %s',
    (raw) => {
      expect(parseServerVersionNum(raw)).toBeUndefined();
    },
  );
});

describe('verifyTransactionTimeout', () => {
  it('accepts a non-zero value no greater than the maximum on PostgreSQL 17+', async () => {
    await expect(verifyTransactionTimeout(rowsReturning('25s'), 25_000)).resolves.toBe(25_000);
    await expect(verifyTransactionTimeout(rowsReturning('1s'), 25_000)).resolves.toBe(1_000);
    await expect(
      verifyTransactionTimeout(
        async () => [{ server_version_num: 170_000, transaction_timeout: '25s' }],
        25_000,
      ),
    ).resolves.toBe(25_000);
  });

  it('enforces statement_timeout and idle_in_transaction_session_timeout on PostgreSQL 16', async () => {
    await expect(
      verifyTransactionTimeout(
        async () => [
          {
            server_version_num: 160_004,
            transaction_timeout: null,
            statement_timeout: '20s',
            idle_in_transaction_session_timeout: '25s',
          },
        ],
        25_000,
      ),
    ).resolves.toBe(25_000);

    await expect(
      verifyTransactionTimeout(
        async () => [
          {
            server_version_num: '160004',
            transaction_timeout: null,
            statement_timeout: '0',
            idle_in_transaction_session_timeout: '25s',
          },
        ],
        25_000,
      ),
    ).rejects.toThrow(/statement_timeout must not be disabled/);

    await expect(
      verifyTransactionTimeout(
        async () => [
          {
            server_version_num: 160_004,
            transaction_timeout: null,
            statement_timeout: '25s',
            idle_in_transaction_session_timeout: '30s',
          },
        ],
        25_000,
      ),
    ).rejects.toThrow(/idle_in_transaction_session_timeout is greater than/);
  });

  it('fails closed when the row is missing or unparsable', async () => {
    await expect(verifyTransactionTimeout(async () => [], 25_000)).rejects.toThrow(
      /missing or empty/,
    );
    await expect(verifyTransactionTimeout(rowsReturning('nonsense'), 25_000)).rejects.toThrow(
      /not a valid duration/,
    );
  });

  it('fails closed when the value is disabled', async () => {
    await expect(verifyTransactionTimeout(rowsReturning('0'), 25_000)).rejects.toThrow(
      /must not be disabled/,
    );
  });

  it('fails closed when the value is above the configured maximum', async () => {
    await expect(verifyTransactionTimeout(rowsReturning('30s'), 25_000)).rejects.toThrow(
      /greater than INGEST_TRANSACTION_TIMEOUT_MS/,
    );
  });
});

describe('assertRuntimeTransactionTimeout', () => {
  it('checks the configured relationship before querying PostgreSQL', async () => {
    await expect(
      assertRuntimeTransactionTimeout(
        { lagSeconds: 30, transactionTimeoutMs: 25_000 },
        rowsReturning('25s'),
      ),
    ).resolves.toBe(25_000);
  });
});
