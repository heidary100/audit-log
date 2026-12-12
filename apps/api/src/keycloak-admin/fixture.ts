/**
 * Load and validate the desired `audit-console` client from the single
 * checked-in `infra/keycloak/audit-dev-realm.json` fixture. No editable
 * duplicate client definition exists in source.
 */
import { readFileSync } from 'node:fs';
import { KeycloakConfigError } from './errors.js';
import {
  assertD2Fields,
  assertFixtureShape,
  CLIENT_ID,
  isJsonObject,
  REALM_NAME,
  type JsonObject,
} from './representation.js';

export function parseRealmFixture(raw: string, source: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new KeycloakConfigError(`The Keycloak realm fixture ${source} is not valid JSON`);
  }
  if (!isJsonObject(parsed)) {
    throw new KeycloakConfigError(
      `The Keycloak realm fixture ${source} must contain a JSON object`,
    );
  }
  if (parsed['realm'] !== REALM_NAME) {
    throw new KeycloakConfigError(
      `The Keycloak realm fixture ${source} must define the ${REALM_NAME} realm`,
    );
  }
  const clients = parsed['clients'];
  if (!Array.isArray(clients)) {
    throw new KeycloakConfigError(
      `The Keycloak realm fixture ${source} must define a clients array`,
    );
  }
  const matches = clients.filter(isJsonObject).filter((entry) => entry['clientId'] === CLIENT_ID);
  if (matches.length !== 1) {
    throw new KeycloakConfigError(
      `The Keycloak realm fixture ${source} must define exactly one ${CLIENT_ID} client; found ${matches.length}`,
    );
  }
  const client = matches[0]!;
  assertD2Fields(client);
  assertFixtureShape(client);
  return client;
}

export function loadAuditConsoleClient(fixturePath: string): JsonObject {
  let raw: string;
  try {
    raw = readFileSync(fixturePath, 'utf8');
  } catch {
    throw new KeycloakConfigError(`Unable to read the Keycloak realm fixture at ${fixturePath}`);
  }
  return parseRealmFixture(raw, fixturePath);
}
