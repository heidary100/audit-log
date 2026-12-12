import { describe, expect, it } from 'vitest';
import {
  assertApprovedDevelopmentEndpoints,
  assertComposeJwksConfigured,
  INTERNAL_COMPOSE_JWKS_URI,
  isExactInternalComposeJwksUri,
  type ComposeJwksAssertionInput,
  type DevelopmentEndpointInput,
} from './development-endpoint-allowlist.js';

const COMPOSE_PASSWORD = 'compose-only-password';
const HOST_PASSWORD = 'host-only-password';

const composeInput: DevelopmentEndpointInput = {
  DATABASE_URL: `postgresql://audit_app:${COMPOSE_PASSWORD}@postgres:5432/audit_logs?schema=public`,
  AMQP_CONSUMER_URL: `amqp://audit-consumer-dev:${COMPOSE_PASSWORD}@rabbitmq:5672/`,
  KEYCLOAK_JWKS_URI: INTERNAL_COMPOSE_JWKS_URI,
};

const hostInput: DevelopmentEndpointInput = {
  DATABASE_URL: `postgresql://audit_app:${HOST_PASSWORD}@127.0.0.1:5433/audit_logs`,
  AMQP_CONSUMER_URL: `amqp://audit-consumer-dev:${HOST_PASSWORD}@127.0.0.1:5672`,
  KEYCLOAK_JWKS_URI: undefined,
};

function compose(overrides: Partial<DevelopmentEndpointInput> = {}): DevelopmentEndpointInput {
  return { ...composeInput, ...overrides };
}

function host(overrides: Partial<DevelopmentEndpointInput> = {}): DevelopmentEndpointInput {
  return { ...hostInput, ...overrides };
}

const DATABASE_ERROR =
  /loopback database host or the approved Compose endpoint/;
const BROKER_ERROR = /loopback broker host or the approved Compose endpoint/;
const COMPOSE_JWKS_ERROR = /approved internal JWKS endpoint in the Compose profile/;
const HOST_JWKS_ERROR = /loopback explicit JWKS host/;
const MIXED_ERROR = /one consistent development endpoint profile/;
const COMPOSE_JWKS_MISSING_ERROR =
  /KEYCLOAK_JWKS_URI is required for the Compose development profile; discovery inside the API container is prohibited/;
const COMPOSE_JWKS_NOT_EXACT_ERROR =
  /KEYCLOAK_JWKS_URI must be the exact internal Compose JWKS endpoint in the Compose development profile/;

function composeAssertion(
  overrides: Partial<ComposeJwksAssertionInput> = {},
): ComposeJwksAssertionInput {
  return {
    NODE_ENV: 'development',
    DATABASE_URL: composeInput.DATABASE_URL,
    AMQP_CONSUMER_URL: composeInput.AMQP_CONSUMER_URL,
    KEYCLOAK_JWKS_URI: INTERNAL_COMPOSE_JWKS_URI,
    ...overrides,
  };
}

