import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RUNTIME_OPERATOR_ONLY_KEYS } from '../src/config/env.validation.js';

const repositoryRoot = resolve(process.cwd(), '../..');

function read(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), 'utf8');
}

describe('M2 infrastructure configuration', () => {
  it('sets the broker-level max_message_size to exactly 1 MiB', () => {
    expect(read('infra/rabbitmq.conf')).toMatch(/^max_message_size = 1048576$/m);
  });

  it('mounts the RabbitMQ configuration read-only into the project broker', () => {
    const compose = read('infra/docker-compose.yml');
    expect(compose).toContain('./rabbitmq.conf:/etc/rabbitmq/rabbitmq.conf:ro');
  });

  it('documents the bound as broker-level with the 64 KiB–1 MiB residual', () => {
    const readme = read('infra/README.md');
    expect(readme).toMatch(/broker-level/i);
    expect(readme).toMatch(/64 KiB–1 MiB/);
    expect(readme).toMatch(/not a per-queue or per-vhost setting/i);
  });
});

describe('M5.0 Compose operator interpolation', () => {
  it('requires the Keycloak bootstrap administrator with no inline fallback', () => {
    const compose = read('infra/docker-compose.yml');
    expect(compose).toContain('${KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME:?');
    expect(compose).toContain('${KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD:?');
    expect(compose).not.toContain('KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME:-');
    expect(compose).not.toContain('KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD:-');
    expect(compose).not.toContain('audit-dev-admin');
    expect(compose).not.toContain('audit_dev_admin_password');
  });

  it('keeps the PostgreSQL and RabbitMQ inline development defaults', () => {
    const compose = read('infra/docker-compose.yml');
    expect(compose).toContain('${POSTGRES_USER:-audit}');
    expect(compose).toContain('${RABBITMQ_DEFAULT_USER:-audit}');
  });
});

const dockerComposeAvailable = (() => {
  const result = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  return result.status === 0;
})();

/**
 * Test-only Compose internal URL placeholders. They carry the same runtime
 * identities as the host defaults and are never real credentials. Both
 * temporary env files must provide them so a missing-Keycloak run fails only on
 * the Keycloak bootstrap variable.
 */
const COMPOSE_INTERNAL_PLACEHOLDERS = [
  'COMPOSE_DATABASE_URL=postgresql://audit_app:change_me_audit_app@postgres:5432/audit_logs?schema=public',
  'COMPOSE_AMQP_CONSUMER_URL=amqp://audit-consumer-dev:change_me_consumer@rabbitmq:5672/',
] as const;

/** Synthetic-only Grafana values; never real operator credentials. */
const GRAFANA_PLACEHOLDERS = [
  'GRAFANA_ADMIN_USER=compose-config-test-grafana-user',
  'GRAFANA_ADMIN_PASSWORD=compose-config-test-grafana-password',
] as const;

/**
 * Compose interpolation also consumes the shell environment, so the parent
 * Keycloak bootstrap and Compose URL variables are removed before every child
 * process. The temporary env-file is then the only possible source for those
 * names.
 */
function sanitizedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME;
  delete env.KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD;
  delete env.COMPOSE_DATABASE_URL;
  delete env.COMPOSE_AMQP_CONSUMER_URL;
  delete env.GRAFANA_ADMIN_USER;
  delete env.GRAFANA_ADMIN_PASSWORD;
  return env;
}

function composeConfigQuiet(envFile: string) {
  return spawnSync(
    'docker',
    ['compose', '--env-file', envFile, '-f', 'infra/docker-compose.yml', 'config', '--quiet'],
    { cwd: repositoryRoot, encoding: 'utf8', env: sanitizedEnv() },
  );
}

function composeConfigJson(envFile: string) {
  return spawnSync(
    'docker',
    [
      'compose',
      '--env-file',
      envFile,
      '-f',
      'infra/docker-compose.yml',
      'config',
      '--format',
      'json',
    ],
    { cwd: repositoryRoot, encoding: 'utf8', env: sanitizedEnv(), maxBuffer: 10 * 1024 * 1024 },
  );
}

/**
 * Value-free helpers: assertion failures must never echo a credentialed URL or
 * a raw environment value into test output.
 */
