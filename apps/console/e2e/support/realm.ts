import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Read-only assertions over the checked-in development realm fixture.
 *
 * This is a static configuration check, not a substitute for the live
 * redirect/post-logout probes in `prerequisites.spec.ts`. It makes the exact
 * `audit-console` client values reviewable without requiring Keycloak admin
 * credentials.
 */

export interface RealmClient {
  readonly clientId: string;
  readonly publicClient?: boolean;
  readonly bearerOnly?: boolean;
  readonly standardFlowEnabled?: boolean;
  readonly implicitFlowEnabled?: boolean;
  readonly directAccessGrantsEnabled?: boolean;
  readonly serviceAccountsEnabled?: boolean;
  readonly redirectUris?: readonly string[];
  readonly webOrigins?: readonly string[];
  readonly attributes?: Readonly<Record<string, string>>;
  readonly defaultClientScopes?: readonly string[];
  readonly optionalClientScopes?: readonly string[];
}

export interface DevelopmentRealm {
  readonly realm: string;
  readonly clients: readonly RealmClient[];
  readonly users: ReadonlyArray<{ readonly username: string }>;
  readonly realmRoles: readonly string[];
}

const REALM_PATH = fileURLToPath(
  new URL('../../../../infra/keycloak/audit-dev-realm.json', import.meta.url),
);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Read and minimally validate the checked-in development realm. */
export function readDevelopmentRealm(): DevelopmentRealm {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(REALM_PATH, 'utf8')) as unknown;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot read the checked-in development realm fixture at ${REALM_PATH}: ${message}`,
    );
  }

  const root = asRecord(parsed);
  if (root === undefined) {
    throw new Error(`The development realm fixture at ${REALM_PATH} is not a JSON object.`);
  }
  const clients = root['clients'];
  if (!Array.isArray(clients)) {
    throw new Error(`The development realm fixture at ${REALM_PATH} has no clients array.`);
  }
  const users = root['users'];
  if (!Array.isArray(users)) {
    throw new Error(`The development realm fixture at ${REALM_PATH} has no users array.`);
  }
  const roles = asRecord(root['roles']);
  const realmRoles = roles?.['realm'];
  if (!Array.isArray(realmRoles)) {
    throw new Error(`The development realm fixture at ${REALM_PATH} has no realm roles array.`);
  }

  return {
    realm: typeof root['realm'] === 'string' ? root['realm'] : '',
    clients: clients as RealmClient[],
    users: users as Array<{ username: string }>,
    realmRoles: realmRoles.map((entry) => {
      const role = asRecord(entry);
      return typeof role?.['name'] === 'string' ? role['name'] : '';
    }),
  };
}

export function findRealmClient(
  realm: DevelopmentRealm,
  clientId: string,
): RealmClient {
  const client = realm.clients.find((entry) => entry.clientId === clientId);
  if (client === undefined) {
    throw new Error(
      `The checked-in development realm does not declare the ${clientId} client.`,
    );
  }
  return client;
}
