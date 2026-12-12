import { describe, expect, it } from 'vitest';
import {
  FIXTURE_PATH,
  readFixtureClient,
  readFixtureRealm,
} from '../../test/keycloak-admin-helpers.js';
import { loadAuditConsoleClient, parseRealmFixture } from './fixture.js';

function fixtureText(mutate: (realm: Record<string, unknown>) => void = () => undefined): string {
  const realm = readFixtureRealm();
  mutate(realm);
  return JSON.stringify(realm);
}

describe('parseRealmFixture', () => {
  it('returns the checked-in audit-console client without duplicating it', () => {
    const client = parseRealmFixture(fixtureText(), 'audit-dev-realm.json');
    expect(client['clientId']).toBe('audit-console');
    expect(client['name']).toBe('Audit Console (development only)');
    expect(client).toEqual(readFixtureClient());
  });

  it('rejects invalid JSON and non-object documents', () => {
    expect(() => parseRealmFixture('{', 'fixture.json')).toThrow(/not valid JSON/);
    expect(() => parseRealmFixture('[]', 'fixture.json')).toThrow(/JSON object/);
  });

  it('requires the audit-dev realm and a clients array', () => {
    expect(() =>
      parseRealmFixture(
        fixtureText((realm) => {
          realm['realm'] = 'another-realm';
        }),
        'fixture.json',
      ),
    ).toThrow(/must define the audit-dev realm/);

    expect(() =>
      parseRealmFixture(
        fixtureText((realm) => {
          delete realm['clients'];
        }),
        'fixture.json',
      ),
    ).toThrow(/clients array/);

    expect(() =>
      parseRealmFixture(
        fixtureText((realm) => {
          realm['clients'] = 'nope';
        }),
        'fixture.json',
      ),
    ).toThrow(/clients array/);
  });

  it('requires exactly one audit-console client', () => {
    expect(() =>
      parseRealmFixture(
        fixtureText((realm) => {
          realm['clients'] = [];
        }),
        'fixture.json',
      ),
    ).toThrow(/exactly one audit-console client; found 0/);

    expect(() =>
      parseRealmFixture(
        fixtureText((realm) => {
          const clients = realm['clients'] as unknown[];
          realm['clients'] = [...clients, readFixtureClient()];
        }),
        'fixture.json',
      ),
    ).toThrow(/exactly one audit-console client; found 2/);
  });

  it('rejects a fixture that drifts from the D2 requirements', () => {
    expect(() =>
      parseRealmFixture(
        fixtureText((realm) => {
          const clients = realm['clients'] as Record<string, unknown>[];
          const client = clients.find((entry) => entry['clientId'] === 'audit-console');
          if (client === undefined) {
            throw new Error('test fixture missing client');
          }
          client['enabled'] = false;
        }),
        'fixture.json',
      ),
    ).toThrow(/verification failed/);
  });

  it('rejects an incomplete full fixture shape', () => {
    expect(() =>
      parseRealmFixture(
        fixtureText((realm) => {
          const clients = realm['clients'] as Record<string, unknown>[];
          const client = clients.find((entry) => entry['clientId'] === 'audit-console');
          if (client === undefined) {
            throw new Error('test fixture missing client');
          }
          delete client['name'];
        }),
        'fixture.json',
      ),
    ).toThrow(/name must be a non-empty string/);
  });
});

describe('loadAuditConsoleClient', () => {
  it('loads the single fixture from disk', () => {
    const client = loadAuditConsoleClient(FIXTURE_PATH);
    expect(client['clientId']).toBe('audit-console');
  });

  it('reports an unreadable fixture without leaking its contents', () => {
    expect(() => loadAuditConsoleClient('/nonexistent/audit-dev-realm.json')).toThrow(
      /Unable to read the Keycloak realm fixture at \/nonexistent\/audit-dev-realm\.json/,
    );
  });
});