function requireConfiguredValue(value: unknown, label: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new Error(`Missing or non-string Compose value: ${label}`);
  }
  return value;
}

function parseConfiguredUrl(value: unknown, label: string): URL {
  const raw = requireConfiguredValue(value, label);
  try {
    return new URL(raw);
  } catch {
    throw new Error(`Invalid URL in Compose value: ${label}`);
  }
}

function serviceEnvironment(
  services: Record<string, unknown>,
  service: string,
): Record<string, unknown> {
  const entry = services[service];
  if (typeof entry !== 'object' || entry === null) {
    throw new Error(`Missing Compose service: ${service}`);
  }
  const environment = (entry as { environment?: unknown }).environment;
  if (typeof environment !== 'object' || environment === null) {
    return {};
  }
  return environment as Record<string, unknown>;
}

interface ComposeMountEntry {
  read_only?: unknown;
  source?: unknown;
  target?: unknown;
  type?: unknown;
}

interface ComposeServiceEntry {
  env_file?: unknown;
  image?: unknown;
  ports?: unknown;
  volumes?: unknown;
}

interface ComposePortEntry {
  host_ip?: unknown;
  published?: unknown;
  target?: unknown;
}

/**
 * Task 7.1/design §3 expected development source bind mounts. Each entry is a
 * single directory or file relative to the repository root and the exact
 * container target; whole-tree and `node_modules` mounts are never expected.
 *
 * The API list is granular on purpose: it excludes `apps/api/src/generated`
 * (the image-built Prisma client) and the test-only `main.spec.ts`, so a clean
 * checkout keeps the image-generated client visible.
 */
const API_SOURCE_MOUNTS: readonly (readonly [string, string])[] = [
  ['apps/api/src/amqp', '/app/apps/api/src/amqp'],
  ['apps/api/src/auth', '/app/apps/api/src/auth'],
  ['apps/api/src/broker', '/app/apps/api/src/broker'],
  ['apps/api/src/canonicalization', '/app/apps/api/src/canonicalization'],
  ['apps/api/src/common', '/app/apps/api/src/common'],
  ['apps/api/src/config', '/app/apps/api/src/config'],
  ['apps/api/src/health', '/app/apps/api/src/health'],
  ['apps/api/src/http', '/app/apps/api/src/http'],
  ['apps/api/src/ingestion', '/app/apps/api/src/ingestion'],
  ['apps/api/src/keycloak-admin', '/app/apps/api/src/keycloak-admin'],
  ['apps/api/src/metrics', '/app/apps/api/src/metrics'],
  ['apps/api/src/observability', '/app/apps/api/src/observability'],
  ['apps/api/src/persistence', '/app/apps/api/src/persistence'],
  ['apps/api/src/prisma', '/app/apps/api/src/prisma'],
  ['apps/api/src/producer', '/app/apps/api/src/producer'],
  ['apps/api/src/query', '/app/apps/api/src/query'],
  ['apps/api/src/redaction', '/app/apps/api/src/redaction'],
  ['apps/api/src/rejection', '/app/apps/api/src/rejection'],
  ['apps/api/src/time', '/app/apps/api/src/time'],
  ['apps/api/src/validation', '/app/apps/api/src/validation'],
  ['apps/api/src/app.module.ts', '/app/apps/api/src/app.module.ts'],
  ['apps/api/src/main.ts', '/app/apps/api/src/main.ts'],
  ['apps/api/scripts', '/app/apps/api/scripts'],
  ['config', '/app/config'],
  ['docs/schemas/event.v1.schema.json', '/app/docs/schemas/event.v1.schema.json'],
];

const CONSOLE_SOURCE_MOUNTS: readonly (readonly [string, string])[] = [
  ['apps/console/src', '/app/apps/console/src'],
  ['apps/console/public', '/app/apps/console/public'],
  ['apps/console/index.html', '/app/apps/console/index.html'],
  ['apps/console/vite.config.ts', '/app/apps/console/vite.config.ts'],
  ['apps/console/tsconfig.json', '/app/apps/console/tsconfig.json'],
  ['apps/console/tsconfig.e2e.json', '/app/apps/console/tsconfig.e2e.json'],
];

/**
 * Targets that would hide image-provided dependencies, the image-generated
 * Prisma client or workspace links.
 */
