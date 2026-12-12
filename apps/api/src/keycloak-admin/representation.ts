/**
 * Client-representation helpers for the approved D2 Keycloak Admin REST
 * configuration path.
 *
 * The single source of the desired `audit-console` client is
 * `infra/keycloak/audit-dev-realm.json`. This module deliberately contains no
 * duplicate client definition: it validates the fixture against the documented
 * D2 requirements and compares/merges it with the live Admin REST
 * representation.
 */
import { KeycloakConfigError } from './errors.js';

export type JsonObject = Record<string, unknown>;

export const REALM_NAME = 'audit-dev';
export const CLIENT_ID = 'audit-console';
export const AUDIENCE_MAPPER_NAME = 'audit-service-audience';
export const AUDIENCE_MAPPER_TYPE = 'oidc-audience-mapper';
export const EXPECTED_PKCE_METHOD = 'S256';
export const EXPECTED_POST_LOGOUT_URI = 'http://127.0.0.1:5174/';
export const EXPECTED_AUDIENCE = 'audit-service';
export const EXPECTED_REDIRECT_URIS = [
  'http://127.0.0.1:5174/auth/callback',
  'http://127.0.0.1:5174/silent-check-sso.html',
] as const;
export const EXPECTED_WEB_ORIGINS = ['http://127.0.0.1:5174'] as const;
export const EXPECTED_DEFAULT_SCOPES = ['profile', 'roles', 'basic', 'web-origins', 'acr'] as const;
export const EXPECTED_OPTIONAL_SCOPES = ['address', 'phone'] as const;

const SET_FIELDS = new Set([
  'redirectUris',
  'webOrigins',
  'defaultClientScopes',
  'optionalClientScopes',
]);

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

export function readProtocolMappers(client: JsonObject): JsonObject[] {
  const value = client['protocolMappers'];
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new KeycloakConfigError('audit-console protocolMappers must be an array');
  }
  return value.map((entry) => {
    if (!isJsonObject(entry)) {
      throw new KeycloakConfigError('audit-console protocolMappers must contain objects');
    }
    return entry;
  });
}

function mapperName(mapper: JsonObject): string {
  const name = mapper['name'];
  if (typeof name !== 'string' || name === '') {
    throw new KeycloakConfigError('audit-console protocol mapper is missing a name');
  }
  return name;
}

/**
 * Collect the preserved protocol-mapper ids from the live client. A duplicate
 * mapper name is ambiguous and therefore fails closed; a mapper without an id
 * has no id to preserve and simply reserves its name.
 */
export function readExistingMapperIds(client: JsonObject): Map<string, string> {
  const names = new Set<string>();
  const ids = new Map<string, string>();
  for (const mapper of readProtocolMappers(client)) {
    const name = mapperName(mapper);
    if (names.has(name)) {
      throw new KeycloakConfigError(
        `audit-console has ambiguous protocol mapper ${name}; refusing to guess which id to preserve`,
      );
    }
    names.add(name);
    const id = mapper['id'];
    if (typeof id === 'string' && id !== '') {
      ids.set(name, id);
    }
  }
  return ids;
}

/**
 * Merge preserved mapper ids by mapper name into the fixture-derived desired
 * client. The returned representation is the full fixture object (no
 * duplicated editable definition).
 */
export function buildDesiredClient(
  desired: JsonObject,
  mapperIds: ReadonlyMap<string, string>,
): JsonObject {
  const protocolMappers = readProtocolMappers(desired).map((mapper) => {
    const id = mapperIds.get(mapperName(mapper));
    return id === undefined ? mapper : { ...mapper, id };
  });
  return { ...desired, protocolMappers };
}

function sameStringSet(actual: readonly string[], expected: readonly string[]): boolean {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  if (actualSet.size !== expectedSet.size) {
    return false;
  }
  for (const value of expectedSet) {
    if (!actualSet.has(value)) {
      return false;
    }
  }
  return true;
}

function objectSubset(expected: unknown, actual: unknown): boolean {
  if (!isJsonObject(expected) || !isJsonObject(actual)) {
    return false;
  }
  return Object.entries(expected).every(([key, value]) => actual[key] === value);
}

function stringSetFieldMatches(expected: unknown, actual: unknown): boolean {
  if (!isStringArray(expected) || !isStringArray(actual)) {
    return false;
  }
  return sameStringSet(actual, expected);
}

function mapperMatches(desired: JsonObject, actual: JsonObject): boolean {
  for (const key of Object.keys(desired)) {
    if (key === 'id') {
      continue;
    }
    if (key === 'config') {
      if (!objectSubset(desired[key], actual[key])) {
        return false;
      }
    } else if (desired[key] !== actual[key]) {
      return false;
    }
  }
  return true;
}

