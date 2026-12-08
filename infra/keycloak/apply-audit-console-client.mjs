#!/usr/bin/env node
/**
 * Idempotently apply the development-only `audit-console` browser client to an
 * existing running `audit-dev` realm.
 *
 * `--import-realm` only imports a realm that does not exist yet. An existing
 * development realm therefore needs an explicit operator update. This script:
 *
 *  1. reads the single client definition from the checked-in realm fixture
 *     (no duplicate editable client definition),
 *  2. logs in to the running container with the container's own bootstrap
 *     administrator environment,
 *  3. creates the client if absent, or updates the existing client while
 *     preserving protocol-mapper ids so repeated runs do not duplicate them,
 *  4. verifies the running representation and fails on any drift.
 *
 * It never prints credentials, never deletes data and never touches volumes.
 * Development-only: do not point it at a production Keycloak.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const realmFile = join(here, 'audit-dev-realm.json');
const realmName = process.env.AUDIT_KEYCLOAK_REALM ?? 'audit-dev';
const container = process.env.AUDIT_KEYCLOAK_CONTAINER ?? 'audit-keycloak';
const kcadmPath = '/opt/keycloak/bin/kcadm.sh';

const EXPECTED = {
  clientId: 'audit-console',
  redirectUris: [
    'http://127.0.0.1:5174/auth/callback',
    'http://127.0.0.1:5174/silent-check-sso.html',
  ],
  webOrigins: ['http://127.0.0.1:5174'],
  postLogoutRedirectUri: 'http://127.0.0.1:5174/',
  pkceMethod: 'S256',
  defaultClientScopes: ['profile', 'roles', 'basic', 'web-origins', 'acr'],
  audience: 'audit-service',
};

function kcadm(args, input) {
  const dockerArgs = ['exec'];
  if (input !== undefined) dockerArgs.push('-i');
  dockerArgs.push(container, kcadmPath, ...args);
  return execFileSync('docker', dockerArgs, {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...(input === undefined ? {} : { input }),
  });
}

function login() {
  // Credentials stay inside the container environment and are never printed.
  execFileSync(
    'docker',
    [
      'exec',
      container,
      'sh',
      '-lc',
      '"$0" config credentials --server http://127.0.0.1:8080 --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null',
      kcadmPath,
    ],
    { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
  );
}

function readDesiredClient() {
  const realm = JSON.parse(readFileSync(realmFile, 'utf8'));
  const clients = Array.isArray(realm.clients) ? realm.clients : [];
  const client = clients.find((entry) => entry.clientId === EXPECTED.clientId);
  if (client === undefined) {
    throw new Error(
      `The realm fixture ${realmFile} has no ${EXPECTED.clientId} client.`,
    );
  }
  return client;
}

function findExistingClientId() {
  const output = kcadm([
    'get',
    'clients',
    '-r',
    realmName,
    '-q',
    `clientId=${EXPECTED.clientId}`,
    '--fields',
    'id',
  ]);
  const parsed = JSON.parse(output || '[]');
  const entry = Array.isArray(parsed) ? parsed[0] : undefined;
  return typeof entry?.id === 'string' ? entry.id : null;
}

function mergeProtocolMapperIds(desired, current) {
  const currentMappers = Array.isArray(current.protocolMappers)
    ? current.protocolMappers
    : [];
  const protocolMappers = (desired.protocolMappers ?? []).map((mapper) => {
    const existing = currentMappers.find((entry) => entry.name === mapper.name);
    return typeof existing?.id === 'string'
      ? { ...mapper, id: existing.id }
      : mapper;
  });
  return { ...desired, protocolMappers };
}

function assert(condition, message) {
  if (!condition) throw new Error(`audit-console verification failed: ${message}`);
}

function sameSet(actual, expected) {
  if (!Array.isArray(actual)) return false;
  const left = [...new Set(actual)].sort();
  const right = [...new Set(expected)].sort();
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function verifyClient(client) {
  assert(client.clientId === EXPECTED.clientId, 'clientId');
  assert(client.enabled === true, 'enabled');
  assert(client.publicClient === true, 'publicClient');
  assert(client.bearerOnly === false, 'bearerOnly');
  assert(client.standardFlowEnabled === true, 'standardFlowEnabled');
  assert(client.implicitFlowEnabled === false, 'implicitFlowEnabled');
  assert(client.directAccessGrantsEnabled === false, 'directAccessGrantsEnabled');
  assert(client.serviceAccountsEnabled === false, 'serviceAccountsEnabled');
  assert(client.protocol === 'openid-connect', 'protocol');

  assert(
    sameSet(client.redirectUris, EXPECTED.redirectUris),
    'redirectUris must be exactly the registered development URIs',
  );
  assert(
    sameSet(client.webOrigins, EXPECTED.webOrigins),
    'webOrigins must be exactly the console development origin',
  );
  assert(
    client.attributes?.['post.logout.redirect.uris'] ===
      EXPECTED.postLogoutRedirectUri,
    'post.logout.redirect.uris must be the exact registered post-logout URI',
  );
  assert(
    client.attributes?.['pkce.code.challenge.method'] === EXPECTED.pkceMethod,
    'PKCE S256',
  );

  const defaultScopes = Array.isArray(client.defaultClientScopes)
    ? client.defaultClientScopes
    : [];
  for (const scope of EXPECTED.defaultClientScopes) {
    assert(defaultScopes.includes(scope), `default scope ${scope}`);
  }
  const optionalScopes = Array.isArray(client.optionalClientScopes)
    ? client.optionalClientScopes
    : [];
  assert(
    !defaultScopes.includes('offline_access'),
    'offline_access must not be a default scope',
  );
  assert(
    !optionalScopes.includes('offline_access'),
    'offline_access must not be an optional scope',
  );

  const mappers = Array.isArray(client.protocolMappers)
    ? client.protocolMappers
    : [];
  const audienceMappers = mappers.filter(
    (mapper) => mapper.name === 'audit-service-audience',
  );
  assert(audienceMappers.length === 1, 'exactly one audit-service audience mapper');
  const audienceConfig = audienceMappers[0]?.config ?? {};
  assert(
    audienceConfig['included.custom.audience'] === EXPECTED.audience,
    'audience mapper target',
  );
  assert(
    audienceConfig['access.token.claim'] === 'true',
    'audience mapper must add the access-token audience',
  );
  assert(
    audienceConfig['id.token.claim'] === 'false',
    'audience mapper must not add the ID-token audience',
  );
}

function main() {
  const desired = readDesiredClient();
  login();

  let clientId = findExistingClientId();
  if (clientId === null) {
    kcadm(
      ['create', 'clients', '-r', realmName, '-f', '-'],
      JSON.stringify(desired),
    );
    clientId = findExistingClientId();
  } else {
    const current = JSON.parse(
      kcadm(['get', `clients/${clientId}`, '-r', realmName]),
    );
    kcadm(
      ['update', `clients/${clientId}`, '-r', realmName, '-f', '-'],
      JSON.stringify(mergeProtocolMapperIds(desired, current)),
    );
  }

  assert(clientId !== null, 'client must exist after create/update');
  const applied = JSON.parse(
    kcadm(['get', `clients/${clientId}`, '-r', realmName]),
  );
  verifyClient(applied);

  process.stdout.write(
    [
      `${EXPECTED.clientId} is present in realm ${realmName} and matches the`,
      'development fixture: public client, standard flow, PKCE S256, exact',
      'redirects/web origin/post-logout URI, no direct grants, service account',
      'or offline_access, and an audit-service access-token audience mapper.',
      '',
    ].join(' '),
  );
}

try {
  main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'audit-console apply failed.',
  );
  process.exitCode = 1;
}