const WHOLE_TREE_MOUNT_TARGETS: readonly string[] = [
  '/',
  '/app',
  '/app/apps',
  '/app/apps/api',
  '/app/apps/api/src',
  '/app/apps/api/src/generated',
  '/app/apps/console',
  '/app/apps/api/node_modules',
  '/app/apps/console/node_modules',
  '/app/node_modules',
];

function resolvedComposeServices(envFile: string): Record<string, unknown> {
  const result = composeConfigJson(envFile);
  if (result.status !== 0) {
    throw new Error('docker compose config --format json failed');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error('docker compose config --format json did not return JSON');
  }

  const services = (parsed as { services?: unknown }).services;
  if (typeof services !== 'object' || services === null) {
    throw new Error('docker compose config output has no services');
  }
  return services as Record<string, unknown>;
}

function composeService(
  services: Record<string, unknown>,
  service: string,
): ComposeServiceEntry {
  const entry = services[service];
  if (typeof entry !== 'object' || entry === null) {
    throw new Error(`Missing Compose service: ${service}`);
  }
  return entry as ComposeServiceEntry;
}

function serviceMounts(
  services: Record<string, unknown>,
  service: string,
): ComposeMountEntry[] {
  const volumes = composeService(services, service).volumes;
  if (volumes === undefined) {
    return [];
  }
  if (!Array.isArray(volumes)) {
    throw new Error(`Unexpected Compose volumes for service: ${service}`);
  }
  return volumes as ComposeMountEntry[];
}

function mountTargets(
  services: Record<string, unknown>,
  service: string,
  type: 'bind' | 'volume',
): string[] {
  return serviceMounts(services, service)
    .filter((mount) => mount.type === type)
    .map((mount) => requireConfiguredValue(mount.target, `${service}.${type}.target`))
    .sort();
}

function mountSources(
  services: Record<string, unknown>,
  service: string,
  type: 'bind' | 'volume',
): string[] {
  return serviceMounts(services, service)
    .filter((mount) => mount.type === type)
    .map((mount) => requireConfiguredValue(mount.source, `${service}.${type}.source`))
    .sort();
}

function readOnlyMountTargets(
  services: Record<string, unknown>,
  service: string,
): string[] {
  return serviceMounts(services, service)
    .filter((mount) => mount.type === 'bind' && mount.read_only === true)
    .map((mount) => requireConfiguredValue(mount.target, `${service}.readOnly.target`))
    .sort();
}

function bindMountPairs(
  services: Record<string, unknown>,
  service: string,
): string[] {
  return serviceMounts(services, service)
    .filter((mount) => mount.type === 'bind')
    .map(
      (mount) =>
        `${requireConfiguredValue(mount.source, `${service}.bind.source`)} -> ${requireConfiguredValue(mount.target, `${service}.bind.target`)}`,
    )
    .sort();
}

function expectedBindMountPairs(
  entries: readonly (readonly [string, string])[],
): string[] {
  return entries
    .map(([source, target]) => `${resolve(repositoryRoot, source)} -> ${target}`)
    .sort();
}

function wholeTreeMountTargets(
  services: Record<string, unknown>,
  service: string,
): string[] {
  return serviceMounts(services, service)
    .map((mount) => requireConfiguredValue(mount.target, `${service}.volume.target`))
    .filter(
      (target) =>
        WHOLE_TREE_MOUNT_TARGETS.includes(target) ||
        target.split('/').includes('node_modules'),
    );
}

function servicePorts(
  services: Record<string, unknown>,
  service: string,
): ComposePortEntry[] {
  const ports = composeService(services, service).ports;
  if (ports === undefined) {
    return [];
  }
  if (!Array.isArray(ports)) {
    throw new Error(`Unexpected Compose ports for service: ${service}`);
  }
  return ports as ComposePortEntry[];
}

function publishedHostPorts(
  services: Record<string, unknown>,
  service: string,
): string[] {
  return servicePorts(services, service)
    .map((port) => requireConfiguredValue(port.published, `${service}.port.published`))
    .sort();
}