function protocolMappersMatch(expected: unknown, actual: unknown): boolean {
  if (!Array.isArray(expected) || !Array.isArray(actual)) {
    return false;
  }
  const desiredMappers = expected.filter(isJsonObject);
  const actualMappers = actual.filter(isJsonObject);
  if (desiredMappers.length !== expected.length || actualMappers.length !== actual.length) {
    return false;
  }
  if (desiredMappers.length !== actualMappers.length) {
    return false;
  }
  return desiredMappers.every((desiredMapper) => {
    const matches = actualMappers.filter(
      (candidate) => candidate['name'] === desiredMapper['name'],
    );
    if (matches.length !== 1) {
      return false;
    }
    return mapperMatches(desiredMapper, matches[0]!);
  });
}

function deepEquals(expected: unknown, actual: unknown): boolean {
  if (expected === actual) {
    return true;
  }
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual) || expected.length !== actual.length) {
      return false;
    }
    return expected.every((value, index) => deepEquals(value, actual[index]));
  }
  if (!isJsonObject(expected) || !isJsonObject(actual)) {
    return false;
  }
  const expectedKeys = Object.keys(expected);
  const actualKeys = Object.keys(actual);
  if (expectedKeys.length !== actualKeys.length) {
    return false;
  }
  return expectedKeys.every(
    (key) => key in actual && deepEquals(expected[key], actual[key]),
  );
}

function fieldMatches(key: string, expected: unknown, actual: unknown): boolean {
  if (key === 'attributes') {
    return objectSubset(expected, actual);
  }
  if (key === 'protocolMappers') {
    return protocolMappersMatch(expected, actual);
  }
  if (SET_FIELDS.has(key)) {
    return stringSetFieldMatches(expected, actual);
  }
  return deepEquals(expected, actual);
}

/**
 * True when every desired field is present in the live representation with the
 * desired value. Extra server-generated top-level fields, extra attribute keys
 * and mapper ids are ignored; set-like arrays are compared as sets because
 * Keycloak may reorder them.
 */
export function clientMatchesDesired(desired: JsonObject, current: JsonObject): boolean {
  for (const key of Object.keys(desired)) {
    if (key === 'id') {
      continue;
    }
    if (!(key in current)) {
      return false;
    }
    if (!fieldMatches(key, desired[key], current[key])) {
      return false;
    }
  }
  return true;
}

function mapperIdentityMap(
  client: JsonObject,
  label: string,
): Map<string, string | undefined> {
  const identities = new Map<string, string | undefined>();
  for (const mapper of readProtocolMappers(client)) {
    const name = mapperName(mapper);
    if (identities.has(name)) {
      throw new KeycloakConfigError(
        `audit-console rollback verification failed: ${label} has ambiguous mapper ${name}`,
      );
    }
    const id = mapper['id'];
    identities.set(name, typeof id === 'string' ? id : undefined);
  }
  return identities;
}

/**
 * Verify that a rollback PUT restored the exact recorded snapshot. Unlike
 * `clientMatchesDesired`, this does not ignore identities: the top-level client
 * id (when recorded) and every protocol-mapper name/count/id must be restored.
 */
export function assertRollbackRestored(snapshot: JsonObject, restored: JsonObject): void {
  const snapshotId = snapshot['id'];
  if (snapshotId !== undefined && restored['id'] !== snapshotId) {
    throw new KeycloakConfigError(
      'audit-console rollback verification failed: the client id was not restored',
    );
  }

  const snapshotMappers = mapperIdentityMap(snapshot, 'the recorded snapshot');
  const restoredMappers = mapperIdentityMap(restored, 'the restored client');
  if (snapshotMappers.size !== restoredMappers.size) {
    throw new KeycloakConfigError(
      'audit-console rollback verification failed: the protocol-mapper set was not restored',
    );
  }
  for (const [name, expectedId] of snapshotMappers) {
    if (!restoredMappers.has(name) || restoredMappers.get(name) !== expectedId) {
      throw new KeycloakConfigError(
        `audit-console rollback verification failed: the protocol mapper ${name} was not restored`,
      );
    }
  }

  if (!clientMatchesDesired(snapshot, restored)) {
    throw new KeycloakConfigError(
      'audit-console rollback verification failed: the recorded client state was not restored',
    );
  }
}

function requireEqual(
  object: JsonObject,
  key: string,
  expected: unknown,
  label: string = key,
): void {
  if (object[key] !== expected) {
    throw new KeycloakConfigError(`audit-console verification failed: ${label}`);
  }
}

function requireStringSet(
  object: JsonObject,
  key: string,
  expected: readonly string[],
  label: string = key,
): void {
  const value = object[key];
  if (!isStringArray(value) || !sameStringSet(value, expected)) {
    throw new KeycloakConfigError(`audit-console verification failed: ${label}`);
  }
}

function requireObject(object: JsonObject, key: string, label: string = key): JsonObject {
  const value = object[key];
  if (!isJsonObject(value)) {
    throw new KeycloakConfigError(`audit-console verification failed: ${label}`);
  }
  return value;
}

