/**
 * App-owned, tab-scoped transaction records.
 *
 * This is **not** OIDC transaction state. The adapter (`keycloak-js`, D-M4-16
 * Option A) owns state/nonce/PKCE in its own `kc-callback-*` record. These
 * app-owned records only hold a one-time callback/replay marker, the
 * path-only return route, the tab-scoped silent-SSO suppression flag and the
 * one-time logout `state`. They never contain tokens, filters, cursor or
 * pagination values and have a 10-minute TTL where applicable.
 */

export const AUTH_RECORD_TTL_MS = 10 * 60 * 1000;

export const AUTH_STORAGE_KEYS = {
  loginTransaction: 'audit-console.auth.login-transaction',
  pendingLogin: 'audit-console.auth.pending-login',
  logoutState: 'audit-console.auth.logout-state',
  silentSsoSuppression: 'audit-console.auth.silent-sso-suppressed',
} as const;

const SUPPRESSION_VALUE = '1';

/** Raised when the sessionStorage API is missing or throws. */
export class AuthStorageUnavailableError extends Error {
  constructor() {
    super('Browser session storage is unavailable.');
    this.name = 'AuthStorageUnavailableError';
  }
}

export interface AuthStorage {
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class BrowserAuthStorage implements AuthStorage {
  private readonly storage: Storage | null;

  constructor(storage: Storage | null) {
    this.storage = storage;
  }

  read(key: string): string | null {
    try {
      if (this.storage === null) throw new AuthStorageUnavailableError();
      return this.storage.getItem(key);
    } catch {
      throw new AuthStorageUnavailableError();
    }
  }

  write(key: string, value: string): void {
    try {
      if (this.storage === null) throw new AuthStorageUnavailableError();
      this.storage.setItem(key, value);
    } catch {
      throw new AuthStorageUnavailableError();
    }
  }

  remove(key: string): void {
    try {
      if (this.storage === null) throw new AuthStorageUnavailableError();
      this.storage.removeItem(key);
    } catch {
      throw new AuthStorageUnavailableError();
    }
  }
}

/**
 * Browser `sessionStorage` with fail-closed error conversion. Access to the
 * property itself can throw in hardened privacy modes, so it is resolved here
 * and not in consuming code.
 */
export function createBrowserAuthStorage(): AuthStorage {
  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = null;
  }
  return new BrowserAuthStorage(storage);
}

/** True when a sessionStorage probe write/read/remove succeeds. */
export function isAuthStorageAvailable(storage: AuthStorage): boolean {
  const probeKey = 'audit-console.auth.probe';
  try {
    storage.write(probeKey, SUPPRESSION_VALUE);
    const value = storage.read(probeKey);
    storage.remove(probeKey);
    return value === SUPPRESSION_VALUE;
  } catch {
    return false;
  }
}

interface Envelope<T> {
  value: T;
  expiresAt: number;
}

function parseEnvelope<T>(
  raw: string,
  guard: (value: unknown) => value is T,
): Envelope<T> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const value = parsed['v'];
  const expiresAt = parsed['e'];
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
  if (!guard(value)) return null;
  return { value, expiresAt };
}

function writeEnvelope<T>(
  storage: AuthStorage,
  key: string,
  value: T,
  now: number,
): void {
  storage.write(key, JSON.stringify({ v: value, e: now + AUTH_RECORD_TTL_MS }));
}

function readEnvelope<T>(
  storage: AuthStorage,
  key: string,
  now: number,
  guard: (value: unknown) => value is T,
): T | null {
  const raw = storage.read(key);
  if (raw === null) return null;
  const envelope = parseEnvelope(raw, guard);
  if (envelope === null) {
    storage.remove(key);
    return null;
  }
  if (envelope.expiresAt <= now) {
    storage.remove(key);
    return null;
  }
  return envelope.value;
}

export interface LoginTransaction {
  returnPath: string;
  marker: string;
}

function isLoginTransaction(value: unknown): value is LoginTransaction {
  return (
    isRecord(value) &&
    typeof value['returnPath'] === 'string' &&
    typeof value['marker'] === 'string'
  );
}

