/**
 * Test-runner-only Keycloak Admin API helper for the isolated development
 * realm. It never runs in the browser or console bundle and never logs tokens.
 * Only the synthetic development users/sessions are touched.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KEYCLOAK_ORIGIN, KEYCLOAK_REALM } from '../support/endpoints.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * Load the operator env without adding a runtime dependency. Compose reads
 * `.env.operator`; the test runner must see the same bootstrap-admin values
 * when an operator changes them. Explicit process env wins.
 */
const BOOTSTRAP_ADMIN_KEYS = new Set([
  'KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME',
  'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD',
]);

function loadEnvFile(name: string): void {
  let text: string;
  try {
    text = readFileSync(`${REPO_ROOT}${name}`, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match === null) continue;
    const key = match[1]!;
    if (!BOOTSTRAP_ADMIN_KEYS.has(key) || process.env[key] !== undefined) {
      continue;
    }
    let value = match[2] ?? '';
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadEnvFile('.env.operator');
loadEnvFile('.env');

const ADMIN_USERNAME =
  process.env['KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME'] ?? 'audit-dev-admin';
const ADMIN_PASSWORD =
  process.env['KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD'] ??
  'audit_dev_admin_password';

let cachedAdminToken: string | null = null;

async function adminAccessToken(): Promise<string> {
  if (cachedAdminToken !== null) return cachedAdminToken;
  const body = new URLSearchParams({
    client_id: 'admin-cli',
    username: ADMIN_USERNAME,
    password: ADMIN_PASSWORD,
    grant_type: 'password',
  });
  const response = await fetch(
    `${KEYCLOAK_ORIGIN}/realms/master/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    },
  );
  if (!response.ok) {
    throw new Error(
      `Keycloak admin token request failed with HTTP ${response.status}. ` +
        'Set KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME/PASSWORD or provide .env.operator.',
    );
  }
  const value: unknown = await response.json();
  if (
    value === null ||
    typeof value !== 'object' ||
    typeof (value as { access_token?: unknown }).access_token !== 'string'
  ) {
    throw new Error('Keycloak admin token response had an unexpected shape.');
  }
  cachedAdminToken = (value as { access_token: string }).access_token;
  return cachedAdminToken;
}

async function findUserId(token: string, username: string): Promise<string> {
  const response = await fetch(
    `${KEYCLOAK_ORIGIN}/admin/realms/${KEYCLOAK_REALM}/users?username=${encodeURIComponent(username)}&exact=true`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!response.ok) {
    throw new Error(
      `Keycloak user lookup failed with HTTP ${response.status}.`,
    );
  }
  const value: unknown = await response.json();
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`Keycloak user ${username} was not found.`);
  }
  const first: unknown = value[0];
  if (
    first === null ||
    typeof first !== 'object' ||
    typeof (first as { id?: unknown }).id !== 'string'
  ) {
    throw new Error('Keycloak user lookup returned an unexpected shape.');
  }
  return (first as { id: string }).id;
}

async function userSessions(
  token: string,
  userId: string,
): Promise<readonly unknown[]> {
  const response = await fetch(
    `${KEYCLOAK_ORIGIN}/admin/realms/${KEYCLOAK_REALM}/users/${userId}/sessions`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!response.ok) {
    throw new Error(
      `Keycloak session lookup failed with HTTP ${response.status}.`,
    );
  }
  const value: unknown = await response.json();
  if (!Array.isArray(value)) {
    throw new Error('Keycloak session lookup returned an unexpected shape.');
  }
  return value;
}

/** Count active sessions without exposing session IDs or tokens. */
export async function countUserSessions(username: string): Promise<number> {
  const token = await adminAccessToken();
  const userId = await findUserId(token, username);
  return (await userSessions(token, userId)).length;
}

/**
 * Revoke every active session for a synthetic test user. A 404 means there was
 * no active session to revoke, which is treated as success.
 */
export async function revokeUserSessions(username: string): Promise<void> {
  const token = await adminAccessToken();
  const userId = await findUserId(token, username);
  const response = await fetch(
    `${KEYCLOAK_ORIGIN}/admin/realms/${KEYCLOAK_REALM}/users/${userId}/logout`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    },
  );
  if (![200, 204, 404].includes(response.status)) {
    throw new Error(
      `Keycloak session revocation failed with HTTP ${response.status}.`,
    );
  }
}
