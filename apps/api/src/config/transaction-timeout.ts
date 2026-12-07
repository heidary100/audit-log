/**
 * Visibility-horizon and PostgreSQL `transaction_timeout` startup validation
 * (R-09 remains open; the name and values below are proposed development
 * defaults, not an owner/operations decision).
 */

export const TRANSACTION_TIMEOUT_UNITS: Readonly<Record<string, number>> = {
  us: 0.001,
  ms: 1,
  s: 1_000,
  min: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

const SETTING_PATTERN = /^(\d+(?:\.\d+)?)(us|ms|s|min|h|d)?$/;

export interface VisibilityHorizonConfig {
  readonly lagSeconds: number;
  readonly transactionTimeoutMs: number;
}

export type SqlRows = (sql: string) => Promise<ReadonlyArray<Record<string, unknown>>>;

/** Convert `INGEST_TRANSACTION_TIMEOUT_MS` to the PostgreSQL role setting. */
export function deriveTransactionTimeoutSetting(timeoutMs: number): string {
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('INGEST_TRANSACTION_TIMEOUT_MS must be a positive integer');
  }
  return `${timeoutMs}ms`;
}

/**
 * The visibility lag must be a positive integer whose duration strictly
 * exceeds the maximum ingestion transaction duration. Equality is unsafe.
 */
export function assertVisibilityHorizon(config: VisibilityHorizonConfig): void {
  const { lagSeconds, transactionTimeoutMs } = config;
  if (!Number.isInteger(lagSeconds) || lagSeconds <= 0) {
    throw new Error('INGEST_VISIBILITY_LAG_SECONDS must be a positive integer');
  }
  if (!Number.isInteger(transactionTimeoutMs) || transactionTimeoutMs <= 0) {
    throw new Error('INGEST_TRANSACTION_TIMEOUT_MS must be a positive integer');
  }
  if (lagSeconds * 1_000 <= transactionTimeoutMs) {
    throw new Error(
      'INGEST_VISIBILITY_LAG_SECONDS must be strictly greater than the maximum ingestion transaction duration',
    );
  }
}

/**
 * Parse `SHOW transaction_timeout` text (for example `0`, `25s`, `25000ms`)
 * into milliseconds. Zero means disabled and is rejected.
 */
export function parseTransactionTimeoutSetting(raw: unknown): number {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error('PostgreSQL transaction_timeout is missing or empty');
  }
  const value = raw.trim();
  const match = SETTING_PATTERN.exec(value);
  if (match === null) {
    throw new Error('PostgreSQL transaction_timeout is not a valid duration');
  }
  const amount = Number(match[1]);
  const unit = match[2] ?? 'ms';
  const milliseconds = amount * (TRANSACTION_TIMEOUT_UNITS[unit] as number);
  if (!Number.isFinite(milliseconds)) {
    throw new Error('PostgreSQL transaction_timeout is not a valid duration');
  }
  return milliseconds;
}

/**
 * Query `SHOW transaction_timeout` and fail closed when it is missing,
 * unparsable, disabled or above the configured maximum.
 */
export async function verifyTransactionTimeout(
  rows: SqlRows,
  maximumMs: number,
): Promise<number> {
  const result = await rows('SHOW transaction_timeout');
  const row = result[0];
  const raw = row?.['transaction_timeout'];
  const milliseconds = parseTransactionTimeoutSetting(raw);
  if (milliseconds <= 0) {
    throw new Error('PostgreSQL transaction_timeout must not be disabled (0)');
  }
  if (milliseconds > maximumMs) {
    throw new Error(
      'PostgreSQL transaction_timeout is greater than INGEST_TRANSACTION_TIMEOUT_MS',
    );
  }
  return milliseconds;
}

/** Validate the configured pair and the live PostgreSQL setting at startup. */
export async function assertRuntimeTransactionTimeout(
  config: VisibilityHorizonConfig,
  rows: SqlRows,
): Promise<number> {
  assertVisibilityHorizon(config);
  return verifyTransactionTimeout(rows, config.transactionTimeoutMs);
}
