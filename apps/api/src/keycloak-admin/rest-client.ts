/**
 * Minimal, sanitized Keycloak Admin REST transport for the D2 one-shot.
 *
 * Credentials are sent only in the token-request form body; tokens are sent
 * only in the `Authorization` header. URLs, argv, stdout and error messages
 * never contain credentials or token values. Requests use native `fetch` with
 * a timeout, `redirect: 'error'` and `cache: 'no-store'`.
 */
import type { KeycloakAdminConfig } from './config.js';
import { KeycloakConfigError } from './errors.js';
import { CLIENT_ID, isJsonObject, REALM_NAME, type JsonObject } from './representation.js';

export const KEYCLOAK_ADMIN_TIMEOUT_MS = 10_000;

const TIMEOUT_ERROR_NAMES = new Set(['AbortError', 'TimeoutError']);

function transportError(error: unknown): KeycloakConfigError {
  if (error instanceof Error && TIMEOUT_ERROR_NAMES.has(error.name)) {
    return new KeycloakConfigError('Keycloak Admin REST request timed out');
  }
  return new KeycloakConfigError(
    'Keycloak Admin REST request failed before a response was received',
  );
}

export class KeycloakAdminRestClient {
  constructor(
    private readonly config: KeycloakAdminConfig,
    private readonly fetchFn: typeof fetch,
    private readonly timeoutMs: number,
  ) {}

  async requestToken(): Promise<string> {
    const body = new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: this.config.username,
      password: this.config.password,
    });
    const response = await this.performFetch(this.config.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (response.status === 401 || response.status === 403) {
      throw new KeycloakConfigError(
        `Keycloak token endpoint rejected the dedicated KEYCLOAK_CONFIG_ADMIN_* credentials (HTTP ${response.status})`,
      );
    }
    if (!response.ok) {
      throw new KeycloakConfigError(
        `Keycloak token endpoint failed with HTTP ${response.status}`,
      );
    }
    const payload = await this.readJson(response, 'token endpoint');
    if (
      !isJsonObject(payload) ||
      typeof payload['access_token'] !== 'string' ||
      payload['access_token'] === ''
    ) {
      throw new KeycloakConfigError('Keycloak token endpoint returned a malformed response');
    }
    return payload['access_token'];
  }

  async findClientId(token: string): Promise<string> {
    const query = new URLSearchParams({ clientId: CLIENT_ID });
    const response = await this.adminRequest(
      token,
      'GET',
      `/admin/realms/${REALM_NAME}/clients?${query.toString()}`,
      'client lookup',
    );
    const payload = await this.readJson(response, 'client lookup');
    if (!Array.isArray(payload)) {
      throw new KeycloakConfigError(
        'Keycloak Admin REST client lookup returned a malformed response',
      );
    }
    const matches = payload.filter(
      (entry) => isJsonObject(entry) && entry['clientId'] === CLIENT_ID,
    );
    if (matches.length !== 1) {
      throw new KeycloakConfigError(
        `Expected exactly one ${CLIENT_ID} client in realm ${REALM_NAME}, found ${matches.length}`,
      );
    }
    const id = matches[0]!['id'];
    if (typeof id !== 'string' || id === '') {
      throw new KeycloakConfigError(
        'Keycloak Admin REST client lookup returned a malformed client id',
      );
    }
    return id;
  }

  async getClient(token: string, id: string): Promise<JsonObject> {
    const response = await this.adminRequest(
      token,
      'GET',
      `/admin/realms/${REALM_NAME}/clients/${encodeURIComponent(id)}`,
      'client read',
    );
    const payload = await this.readJson(response, 'client read');
    if (!isJsonObject(payload)) {
      throw new KeycloakConfigError(
        'Keycloak Admin REST client read returned a malformed response',
      );
    }
    return payload;
  }

  async updateClient(token: string, id: string, representation: JsonObject): Promise<void> {
    await this.adminRequest(
      token,
      'PUT',
      `/admin/realms/${REALM_NAME}/clients/${encodeURIComponent(id)}`,
      'client update',
      representation,
    );
  }

  private async adminRequest(
    token: string,
    method: 'GET' | 'PUT',
    path: string,
    label: string,
    body?: JsonObject,
  ): Promise<Response> {
    const init: RequestInit = {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.timeoutMs),
    };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }
    const response = await this.performFetch(`${this.config.baseUrl}${path}`, init);
    if (response.status === 401 || response.status === 403) {
      throw new KeycloakConfigError(
        `Keycloak Admin REST ${label} access denied (HTTP ${response.status}); the dedicated user needs the audit-dev realm-management manage-clients role`,
      );
    }
    if (!response.ok) {
      throw new KeycloakConfigError(
        `Keycloak Admin REST ${label} failed with HTTP ${response.status}`,
      );
    }
    return response;
  }

  private async readJson(response: Response, label: string): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new KeycloakConfigError(
        `Keycloak Admin REST ${label} returned malformed JSON`,
      );
    }
  }

  private async performFetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(url, init);
    } catch (error) {
      throw transportError(error);
    }
  }
}