describe('M5.0 host fallback and Compose overrides in .env.example', () => {
  it('keeps the four host loopback defaults and adds the internal URL placeholders', () => {
    const example = read('.env.example');
    expect(example).toMatch(/^HOST=127\.0\.0\.1$/m);
    expect(example).toMatch(/^CONSUMER_METRICS_HOST=127\.0\.0\.1$/m);
    expect(example).toMatch(/^DEV_SERVER_HOST=127\.0\.0\.1$/m);
    expect(example).toMatch(/^DEV_API_PROXY_TARGET=http:\/\/127\.0\.0\.1:3100$/m);
    for (const placeholder of COMPOSE_INTERNAL_PLACEHOLDERS) {
      expect(example).toContain(placeholder);
    }
  });
});

describe.skipIf(!dockerComposeAvailable)('M5.0 Compose interpolation behaviour', () => {
  let tempDir = '';

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'audit-compose-config-'));
    // Compose URL and Grafana placeholders are present so this file fails only
    // on the missing Keycloak bootstrap variable.
    writeFileSync(
      join(tempDir, 'missing-keycloak.env'),
      [...COMPOSE_INTERNAL_PLACEHOLDERS, ...GRAFANA_PLACEHOLDERS, ''].join('\n'),
      { mode: 0o600 },
    );
    // Test-only placeholders; never real credentials or secrets.
    writeFileSync(
      join(tempDir, 'keycloak-placeholders.env'),
      [
        ...COMPOSE_INTERNAL_PLACEHOLDERS,
        ...GRAFANA_PLACEHOLDERS,
        'KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME=compose-config-test-admin',
        'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD=compose-config-test-password',
        '',
      ].join('\n'),
      { mode: 0o600 },
    );
    writeFileSync(
      join(tempDir, 'missing-grafana-user.env'),
      [
        ...COMPOSE_INTERNAL_PLACEHOLDERS,
        'GRAFANA_ADMIN_PASSWORD=compose-config-test-grafana-password',
        'KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME=compose-config-test-admin',
        'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD=compose-config-test-password',
        '',
      ].join('\n'),
      { mode: 0o600 },
    );
    writeFileSync(
      join(tempDir, 'missing-grafana-password.env'),
      [
        ...COMPOSE_INTERNAL_PLACEHOLDERS,
        'GRAFANA_ADMIN_USER=compose-config-test-grafana-user',
        'KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME=compose-config-test-admin',
        'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD=compose-config-test-password',
        '',
      ].join('\n'),
      { mode: 0o600 },
    );
  });

  afterAll(() => {
    if (tempDir !== '') {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects a missing Keycloak bootstrap administrator without a fallback', () => {
    const result = composeConfigQuiet(join(tempDir, 'missing-keycloak.env'));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME');
    // The Compose internal URL placeholders are supplied, so the failure is
    // specifically the missing Keycloak bootstrap variable.
    expect(result.stderr).not.toContain('COMPOSE_DATABASE_URL');
    expect(result.stderr).not.toContain('COMPOSE_AMQP_CONSUMER_URL');
  });

  it('accepts placeholder Keycloak bootstrap administrator values', () => {
    const result = composeConfigQuiet(join(tempDir, 'keycloak-placeholders.env'));
    expect(result.status).toBe(0);
  });

  it('rejects a missing Grafana administrator username without a fallback', () => {
    const result = composeConfigQuiet(join(tempDir, 'missing-grafana-user.env'));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('GRAFANA_ADMIN_USER');
    expect(result.stderr).not.toContain('KEYCLOAK_BOOTSTRAP_ADMIN');
  });

  it('rejects a missing Grafana administrator password without a fallback', () => {
    const result = composeConfigQuiet(join(tempDir, 'missing-grafana-password.env'));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('GRAFANA_ADMIN_PASSWORD');
    expect(result.stderr).not.toContain('KEYCLOAK_BOOTSTRAP_ADMIN');
  });

  it('maps Grafana operator values to supported Grafana settings only', () => {
    const services = resolvedComposeServices(join(tempDir, 'keycloak-placeholders.env'));
    const grafana = serviceEnvironment(services, 'grafana');

    expect(grafana.GF_SECURITY_ADMIN_USER).toBe('compose-config-test-grafana-user');
    expect(grafana.GF_SECURITY_ADMIN_PASSWORD).toBe(
      'compose-config-test-grafana-password',
    );

    for (const service of ['api', 'consumer', 'verifier', 'console'] as const) {
      const environment = serviceEnvironment(services, service);
      expect(environment).not.toHaveProperty('GF_SECURITY_ADMIN_USER');
      expect(environment).not.toHaveProperty('GF_SECURITY_ADMIN_PASSWORD');
      expect(environment).not.toHaveProperty('GRAFANA_ADMIN_USER');
      expect(environment).not.toHaveProperty('GRAFANA_ADMIN_PASSWORD');
    }
  });

  it('does not mount the operator env file wholesale into Grafana', () => {
    const services = resolvedComposeServices(join(tempDir, 'keycloak-placeholders.env'));
    expect(composeService(services, 'grafana').env_file).toBeUndefined();
  });

  it('remains valid with the Grafana operator environment supplied', () => {
    const result = composeConfigQuiet(join(tempDir, 'keycloak-placeholders.env'));
    expect(result.status).toBe(0);
  });

  it('resolves Compose internal URLs and bind hosts without operator values', () => {
    const result = composeConfigJson(join(tempDir, 'keycloak-placeholders.env'));
    if (result.status !== 0) {
      throw new Error('docker compose config --format json failed');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(result.stdout);
    } catch {
      throw new Error('docker compose config --format json did not return JSON');
    }

    const services = (parsed as { services?: unknown }).services;
    if (typeof services !== 'object' || services === null) {
      throw new Error('docker compose config output has no services');
    }
    const serviceMap = services as Record<string, unknown>;

    const api = serviceEnvironment(serviceMap, 'api');
    const consumer = serviceEnvironment(serviceMap, 'consumer');
    const consoleEnvironment = serviceEnvironment(serviceMap, 'console');

    const apiDatabase = parseConfiguredUrl(api.DATABASE_URL, 'api.DATABASE_URL');
    expect(apiDatabase.protocol).toBe('postgresql:');
    expect(apiDatabase.hostname).toBe('postgres');
    expect(apiDatabase.port).toBe('5432');
    expect(apiDatabase.pathname).toBe('/audit_logs');
    expect([...apiDatabase.searchParams.keys()]).toEqual(['schema']);
    expect(apiDatabase.searchParams.get('schema')).toBe('public');
    expect(apiDatabase.username).toBe('audit_app');

    const apiAmqp = parseConfiguredUrl(api.AMQP_CONSUMER_URL, 'api.AMQP_CONSUMER_URL');
    expect(apiAmqp.protocol).toBe('amqp:');
    expect(apiAmqp.hostname).toBe('rabbitmq');
    expect(apiAmqp.port).toBe('5672');
    expect(apiAmqp.pathname).toBe('/');
    expect(apiAmqp.search).toBe('');
    expect(apiAmqp.hash).toBe('');
    expect(apiAmqp.username).toBe('audit-consumer-dev');

    expect(api.HOST).toBe('0.0.0.0');

    const apiIssuer = parseConfiguredUrl(api.KEYCLOAK_ISSUER_URL, 'api.KEYCLOAK_ISSUER_URL');
    expect(apiIssuer.protocol).toBe('http:');
    expect(apiIssuer.hostname).toBe('127.0.0.1');
    expect(apiIssuer.port).toBe('8180');
    expect(apiIssuer.pathname).toBe('/realms/audit-dev');

    expect(api.KEYCLOAK_JWKS_URI).toBe(
      'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs',
    );

    const consumerDatabase = parseConfiguredUrl(
      consumer.DATABASE_URL,
      'consumer.DATABASE_URL',
    );
    expect(consumerDatabase.protocol).toBe('postgresql:');
    expect(consumerDatabase.hostname).toBe('postgres');
    expect(consumerDatabase.port).toBe('5432');
    expect(consumerDatabase.pathname).toBe('/audit_logs');
    expect([...consumerDatabase.searchParams.keys()]).toEqual(['schema']);
    expect(consumerDatabase.searchParams.get('schema')).toBe('public');
    expect(consumerDatabase.username).toBe('audit_app');

    const consumerAmqp = parseConfiguredUrl(
      consumer.AMQP_CONSUMER_URL,
      'consumer.AMQP_CONSUMER_URL',
    );
    expect(consumerAmqp.protocol).toBe('amqp:');
    expect(consumerAmqp.hostname).toBe('rabbitmq');
    expect(consumerAmqp.port).toBe('5672');
    expect(consumerAmqp.pathname).toBe('/');
    expect(consumerAmqp.search).toBe('');
    expect(consumerAmqp.hash).toBe('');
    expect(consumerAmqp.username).toBe('audit-consumer-dev');

    expect(consumer.CONSUMER_METRICS_HOST).toBe('0.0.0.0');

    const consumerIssuer = parseConfiguredUrl(
      consumer.KEYCLOAK_ISSUER_URL,
      'consumer.KEYCLOAK_ISSUER_URL',
    );
    expect(consumerIssuer.protocol).toBe('http:');
    expect(consumerIssuer.hostname).toBe('127.0.0.1');
    expect(consumerIssuer.port).toBe('8180');
    expect(consumerIssuer.pathname).toBe('/realms/audit-dev');

    expect(consumer.KEYCLOAK_JWKS_URI).toBe(
      'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs',
    );

    expect(consoleEnvironment.DEV_SERVER_HOST).toBe('0.0.0.0');
    expect(consoleEnvironment.DEV_API_PROXY_TARGET).toBe('http://api:3100');
    expect(consoleEnvironment.VITE_KEYCLOAK_URL).toBe('http://127.0.0.1:8180');
    expect(consoleEnvironment.VITE_KEYCLOAK_REALM).toBe('audit-dev');
    expect(consoleEnvironment.VITE_KEYCLOAK_CLIENT_ID).toBe('audit-console');
    expect(consoleEnvironment.VITE_AUTH_DISABLED).toBe('false');

    const operatorKeys = new Set<string>(RUNTIME_OPERATOR_ONLY_KEYS);
    for (const environment of [api, consumer, consoleEnvironment]) {
      const leaked = Object.keys(environment).filter((key) => operatorKeys.has(key));
      expect(leaked).toEqual([]);
      expect(environment).not.toHaveProperty('POLICY_ATTESTATION_PRIVATE_KEY_FILE');
      expect(environment).not.toHaveProperty('POLICY_ATTESTATION_MANAGEMENT_USER');
      expect(environment).not.toHaveProperty('POLICY_ATTESTATION_MANAGEMENT_PASSWORD');
      expect(environment).not.toHaveProperty('POLICY_ATTESTATION_SEQUENCE_FILE');
      expect(environment).not.toHaveProperty('POLICY_ATTESTATION_LOCK_FILE');
    }

    const verifier = serviceEnvironment(serviceMap, 'verifier');
    expect(verifier.POLICY_ATTESTATION_HEALTH_HOST).toBe('127.0.0.1');
    expect(verifier.POLICY_ATTESTATION_HEALTH_PORT).toBe('3102');
    expect(verifier.POLICY_ATTESTATION_MANAGEMENT_URL).toBe('http://rabbitmq:15672');
  });

  it('keeps the Keycloak hostname and browser-facing audit-console values exact (task 5.1)', () => {
    const services = resolvedComposeServices(join(tempDir, 'keycloak-placeholders.env'));

    // The hostname is the single loopback browser-facing origin; Keycloak
    // compares it literally, so no `localhost` spelling may creep in.
    expect(serviceEnvironment(services, 'keycloak').KC_HOSTNAME).toBe(
      'http://127.0.0.1:8180',
    );

    // The API and the consumer validate the same browser-facing issuer even
    // though only JWKS retrieval uses service DNS (task 5.2).
    for (const service of ['api', 'consumer'] as const) {
      expect(serviceEnvironment(services, service).KEYCLOAK_ISSUER_URL).toBe(
        'http://127.0.0.1:8180/realms/audit-dev',
      );
    }

    expect(serviceEnvironment(services, 'console').VITE_KEYCLOAK_URL).toBe(
      'http://127.0.0.1:8180',
    );

    interface RealmFixtureClient {
      clientId?: unknown;
      redirectUris?: unknown;
      webOrigins?: unknown;
      attributes?: Record<string, unknown>;
    }

    interface RealmFixture {
      clients?: RealmFixtureClient[];
    }

    // Read the single checked-in fixture; never a second editable definition.
    const realm = JSON.parse(read('infra/keycloak/audit-dev-realm.json')) as RealmFixture;
    if (!Array.isArray(realm.clients)) {
      throw new Error('The Keycloak realm fixture must define a clients array');
    }
    const auditConsoleClients = realm.clients.filter(
      (client) => client.clientId === 'audit-console',
    );
    expect(auditConsoleClients).toHaveLength(1);
    const auditConsole = auditConsoleClients[0];
    if (auditConsole === undefined) {
      throw new Error('The Keycloak realm fixture must define the audit-console client');
    }

    const redirectUris = auditConsole.redirectUris;
    const webOrigins = auditConsole.webOrigins;
    expect(redirectUris).toEqual([
      'http://127.0.0.1:5174/auth/callback',
      'http://127.0.0.1:5174/silent-check-sso.html',
    ]);
    expect(webOrigins).toEqual(['http://127.0.0.1:5174']);
    const postLogoutRedirect = auditConsole.attributes?.['post.logout.redirect.uris'];
    expect(postLogoutRedirect).toBe('http://127.0.0.1:5174/');

    // Browser-facing fields are compared as literal strings by Keycloak, so a
    // `localhost` host would break the console flow.
    const browserFacing = [
      ...(Array.isArray(redirectUris) ? redirectUris : []),
      ...(Array.isArray(webOrigins) ? webOrigins : []),
      ...(typeof postLogoutRedirect === 'string' ? [postLogoutRedirect] : []),
    ].filter((value): value is string => typeof value === 'string');
    expect(browserFacing.filter((value) => /localhost/i.test(value))).toEqual([]);
  });

  it('mounts only targeted development sources for api, consumer, verifier and console', () => {
    const services = resolvedComposeServices(join(tempDir, 'keycloak-placeholders.env'));

    for (const service of ['api', 'consumer', 'verifier'] as const) {
      expect(bindMountPairs(services, service)).toEqual(
        expectedBindMountPairs(API_SOURCE_MOUNTS),
      );
      expect(readOnlyMountTargets(services, service)).toEqual([
        '/app/config',
        '/app/docs/schemas/event.v1.schema.json',
      ]);
      // The image-generated Prisma client must stay visible: neither the whole
      // `src` tree nor `src/generated` may be mounted over.
      expect(mountTargets(services, service, 'bind')).not.toContain('/app/apps/api/src');
      expect(mountTargets(services, service, 'bind')).not.toContain(
        '/app/apps/api/src/generated',
      );
      expect(mountSources(services, service, 'bind')).not.toContain(
        resolve(repositoryRoot, 'apps/api/src/generated'),
      );
    }

    expect(serviceMounts(services, 'api')).toHaveLength(API_SOURCE_MOUNTS.length);

    expect(serviceMounts(services, 'consumer')).toHaveLength(API_SOURCE_MOUNTS.length + 4);
    expect(mountSources(services, 'consumer', 'volume')).toEqual([
      'audit-policy-attestations',
      'audit-policy-challenges',
      'audit-policy-consumer',
      'audit-policy-keys',
    ]);
    expect(mountSources(services, 'consumer', 'volume')).not.toContain('audit-policy-verifier');

    expect(serviceMounts(services, 'verifier')).toHaveLength(API_SOURCE_MOUNTS.length + 4);
    expect(mountSources(services, 'verifier', 'volume')).toEqual([
      'audit-policy-attestations',
      'audit-policy-challenges',
      'audit-policy-keys',
      'audit-policy-verifier',
    ]);

    expect(bindMountPairs(services, 'console')).toEqual(
      expectedBindMountPairs(CONSOLE_SOURCE_MOUNTS),
    );
    expect(readOnlyMountTargets(services, 'console')).toEqual([]);
    expect(serviceMounts(services, 'console')).toHaveLength(CONSOLE_SOURCE_MOUNTS.length);

    for (const service of ['api', 'consumer', 'verifier', 'console'] as const) {
      expect(wholeTreeMountTargets(services, service)).toEqual([]);
    }
  });

  it('preserves existing infrastructure mounts and loopback-only published ports', () => {
    const services = resolvedComposeServices(join(tempDir, 'keycloak-placeholders.env'));

    expect(mountSources(services, 'postgres', 'volume')).toEqual(['audit-postgres-data']);
    expect(mountTargets(services, 'postgres', 'volume')).toEqual(['/var/lib/postgresql']);

    expect(mountSources(services, 'rabbitmq', 'volume')).toEqual(['audit-rabbitmq-data']);
    expect(mountTargets(services, 'rabbitmq', 'volume')).toEqual(['/var/lib/rabbitmq']);
    expect(mountTargets(services, 'rabbitmq', 'bind')).toEqual(['/etc/rabbitmq/rabbitmq.conf']);
    expect(readOnlyMountTargets(services, 'rabbitmq')).toEqual(['/etc/rabbitmq/rabbitmq.conf']);

    expect(mountSources(services, 'keycloak', 'volume')).toEqual(['keycloak-data']);
    expect(mountTargets(services, 'keycloak', 'volume')).toEqual(['/opt/keycloak/data']);
    expect(mountTargets(services, 'keycloak', 'bind')).toEqual([
      '/opt/keycloak/data/import/audit-dev-realm.json',
    ]);
    expect(readOnlyMountTargets(services, 'keycloak')).toEqual([
      '/opt/keycloak/data/import/audit-dev-realm.json',
    ]);
    expect(serviceMounts(services, 'keycloak')).toHaveLength(2);

    expect(mountSources(services, 'prometheus', 'volume')).toEqual(['prometheus-data']);
    expect(mountTargets(services, 'prometheus', 'volume')).toEqual(['/prometheus']);

    expect(mountSources(services, 'grafana', 'volume')).toEqual(['grafana-data']);
    expect(mountTargets(services, 'grafana', 'volume')).toEqual(['/var/lib/grafana']);

    const expectedPublishedPorts: Record<string, readonly string[]> = {
      api: ['3100'],
      console: ['5174'],
      consumer: ['3101'],
      grafana: ['3001'],
      keycloak: ['8180'],
      postgres: ['5433'],
      prometheus: ['9090'],
      rabbitmq: ['15672', '5672'],
      verifier: [],
    };
    for (const [service, expected] of Object.entries(expectedPublishedPorts)) {
      expect(publishedHostPorts(services, service)).toEqual([...expected].sort());
    }

    const nonLoopback: string[] = [];
    for (const service of Object.keys(services)) {
      for (const port of servicePorts(services, service)) {
        if (port.host_ip !== '127.0.0.1') {
          nonLoopback.push(`${service}:${String(port.target)}`);
        }
      }
    }
    expect(nonLoopback).toEqual([]);
  });

  it('keeps the image-generated Prisma client visible under the granular API mounts', (context) => {
    const services = resolvedComposeServices(join(tempDir, 'keycloak-placeholders.env'));
    const image = requireConfiguredValue(composeService(services, 'api').image, 'api.image');

    // The probe needs the locally built development image. Skip cleanly instead
    // of making the suite depend on a build that this harness cannot perform.
    const inspection = spawnSync(
      'docker',
      ['image', 'inspect', '--format', '{{.Id}}', image],
      { encoding: 'utf8' },
    );
    if (inspection.status !== 0) {
      context.skip(`API image not available locally: ${image}`);
      return;
    }

    // Reuse the resolved API bind mounts exactly as Compose would apply them,
    // so the probe proves the granular mounts do not hide image content.
    const volumeArguments = serviceMounts(services, 'api')
      .filter((mount) => mount.type === 'bind')
      .flatMap((mount) => {
        const source = requireConfiguredValue(mount.source, 'api.bind.source');
        const target = requireConfiguredValue(mount.target, 'api.bind.target');
        const mode = mount.read_only === true ? ':ro' : '';
        return ['--volume', `${source}:${target}${mode}`];
      });

    // Disposable, offline, app-only probe. No Compose project, env file,
    // dependency service or network is used, and nothing is started.
    const result = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        '--pull',
        'never',
        '--network',
        'none',
        ...volumeArguments,
        '--entrypoint',
        'sh',
        image,
        '-c',
        'test -f /app/apps/api/src/generated/prisma/client.ts && test -d /app/apps/api/node_modules',
      ],
      { encoding: 'utf8' },
    );

    expect(result.status).toBe(0);
  });
});
