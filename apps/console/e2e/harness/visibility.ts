import { setTimeout as delay } from 'node:timers/promises';

/**
 * Server-side E2E visibility helpers.
 *
 * These helpers run only in the Node-based Playwright runner / fixture CLI.
 * They call the documented REST API with a synthetic development Keycloak
 * token; they never import browser modules, `pg` or `amqplib`.
 *
 * Runner credentials come from the untracked environment
 * (`E2E_AUDIT_READER_USERNAME` / `E2E_AUDIT_READER_PASSWORD`). The fallback is
 * the documented development-only synthetic user in
 * `infra/keycloak/audit-dev-realm.json`; production credentials are never used.
 */

const DEFAULT_KEYCLOAK_URL = 'http://127.0.0.1:8180';
const DEFAULT_KEYCLOAK_REALM = 'audit-dev';
const DEFAULT_KEYCLOAK_CLIENT_ID = 'audit-service';
const DEFAULT_API_URL = 'http://127.0.0.1:3100';
const DOCUMENTED_DEV_USERNAME = 'audit-reader';
const DOCUMENTED_DEV_PASSWORD = 'audit-reader-dev-password';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_INTERVAL_MS = 500;

export interface VisibilityOptions {
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
}

export interface BatchVisibilityOptions extends VisibilityOptions {
  /** Continue polling until the derived batch satisfies this predicate. */
  readonly until?: (batch: BatchResultResponse) => boolean;
}

export interface StoredEventResponse {
  readonly receivedAt: string;
  readonly producerId: string;
  readonly redactionApplied: boolean;
  readonly redactedPaths: readonly string[];
  readonly event: Record<string, unknown>;
}

export interface BatchResultResponse {
  readonly producerId: string;
  readonly batchId: string;
  readonly status: string;
  readonly declaredTotal: number | null;
  readonly observedCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly missingCount: number | null;
  readonly overallOutcome: string | null;
  readonly integrityIssues: ReadonlyArray<{ readonly code: string; readonly count: number }>;
}

export class VisibilityAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VisibilityAuthError';
  }
}

export interface SyntheticCredentials {
  readonly username: string;
  readonly password: string;
}

function envValue(name: string): string | undefined {
  const value = process.env[name];
  return value !== undefined && value.length > 0 ? value : undefined;
}

function keycloakUrl(): string {
  return envValue('E2E_KEYCLOAK_URL') ?? DEFAULT_KEYCLOAK_URL;
}

function keycloakRealm(): string {
  return envValue('E2E_KEYCLOAK_REALM') ?? DEFAULT_KEYCLOAK_REALM;
}

function keycloakClientId(): string {
  return envValue('E2E_KEYCLOAK_CLIENT_ID') ?? DEFAULT_KEYCLOAK_CLIENT_ID;
}

function apiUrl(): string {
  return (envValue('E2E_API_URL') ?? DEFAULT_API_URL).replace(/\/+$/, '');
}

/** Synthetic audit-reader credentials; untracked environment may override. */
export function readerCredentials(): SyntheticCredentials {
  return {
    username: envValue('E2E_AUDIT_READER_USERNAME') ?? DOCUMENTED_DEV_USERNAME,
    password:
      envValue('E2E_AUDIT_READER_PASSWORD') ?? DOCUMENTED_DEV_PASSWORD,
  };
}

/** Synthetic authenticated user without the audit-read role. */
export function noRoleCredentials(): SyntheticCredentials {
  return {
    username: envValue('E2E_AUDIT_NO_ROLE_USERNAME') ?? 'audit-no-role',
    password:
      envValue('E2E_AUDIT_NO_ROLE_PASSWORD') ?? 'audit-no-role-dev-password',
  };
}

