/**
 * Visibility-horizon and PostgreSQL `transaction_timeout` startup validation
 * (R-09 remains open; the name and values below are proposed development
 * defaults, not an owner/operations decision).
 */

export const POSTGRES_TRANSACTION_TIMEOUT_MIN_VERSION = 170_000;

export const RUNTIME_TIMEOUT_SETTINGS_SQL =
  "SELECT current_setting('server_version_num')::int AS server_version_num, " +
  "current_setting('transaction_timeout', true) AS transaction_timeout, " +
  "current_setting('statement_timeout', true) AS statement_timeout, " +
  "current_setting('idle_in_transaction_session_timeout', true) AS idle_in_transaction_session_timeout";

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
 * Build PostgreSQL connection `options` so every pooled session enforces
 * bounded `statement_timeout` and `idle_in_transaction_session_timeout`
 * without requiring role-level `ALTER ROLE` settings on PostgreSQL 16.
 */
export function buildPgRuntimeTimeoutOptions(timeoutMs: number): string {
  const setting = deriveTransactionTimeoutSetting(timeoutMs);
  return `-c statement_timeout=${setting} -c idle_in_transaction_session_timeout=${setting}`;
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

/** Parse PostgreSQL `server_version_num` (e.g. `160004`, `170000`) when present. */
export function parseServerVersionNum(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim());
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

/**
 * Parse a PostgreSQL timeout setting text (for example `0`, `25s`, `25000ms`)
 * into milliseconds. Zero means disabled and is rejected by callers.
 */
export function parseTransactionTimeoutSetting(
  raw: unknown,
  settingName = 'transaction_timeout',
): number {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(`PostgreSQL ${settingName} is missing or empty`);
  }
  const value = raw.trim();
  const match = SETTING_PATTERN.exec(value);
  if (match === null) {
    throw new Error(`PostgreSQL ${settingName} is not a valid duration`);
  }
  const amount = Number(match[1]);
  const unit = match[2] ?? 'ms';
  const milliseconds = amount * (TRANSACTION_TIMEOUT_UNITS[unit] as number);
  if (!Number.isFinite(milliseconds)) {
    throw new Error(`PostgreSQL ${settingName} is not a valid duration`);
  }
  return milliseconds;
}

function assertBoundedSetting(
  raw: unknown,
  settingName: string,
  maximumMs: number,
): number {
  const milliseconds = parseTransactionTimeoutSetting(raw, settingName);
  if (milliseconds <= 0) {
    throw new Error(`PostgreSQL ${settingName} must not be disabled (0)`);
  }
  if (milliseconds > maximumMs) {
    throw new Error(
      `PostgreSQL ${settingName} is greater than INGEST_TRANSACTION_TIMEOUT_MS`,
    );
  }
  return milliseconds;
}

/**
 * Query PostgreSQL runtime timeout settings and fail closed when disabled,
 * missing, unparsable, or above the configured maximum.
 *
 * PostgreSQL 17+ (`server_version_num >= 170000`) enforces `transaction_timeout`.
 * PostgreSQL 16 (`< 170000`, where `transaction_timeout` does not exist)
 * enforces both `statement_timeout` and `idle_in_transaction_session_timeout`.
 */
export async function verifyTransactionTimeout(
  rows: SqlRows,
  maximumMs: number,
): Promise<number> {
  const result = await rows(RUNTIME_TIMEOUT_SETTINGS_SQL);
  const row = result[0];
  const serverVersionNum = parseServerVersionNum(row?.['server_version_num']);
  if (
    serverVersionNum === undefined ||
    serverVersionNum >= POSTGRES_TRANSACTION_TIMEOUT_MIN_VERSION
  ) {
    return assertBoundedSetting(
      row?.['transaction_timeout'],
      'transaction_timeout',
      maximumMs,
    );
  }
  const statementMs = assertBoundedSetting(
    row?.['statement_timeout'],
    'statement_timeout',
    maximumMs,
  );
  const idleMs = assertBoundedSetting(
    row?.['idle_in_transaction_session_timeout'],
    'idle_in_transaction_session_timeout',
    maximumMs,
  );
  return Math.max(statementMs, idleMs);
}

/** Validate the configured pair and the live PostgreSQL setting at startup. */
export async function assertRuntimeTransactionTimeout(
  config: VisibilityHorizonConfig,
  rows: SqlRows,
): Promise<number> {
  assertVisibilityHorizon(config);
  return verifyTransactionTimeout(rows, config.transactionTimeoutMs);
}