describe('assertApprovedDevelopmentEndpoints', () => {
  describe('accepted profiles', () => {
    it('accepts the exact Compose profile and returns its name', () => {
      expect(assertApprovedDevelopmentEndpoints(compose())).toBe('compose');
    });

    it.each([
      ['the postgres scheme alias', 'postgres://audit_app:p@postgres:5432/audit_logs?schema=public'],
      ['an omitted default database port', 'postgresql://audit_app:p@postgres/audit_logs?schema=public'],
      ['a percent-encoded password character', 'postgresql://audit_app:p%40ss@postgres:5432/audit_logs?schema=public'],
      ['a default broker port', 'amqp://audit-consumer-dev:p@rabbitmq/'],
      ['an omitted broker port and trailing slash', 'amqp://audit-consumer-dev:p@rabbitmq:5672/'],
      ['an omitted broker port and no path', 'amqp://audit-consumer-dev:p@rabbitmq'],
    ])('accepts %s in the Compose profile', (_label, databaseOrBroker) => {
      const value = databaseOrBroker.startsWith('postgres')
        ? compose({ DATABASE_URL: databaseOrBroker })
        : compose({ AMQP_CONSUMER_URL: databaseOrBroker });
      expect(assertApprovedDevelopmentEndpoints(value)).toBe('compose');
    });

    it('accepts the host profile and returns its name', () => {
      expect(assertApprovedDevelopmentEndpoints(host())).toBe('host');
    });

    it.each(['127.0.0.1', 'localhost', '[::1]'])(
      'accepts loopback database and broker hosts %s in the host profile',
      (loopback) => {
        expect(
          assertApprovedDevelopmentEndpoints(
            host({
              DATABASE_URL: `postgresql://audit_app:p@${loopback}:5433/audit_logs?schema=public`,
              AMQP_CONSUMER_URL: `amqp://audit-consumer-dev:p@${loopback}:5672/`,
            }),
          ),
        ).toBe('host');
      },
    );

    it.each([
      'http://127.0.0.1:8180/jwks',
      'http://localhost:8180/realms/audit-dev/protocol/openid-connect/certs',
      'http://[::1]:8180/jwks',
    ])('accepts the canonical host JWKS path %s', (jwksUri) => {
      expect(assertApprovedDevelopmentEndpoints(host({ KEYCLOAK_JWKS_URI: jwksUri }))).toBe('host');
    });
  });

  describe('database rejection matrix (raw and parsed)', () => {
    it.each([
      ['no scheme separator', 'not a url'],
      ['a scheme separator at the start', '://postgres/audit_logs'],
      ['an empty remainder', 'postgresql://'],
      ['an empty authority', 'postgresql:///audit_logs?schema=public'],
      ['multiple userinfo separators', 'postgresql://audit_app:p@evil@postgres:5432/audit_logs?schema=public'],
      ['userinfo without a password separator', 'postgresql://audit_app@postgres:5432/audit_logs?schema=public'],
      ['an empty username', 'postgresql://:p@postgres:5432/audit_logs?schema=public'],
      ['an empty host', 'postgresql://audit_app:p@/audit_logs?schema=public'],
      ['an empty host with a port', 'postgresql://audit_app:p@:5433/audit_logs'],
      ['an unclosed IPv6 bracket', 'postgresql://audit_app:p@[::1:5433/audit_logs'],
      ['an IPv6 host without a port', 'postgresql://audit_app:p@[::1]/audit_logs'],
      ['an IPv6 suffix', 'postgresql://audit_app:p@[::1]x/audit_logs'],
      ['a non-numeric IPv6 port', 'postgresql://audit_app:p@[::1]:abc/audit_logs'],
      ['a non-numeric port', 'postgresql://audit_app:p@postgres:abc/audit_logs?schema=public'],
      ['an out-of-range parsed port', 'postgresql://audit_app:p@postgres:99999/audit_logs?schema=public'],
      ['an uppercase scheme', 'POSTGRESQL://audit_app:p@postgres:5432/audit_logs?schema=public'],
      ['a fragment', 'postgresql://audit_app:p@postgres:5432/audit_logs?schema=public#frag'],
      ['a backslash', 'postgresql://audit_app:p@postgres:5432/audit_logs\\'],
      ['a non-PostgreSQL scheme', 'mysql://audit_app:p@postgres:5432/audit_logs?schema=public'],
      ['a wrong username', 'postgresql://audit:p@postgres:5432/audit_logs?schema=public'],
      ['a percent-encoded username', 'postgresql://%61udit_app:p@postgres:5432/audit_logs?schema=public'],
      ['a username normalized by the URL parser', 'postgresql://audit app:p@postgres:5432/audit_logs?schema=public'],
      ['a wrong host', 'postgresql://audit_app:p@db:5432/audit_logs?schema=public'],
      ['an uppercase host', 'postgresql://audit_app:p@POSTGRES:5432/audit_logs?schema=public'],
      ['a trailing-dot host', 'postgresql://audit_app:p@postgres.:5432/audit_logs?schema=public'],
      ['an IP literal for the Compose host', 'postgresql://audit_app:p@127.0.0.1:5432/audit_logs?schema=public'],
      ['an IPv6 literal for the Compose host', 'postgresql://audit_app:p@[::1]:5432/audit_logs?schema=public'],
      ['a wrong port', 'postgresql://audit_app:p@postgres:5433/audit_logs?schema=public'],
      ['a wrong database', 'postgresql://audit_app:p@postgres:5432/other?schema=public'],
      ['a trailing-slash path', 'postgresql://audit_app:p@postgres:5432/audit_logs/?schema=public'],
      ['a doubled path', 'postgresql://audit_app:p@postgres:5432//audit_logs?schema=public'],
      ['a dot-segment path', 'postgresql://audit_app:p@postgres:5432/audit_logs/../audit_logs?schema=public'],
      ['an encoded path', 'postgresql://audit_app:p@postgres:5432/%61udit_logs?schema=public'],
      ['a missing schema query', 'postgresql://audit_app:p@postgres:5432/audit_logs'],
      ['an empty query delimiter', 'postgresql://audit_app:p@postgres:5432/audit_logs?'],
      ['an empty query parameter', 'postgresql://audit_app:p@postgres:5432/audit_logs?&'],
      ['an empty query name', 'postgresql://audit_app:p@postgres:5432/audit_logs?=public'],
      ['an empty query value', 'postgresql://audit_app:p@postgres:5432/audit_logs?schema='],
      ['a query override', 'postgresql://audit_app:p@postgres:5432/audit_logs?schema=public&host=evil'],
      ['a duplicate schema query', 'postgresql://audit_app:p@postgres:5432/audit_logs?schema=public&schema=public'],
      ['an encoded query name', 'postgresql://audit_app:p@postgres:5432/audit_logs?%73chema=public'],
      ['an encoded query value', 'postgresql://audit_app:p@postgres:5432/audit_logs?schema=%70ublic'],
      ['an unknown query parameter', 'postgresql://audit_app:p@postgres:5432/audit_logs?schema=public&x=1'],
      ['no query on a query-only URL', 'postgresql://audit_app:p@postgres:5432?schema=public'],
    ])('rejects %s', (_label, databaseUrl) => {
      expect(() => assertApprovedDevelopmentEndpoints(compose({ DATABASE_URL: databaseUrl }))).toThrow(
        DATABASE_ERROR,
      );
    });

    it.each([
      ['the default host port', `postgresql://audit_app:p@127.0.0.1:5432/audit_logs`],
      ['an omitted host port', `postgresql://audit_app:p@localhost/audit_logs`],
      ['a non-loopback host', `postgresql://audit_app:p@db.example.org:5433/audit_logs`],
      ['a named database', `postgresql://audit_app:p@127.0.0.1:5433/other`],
      ['a query override', `postgresql://audit_app:p@127.0.0.1:5433/audit_logs?schema=public&x=1`],
      ['a duplicate schema query', `postgresql://audit_app:p@127.0.0.1:5433/audit_logs?schema=public&schema=public`],
      ['an encoded query value', `postgresql://audit_app:p@127.0.0.1:5433/audit_logs?schema=%70ublic`],
      ['a non-PostgreSQL scheme', `mysql://audit_app:p@127.0.0.1:5433/audit_logs`],
      ['a wrong username', `postgresql://audit:p@127.0.0.1:5433/audit_logs`],
    ])('rejects the host profile with %s', (_label, databaseUrl) => {
      expect(() => assertApprovedDevelopmentEndpoints(host({ DATABASE_URL: databaseUrl }))).toThrow(
        DATABASE_ERROR,
      );
    });
  });

  describe('broker rejection matrix (raw and parsed)', () => {
    it.each([
      ['no scheme separator', 'not a url'],
      ['an empty remainder', 'amqp://'],
      ['an empty authority', 'amqp:///'],
      ['multiple userinfo separators', 'amqp://audit-consumer-dev:p@evil@rabbitmq:5672/'],
      ['userinfo without a password separator', 'amqp://audit-consumer-dev@rabbitmq:5672/'],
      ['an empty username', 'amqp://:p@rabbitmq:5672/'],
      ['an empty host', 'amqp://audit-consumer-dev:p@/'],
      ['an unclosed IPv6 bracket', 'amqp://audit-consumer-dev:p@[::1:5672/'],
      ['a non-numeric port', 'amqp://audit-consumer-dev:p@rabbitmq:abc/'],
      ['an uppercase scheme', 'AMQP://audit-consumer-dev:p@rabbitmq:5672/'],
      ['a fragment', 'amqp://audit-consumer-dev:p@rabbitmq:5672/#frag'],
      ['a backslash', 'amqp://audit-consumer-dev:p@rabbitmq:5672/\\'],
      ['an amqps scheme', 'amqps://audit-consumer-dev:p@rabbitmq:5672/'],
      ['a wrong username', 'amqp://audit:p@rabbitmq:5672/'],
      ['a percent-encoded username', 'amqp://%61udit-consumer-dev:p@rabbitmq:5672/'],
      ['a wrong host', 'amqp://audit-consumer-dev:p@broker:5672/'],
      ['an uppercase host', 'amqp://audit-consumer-dev:p@RABBITMQ:5672/'],
      ['a trailing-dot host', 'amqp://audit-consumer-dev:p@rabbitmq.:5672/'],
      ['an IP literal for the Compose host', 'amqp://audit-consumer-dev:p@192.0.2.10:5672/'],
      ['an IPv6 literal for the Compose host', 'amqp://audit-consumer-dev:p@[2001:db8::1]:5672/'],
      ['an encoded host', 'amqp://audit-consumer-dev:p@rabbit%6Dq:5672/'],
      ['a wrong port', 'amqp://audit-consumer-dev:p@rabbitmq:5673/'],
      ['a named vhost', 'amqp://audit-consumer-dev:p@rabbitmq:5672/audit'],
      ['a doubled vhost path', 'amqp://audit-consumer-dev:p@rabbitmq:5672//'],
      ['a query', 'amqp://audit-consumer-dev:p@rabbitmq:5672/?x=1'],
      ['an empty query delimiter', 'amqp://audit-consumer-dev:p@rabbitmq:5672/?'],
    ])('rejects %s', (_label, brokerUrl) => {
      expect(() =>
        assertApprovedDevelopmentEndpoints(compose({ AMQP_CONSUMER_URL: brokerUrl })),
      ).toThrow(BROKER_ERROR);
    });

    it.each([
      ['an omitted host port', 'amqp://audit-consumer-dev:p@127.0.0.1/'],
      ['a wrong host port', 'amqp://audit-consumer-dev:p@127.0.0.1:5673/'],
      ['a named vhost', 'amqp://audit-consumer-dev:p@127.0.0.1:5672/audit'],
      ['a query', 'amqp://audit-consumer-dev:p@127.0.0.1:5672/?x=1'],
      ['a non-loopback host', 'amqp://audit-consumer-dev:p@broker.example.org:5672/'],
      ['an amqps scheme', 'amqps://audit-consumer-dev:p@127.0.0.1:5672/'],
    ])('rejects the host profile with %s', (_label, brokerUrl) => {
      expect(() =>
        assertApprovedDevelopmentEndpoints(host({ AMQP_CONSUMER_URL: brokerUrl })),
      ).toThrow(BROKER_ERROR);
    });
  });

  describe('Compose JWKS rejection matrix', () => {
    it.each([
      ['a missing URI', undefined],
      ['a host-profile URI', 'http://127.0.0.1:8180/jwks'],
      ['HTTPS', 'https://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['userinfo', 'http://user:pass@keycloak:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['a wrong host', 'http://postgres:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['an uppercase host', 'http://KEYCLOAK:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['a trailing-dot host', 'http://keycloak.:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['an IP literal', 'http://127.0.0.1:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['an IPv6 literal', 'http://[::1]:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['an encoded host', 'http://key%63loak:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['an omitted port', 'http://keycloak/realms/audit-dev/protocol/openid-connect/certs'],
      ['a wrong port', 'http://keycloak:8081/realms/audit-dev/protocol/openid-connect/certs'],
      ['a default HTTP port that parses away', 'http://keycloak:80/realms/audit-dev/protocol/openid-connect/certs'],
      ['a wrong path', 'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/other'],
      ['a trailing slash', 'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs/'],
      ['an extra segment', 'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs/extra'],
      ['a doubled path', 'http://keycloak:8080//realms/audit-dev/protocol/openid-connect/certs'],
      ['a dot-segment path', 'http://keycloak:8080/realms/audit-dev/../audit-dev/protocol/openid-connect/certs'],
      ['an encoded dot segment', 'http://keycloak:8080/realms/audit-dev/%2e%2e/protocol/openid-connect/certs'],
      ['an encoded slash', 'http://keycloak:8080/realms%2faudit-dev/protocol/openid-connect/certs'],
      ['an encoded backslash', 'http://keycloak:8080/realms%5caudit-dev/protocol/openid-connect/certs'],
      ['a query', `${INTERNAL_COMPOSE_JWKS_URI}?x=1`],
      ['an empty query delimiter', `${INTERNAL_COMPOSE_JWKS_URI}?`],
      ['a fragment', `${INTERNAL_COMPOSE_JWKS_URI}#frag`],
    ])('rejects %s', (_label, jwksUri) => {
      expect(() =>
        assertApprovedDevelopmentEndpoints(compose({ KEYCLOAK_JWKS_URI: jwksUri })),
      ).toThrow(COMPOSE_JWKS_ERROR);
    });
  });

  describe('host JWKS rejection matrix', () => {
    it.each([
      ['HTTPS', 'https://127.0.0.1:8180/jwks'],
      ['userinfo', 'http://user:pass@127.0.0.1:8180/jwks'],
      ['a non-loopback host', 'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['an uppercase host', 'http://LOCALHOST:8180/jwks'],
      ['a trailing-dot host', 'http://localhost.:8180/jwks'],
      ['a wrong port', 'http://127.0.0.1:8080/jwks'],
      ['an omitted port', 'http://127.0.0.1/jwks'],
      ['a default HTTP port that parses away', 'http://127.0.0.1:80/jwks'],
      ['no path', 'http://127.0.0.1:8180'],
      ['a root path', 'http://127.0.0.1:8180/'],
      ['a trailing slash', 'http://127.0.0.1:8180/jwks/'],
      ['a doubled path', 'http://127.0.0.1:8180//jwks'],
      ['an encoded slash', 'http://127.0.0.1:8180/%2fjwks'],
      ['an encoded dot segment', 'http://127.0.0.1:8180/%2e%2e/jwks'],
      ['a traversal path', 'http://127.0.0.1:8180/a/../jwks'],
      ['a query', 'http://127.0.0.1:8180/jwks?x=1'],
      ['an empty query delimiter', 'http://127.0.0.1:8180/jwks?'],
      ['a fragment', 'http://127.0.0.1:8180/jwks#frag'],
    ])('rejects %s', (_label, jwksUri) => {
      expect(() =>
        assertApprovedDevelopmentEndpoints(host({ KEYCLOAK_JWKS_URI: jwksUri })),
      ).toThrow(HOST_JWKS_ERROR);
    });
  });

  describe('profile consistency', () => {
    it('rejects Compose database with a host broker', () => {
      expect(() =>
        assertApprovedDevelopmentEndpoints(
          compose({ AMQP_CONSUMER_URL: hostInput.AMQP_CONSUMER_URL }),
        ),
      ).toThrow(MIXED_ERROR);
    });

    it('rejects a host database with a Compose broker', () => {
      expect(() =>
        assertApprovedDevelopmentEndpoints(
          host({ AMQP_CONSUMER_URL: composeInput.AMQP_CONSUMER_URL }),
        ),
      ).toThrow(MIXED_ERROR);
    });

    it('rejects a Compose database/broker with a host JWKS', () => {
      expect(() =>
        assertApprovedDevelopmentEndpoints(
          compose({ KEYCLOAK_JWKS_URI: 'http://127.0.0.1:8180/jwks' }),
        ),
      ).toThrow(COMPOSE_JWKS_ERROR);
    });

    it('rejects a host database/broker with a Compose JWKS', () => {
      expect(() =>
        assertApprovedDevelopmentEndpoints(
          host({ KEYCLOAK_JWKS_URI: INTERNAL_COMPOSE_JWKS_URI }),
        ),
      ).toThrow(HOST_JWKS_ERROR);
    });
  });

  describe('sanitized errors and code-defined scope', () => {
    it('does not echo credentials or raw URLs in a database error', () => {
      const secret = 'super-secret-password';
      const raw = `postgresql://audit_app:${secret}@evil.example.org:5432/audit_logs?schema=public`;
      try {
        assertApprovedDevelopmentEndpoints(compose({ DATABASE_URL: raw }));
        throw new Error('expected rejection');
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toMatch(DATABASE_ERROR);
        expect(message).not.toContain(secret);
        expect(message).not.toContain('audit_app');
        expect(message).not.toContain('evil.example.org');
        expect(message).not.toContain('postgresql://');
      }
    });

    it('does not echo a JWKS URL in a host-profile JWKS error', () => {
      const raw = 'http://user:secret@127.0.0.1:8180/jwks?token=secret';
      try {
        assertApprovedDevelopmentEndpoints(host({ KEYCLOAK_JWKS_URI: raw }));
        throw new Error('expected rejection');
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toMatch(HOST_JWKS_ERROR);
        expect(message).not.toContain('secret');
        expect(message).not.toContain('127.0.0.1');
        expect(message).not.toContain('http://');
      }
    });

    it('ignores additional unknown properties instead of widening the allowlist', () => {
      const widened = {
        ...compose(),
        ALLOWED_HOSTS: 'evil.example.org',
        DEVELOPMENT_ALLOWLIST: 'postgres:5432,evil:5432',
      } as DevelopmentEndpointInput;
      expect(assertApprovedDevelopmentEndpoints(widened)).toBe('compose');
      expect(() =>
        assertApprovedDevelopmentEndpoints(
          compose({ DATABASE_URL: 'postgresql://audit_app:p@evil.example.org:5432/audit_logs?schema=public' }),
        ),
      ).toThrow(DATABASE_ERROR);
    });
  });
});

describe('isExactInternalComposeJwksUri', () => {
  it('accepts only the exact canonical internal URI', () => {
    expect(isExactInternalComposeJwksUri(INTERNAL_COMPOSE_JWKS_URI)).toBe(true);
  });

  it.each([
    ['a host-profile URI', 'http://127.0.0.1:8180/jwks'],
    ['HTTPS', 'https://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs'],
    ['a query', `${INTERNAL_COMPOSE_JWKS_URI}?x=1`],
    ['a fragment', `${INTERNAL_COMPOSE_JWKS_URI}#frag`],
    ['an encoded path', 'http://keycloak:8080/realms/audit-dev/%2e%2e/protocol/openid-connect/certs'],
    ['an uppercase host', 'http://KEYCLOAK:8080/realms/audit-dev/protocol/openid-connect/certs'],
    ['an omitted port', 'http://keycloak/realms/audit-dev/protocol/openid-connect/certs'],
  ])('rejects %s', (_label, raw) => {
    expect(isExactInternalComposeJwksUri(raw)).toBe(false);
  });
});

describe('assertComposeJwksConfigured', () => {
  describe('non-Compose profiles (host development keeps discovery)', () => {
    it.each(['test', 'production', 'Development', ''])(
      'returns without a JWKS when NODE_ENV is %s',
      (nodeEnv) => {
        expect(() =>
          assertComposeJwksConfigured(
            composeAssertion({ NODE_ENV: nodeEnv, KEYCLOAK_JWKS_URI: undefined }),
          ),
        ).not.toThrow();
      },
    );

    it('returns for host development without an explicit JWKS', () => {
      expect(() =>
        assertComposeJwksConfigured(
          composeAssertion({
            DATABASE_URL: hostInput.DATABASE_URL,
            AMQP_CONSUMER_URL: hostInput.AMQP_CONSUMER_URL,
            KEYCLOAK_JWKS_URI: undefined,
          }),
        ),
      ).not.toThrow();
    });
  });

  describe('Compose endpoint detection', () => {
    it('accepts the exact internal JWKS with both Compose endpoints', () => {
      expect(() => assertComposeJwksConfigured(composeAssertion())).not.toThrow();
    });

    it('accepts the exact internal JWKS with only the Compose database endpoint', () => {
      expect(() =>
        assertComposeJwksConfigured(
          composeAssertion({ AMQP_CONSUMER_URL: hostInput.AMQP_CONSUMER_URL }),
        ),
      ).not.toThrow();
    });

    it('accepts the exact internal JWKS with only the Compose broker endpoint', () => {
      expect(() =>
        assertComposeJwksConfigured(composeAssertion({ DATABASE_URL: hostInput.DATABASE_URL })),
      ).not.toThrow();
    });

    it('rejects a missing JWKS with only the Compose database endpoint', () => {
      expect(() =>
        assertComposeJwksConfigured(
          composeAssertion({
            AMQP_CONSUMER_URL: hostInput.AMQP_CONSUMER_URL,
            KEYCLOAK_JWKS_URI: undefined,
          }),
        ),
      ).toThrow(COMPOSE_JWKS_MISSING_ERROR);
    });

    it('rejects a missing JWKS with only the Compose broker endpoint', () => {
      expect(() =>
        assertComposeJwksConfigured(
          composeAssertion({
            DATABASE_URL: hostInput.DATABASE_URL,
            KEYCLOAK_JWKS_URI: undefined,
          }),
        ),
      ).toThrow(COMPOSE_JWKS_MISSING_ERROR);
    });
  });

  describe('missing JWKS', () => {
    it.each([
      ['undefined', undefined],
      ['an empty string', ''],
    ])('rejects %s when both endpoints are Compose', (_label, jwksUri) => {
      expect(() =>
        assertComposeJwksConfigured(composeAssertion({ KEYCLOAK_JWKS_URI: jwksUri })),
      ).toThrow(COMPOSE_JWKS_MISSING_ERROR);
    });

    it('does not echo credentials or endpoints in the missing-JWKS error', () => {
      try {
        assertComposeJwksConfigured(composeAssertion({ KEYCLOAK_JWKS_URI: undefined }));
        throw new Error('expected rejection');
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toMatch(COMPOSE_JWKS_MISSING_ERROR);
        expect(message).not.toContain(COMPOSE_PASSWORD);
        expect(message).not.toContain('postgres:5432');
        expect(message).not.toContain('rabbitmq:5672');
      }
    });
  });

  describe('non-exact JWKS rejection matrix', () => {
    it.each([
      ['a host loopback URI', 'http://127.0.0.1:8180/jwks'],
      ['a localhost URI', 'http://localhost:8180/realms/audit-dev/protocol/openid-connect/certs'],
      ['a wrong path', 'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/other'],
      ['a trailing slash', `${INTERNAL_COMPOSE_JWKS_URI}/`],
      ['a query', `${INTERNAL_COMPOSE_JWKS_URI}?x=1`],
      ['an empty query delimiter', `${INTERNAL_COMPOSE_JWKS_URI}?`],
      ['a fragment', `${INTERNAL_COMPOSE_JWKS_URI}#frag`],
      ['HTTPS', 'https://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['a wrong port', 'http://keycloak:8081/realms/audit-dev/protocol/openid-connect/certs'],
      ['userinfo', 'http://user:secret@keycloak:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['an uppercase host', 'http://KEYCLOAK:8080/realms/audit-dev/protocol/openid-connect/certs'],
      ['an encoded path', 'http://keycloak:8080/realms/audit-dev/%2e%2e/protocol/openid-connect/certs'],
    ])('rejects %s', (_label, jwksUri) => {
      expect(() =>
        assertComposeJwksConfigured(composeAssertion({ KEYCLOAK_JWKS_URI: jwksUri })),
      ).toThrow(COMPOSE_JWKS_NOT_EXACT_ERROR);
    });

    it('does not echo the rejected JWKS value in the error', () => {
      const raw = 'http://user:secret@127.0.0.1:8180/jwks?token=secret';
      try {
        assertComposeJwksConfigured(composeAssertion({ KEYCLOAK_JWKS_URI: raw }));
        throw new Error('expected rejection');
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toMatch(COMPOSE_JWKS_NOT_EXACT_ERROR);
        expect(message).not.toContain('secret');
        expect(message).not.toContain('127.0.0.1');
        expect(message).not.toContain('http://');
      }
    });
  });
});