/** Obtain a synthetic development bearer token. Never log the token. */
export async function getAccessTokenFor(
  credentials: SyntheticCredentials,
): Promise<string> {
  const tokenUrl = `${keycloakUrl()}/realms/${encodeURIComponent(keycloakRealm())}/protocol/openid-connect/token`;
  const body = new URLSearchParams({
    grant_type: 'password',
    client_id: keycloakClientId(),
    username: credentials.username,
    password: credentials.password,
    scope: 'openid',
  });

  let response: Response;
  try {
    response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Keycloak is not reachable at ${keycloakUrl()}. Start the isolated development realm ` +
        `(docker compose -f infra/docker-compose.yml up -d). Cause: ${message}`,
    );
  }

  if (!response.ok) {
    throw new Error(
      `Keycloak token request failed with HTTP ${String(response.status)} for synthetic user ` +
        `${credentials.username} and client ${keycloakClientId()}. Check the development realm and runner credentials.`,
    );
  }

  const payload: unknown = await response.json();
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('access_token' in payload) ||
    typeof (payload as { access_token?: unknown }).access_token !== 'string'
  ) {
    throw new Error('Keycloak token response did not contain an access_token.');
  }
  return (payload as { access_token: string }).access_token;
}

/** Obtain a synthetic audit-reader bearer token. Never log the token. */
export async function getAccessToken(): Promise<string> {
  return getAccessTokenFor(readerCredentials());
}

async function getJson(
  path: string,
  token: string,
): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    response = await fetch(`${apiUrl()}${path}`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `The audit API is not reachable at ${apiUrl()}. Start it with the E2E Playwright ` +
        `webServer configuration. Cause: ${message}`,
    );
  }

  if (response.status === 401) {
    throw new VisibilityAuthError(
      'The audit API rejected the synthetic token with 401. Verify the E2E Keycloak issuer/client overrides.',
    );
  }
  if (response.status === 403) {
    throw new VisibilityAuthError(
      'The synthetic audit-reader user is authenticated but lacks the audit-read role (403).',
    );
  }

  const body: unknown =
    response.status === 200 ? await response.json() : undefined;
  return { status: response.status, body };
}

function isStoredEvent(value: unknown): value is StoredEventResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'receivedAt' in value &&
    typeof (value as { receivedAt?: unknown }).receivedAt === 'string' &&
    'producerId' in value &&
    typeof (value as { producerId?: unknown }).producerId === 'string' &&
    'event' in value &&
    typeof (value as { event?: unknown }).event === 'object'
  );
}

function isBatchResult(value: unknown): value is BatchResultResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'batchId' in value &&
    typeof (value as { batchId?: unknown }).batchId === 'string' &&
    'status' in value &&
    typeof (value as { status?: unknown }).status === 'string'
  );
}

/** Poll the detail endpoint until the stored event is visible or timeout. */
export async function waitForEventVisible(
  eventId: string,
  options: VisibilityOptions = {},
): Promise<StoredEventResponse> {
  const token = await getAccessToken();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() <= deadline) {
    try {
      const result = await getJson(
        `/v1/events/${encodeURIComponent(eventId)}`,
        token,
      );
      if (result.status === 200 && isStoredEvent(result.body)) {
        return result.body;
      }
      if (result.status !== 404) {
        lastError = new Error(
          `Unexpected HTTP ${String(result.status)} while waiting for event ${eventId}.`,
        );
      }
    } catch (error: unknown) {
      if (error instanceof VisibilityAuthError) throw error;
      lastError = error;
    }
    await delay(intervalMs);
  }

  const detail =
    lastError instanceof Error ? ` Last error: ${lastError.message}` : '';
  throw new Error(
    `Event ${eventId} was not visible through the audit API within ${String(timeoutMs)} ms. ` +
      `Ensure the ingestion consumer is running and the event was accepted.${detail}`,
  );
}

/** Poll the batch endpoint until the derived batch result is visible or timeout. */
export async function waitForBatchVisible(
  producerId: string,
  batchId: string,
  options: BatchVisibilityOptions = {},
): Promise<BatchResultResponse> {
  const token = await getAccessToken();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() <= deadline) {
    try {
      const result = await getJson(
        `/v1/producers/${encodeURIComponent(producerId)}/batches/${encodeURIComponent(batchId)}`,
        token,
      );
      if (
        result.status === 200 &&
        isBatchResult(result.body) &&
        (options.until === undefined || options.until(result.body))
      ) {
        return result.body;
      }
      if (result.status !== 404) {
        lastError = new Error(
          `Unexpected HTTP ${String(result.status)} while waiting for batch ${batchId}.`,
        );
      }
    } catch (error: unknown) {
      if (error instanceof VisibilityAuthError) throw error;
      lastError = error;
    }
    await delay(intervalMs);
  }

  const detail =
    lastError instanceof Error ? ` Last error: ${lastError.message}` : '';
  throw new Error(
    `Batch ${batchId} for producer ${producerId} was not visible through the audit API within ` +
      `${String(timeoutMs)} ms. Ensure the ingestion consumer is running and the items were accepted.${detail}`,
  );
}