function isReturnPathRecord(
  value: unknown,
): value is { returnPath: string } {
  return isRecord(value) && typeof value['returnPath'] === 'string';
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isAnything(value: unknown): value is unknown {
  void value;
  return true;
}

/** Persist the one-time login marker and path-only return route. */
export function writeLoginTransaction(
  storage: AuthStorage,
  transaction: LoginTransaction,
  now: number,
): void {
  writeEnvelope(storage, AUTH_STORAGE_KEYS.loginTransaction, transaction, now);
}

/**
 * Read and immediately remove the login transaction. A missing, malformed,
 * expired or previously consumed record returns `null`.
 */
export function consumeLoginTransaction(
  storage: AuthStorage,
  now: number,
): LoginTransaction | null {
  const raw = storage.read(AUTH_STORAGE_KEYS.loginTransaction);
  if (raw === null) return null;
  storage.remove(AUTH_STORAGE_KEYS.loginTransaction);
  const envelope = parseEnvelope(raw, isLoginTransaction);
  if (envelope === null) return null;
  if (envelope.expiresAt <= now) return null;
  return envelope.value;
}

/** Record that a localStorage-unavailable (cookie-fallback) login starts at `/`. */
export function writePendingLogin(
  storage: AuthStorage,
  returnPath: string,
  now: number,
): void {
  writeEnvelope(
    storage,
    AUTH_STORAGE_KEYS.pendingLogin,
    { returnPath },
    now,
  );
}

/** Consume the root-start pending login and return its path-only destination. */
export function consumePendingLogin(
  storage: AuthStorage,
  now: number,
): string | null {
  const record = readEnvelope(
    storage,
    AUTH_STORAGE_KEYS.pendingLogin,
    now,
    isReturnPathRecord,
  );
  if (record === null) return null;
  storage.remove(AUTH_STORAGE_KEYS.pendingLogin);
  return record.returnPath;
}

/** Remove login-only artifacts, keeping suppression and logout state. */
export function clearLoginArtifacts(storage: AuthStorage): void {
  storage.remove(AUTH_STORAGE_KEYS.loginTransaction);
  storage.remove(AUTH_STORAGE_KEYS.pendingLogin);
}

/** Set the tab-scoped silent-SSO suppression / logout-pending marker. */
export function setSilentSsoSuppression(storage: AuthStorage): void {
  storage.write(AUTH_STORAGE_KEYS.silentSsoSuppression, SUPPRESSION_VALUE);
}

export function isSilentSsoSuppressed(storage: AuthStorage): boolean {
  return storage.read(AUTH_STORAGE_KEYS.silentSsoSuppression) === SUPPRESSION_VALUE;
}

/** Clear suppression only after a successful explicit sign-in. */
export function clearSilentSsoSuppression(storage: AuthStorage): void {
  storage.remove(AUTH_STORAGE_KEYS.silentSsoSuppression);
}

/** Remove any pending one-time logout `state` record. */
export function clearLogoutState(storage: AuthStorage): void {
  storage.remove(AUTH_STORAGE_KEYS.logoutState);
}

/** Persist a one-time logout `state` value (10-minute TTL). */
export function writeLogoutState(
  storage: AuthStorage,
  state: string,
  now: number,
): void {
  writeEnvelope(storage, AUTH_STORAGE_KEYS.logoutState, state, now);
}

/**
 * Validate and remove the one-time logout `state`. Returns false for missing,
 * mismatched, expired, malformed or already-consumed values.
 */
export function consumeLogoutState(
  storage: AuthStorage,
  state: string,
  now: number,
): boolean {
  const stored = readEnvelope(
    storage,
    AUTH_STORAGE_KEYS.logoutState,
    now,
    isString,
  );
  if (stored === null) return false;
  storage.remove(AUTH_STORAGE_KEYS.logoutState);
  return stored === state;
}

const EXPIRING_KEYS = [
  AUTH_STORAGE_KEYS.loginTransaction,
  AUTH_STORAGE_KEYS.pendingLogin,
  AUTH_STORAGE_KEYS.logoutState,
] as const;

/**
 * Startup cleanup of only expired/abandoned app-owned transaction records.
 * The current transaction is consumed before this runs; suppression is
 * intentionally not expirable and is never touched.
 */
export function cleanupExpiredAuthRecords(
  storage: AuthStorage,
  now: number,
): void {
  for (const key of EXPIRING_KEYS) {
    const raw = storage.read(key);
    if (raw === null) continue;
    const envelope = parseEnvelope(raw, isAnything);
    if (envelope === null || envelope.expiresAt <= now) {
      storage.remove(key);
    }
  }
}