/**
 * Explicit verification of every D2-required `audit-console` field. Used both
 * for the fixture (definition shape) and after an applied write.
 */
export function assertD2Fields(
  client: JsonObject,
  expectedMapperIds?: ReadonlyMap<string, string>,
): void {
  requireEqual(client, 'clientId', CLIENT_ID);
  requireEqual(client, 'enabled', true);
  requireEqual(client, 'publicClient', true);
  requireEqual(client, 'bearerOnly', false);
  requireEqual(client, 'standardFlowEnabled', true);
  requireEqual(client, 'implicitFlowEnabled', false);
  requireEqual(client, 'directAccessGrantsEnabled', false);
  requireEqual(client, 'serviceAccountsEnabled', false);
  requireEqual(client, 'protocol', 'openid-connect');

  requireStringSet(client, 'redirectUris', EXPECTED_REDIRECT_URIS);
  requireStringSet(client, 'webOrigins', EXPECTED_WEB_ORIGINS);
  requireStringSet(client, 'defaultClientScopes', EXPECTED_DEFAULT_SCOPES);
  requireStringSet(client, 'optionalClientScopes', EXPECTED_OPTIONAL_SCOPES);

  const attributes = requireObject(client, 'attributes');
  requireEqual(
    attributes,
    'pkce.code.challenge.method',
    EXPECTED_PKCE_METHOD,
    'attributes.pkce.code.challenge.method',
  );
  requireEqual(
    attributes,
    'post.logout.redirect.uris',
    EXPECTED_POST_LOGOUT_URI,
    'attributes.post.logout.redirect.uris',
  );

  const audienceMappers = readProtocolMappers(client).filter(
    (mapper) => mapper['name'] === AUDIENCE_MAPPER_NAME,
  );
  if (audienceMappers.length !== 1) {
    throw new KeycloakConfigError(
      `audit-console verification failed: exactly one ${AUDIENCE_MAPPER_NAME} mapper is required`,
    );
  }
  const mapper = audienceMappers[0]!;
  requireEqual(mapper, 'protocol', 'openid-connect', `${AUDIENCE_MAPPER_NAME}.protocol`);
  requireEqual(
    mapper,
    'protocolMapper',
    AUDIENCE_MAPPER_TYPE,
    `${AUDIENCE_MAPPER_NAME}.protocolMapper`,
  );
  requireEqual(mapper, 'consentRequired', false, `${AUDIENCE_MAPPER_NAME}.consentRequired`);

  const config = requireObject(mapper, 'config', `${AUDIENCE_MAPPER_NAME}.config`);
  requireEqual(config, 'access.token.claim', 'true', `${AUDIENCE_MAPPER_NAME}.access.token.claim`);
  requireEqual(config, 'id.token.claim', 'false', `${AUDIENCE_MAPPER_NAME}.id.token.claim`);
  requireEqual(
    config,
    'userinfo.token.claim',
    'false',
    `${AUDIENCE_MAPPER_NAME}.userinfo.token.claim`,
  );
  requireEqual(
    config,
    'included.custom.audience',
    EXPECTED_AUDIENCE,
    `${AUDIENCE_MAPPER_NAME}.included.custom.audience`,
  );

  if (expectedMapperIds !== undefined) {
    const expectedId = expectedMapperIds.get(AUDIENCE_MAPPER_NAME);
    if (expectedId !== undefined && mapper['id'] !== expectedId) {
      throw new KeycloakConfigError(
        'audit-console verification failed: the audit-service-audience mapper id was not preserved',
      );
    }
  }
}

/**
 * Full verification: the applied representation must match the complete
 * fixture-derived target and every D2-required field (including preserved
 * mapper ids).
 */
export function assertAppliedClient(
  desired: JsonObject,
  applied: JsonObject,
  expectedMapperIds: ReadonlyMap<string, string>,
): void {
  if (!clientMatchesDesired(desired, applied)) {
    throw new KeycloakConfigError(
      'audit-console verification failed: the applied client does not match the realm fixture',
    );
  }
  assertD2Fields(applied, expectedMapperIds);
}

/**
 * Validate the non-D2-required parts of the full fixture client so an
 * incomplete fixture cannot silently become the desired target.
 */
export function assertFixtureShape(client: JsonObject): void {
  for (const key of ['name', 'description'] as const) {
    const value = client[key];
    if (typeof value !== 'string' || value === '') {
      throw new KeycloakConfigError(
        `The realm fixture ${CLIENT_ID} ${key} must be a non-empty string`,
      );
    }
  }
  for (const key of ['consentRequired', 'frontchannelLogout'] as const) {
    if (typeof client[key] !== 'boolean') {
      throw new KeycloakConfigError(`The realm fixture ${CLIENT_ID} ${key} must be a boolean`);
    }
  }
}
