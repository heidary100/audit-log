import { describe, expect, it } from 'vitest';
import {
  currentClient,
  currentMapper,
  readFixtureClient,
} from '../../test/keycloak-admin-helpers.js';
import {
  assertAppliedClient,
  assertD2Fields,
  assertFixtureShape,
  assertRollbackRestored,
  buildDesiredClient,
  clientMatchesDesired,
  isJsonObject,
  isStringArray,
  readExistingMapperIds,
  readProtocolMappers,
  type JsonObject,
} from './representation.js';

const MAPPER_IDS = new Map([['audit-service-audience', 'mapper-id']]);

function withMapper(client: JsonObject): JsonObject {
  return readProtocolMappers(client)[0]!;
}

function configOf(client: JsonObject): JsonObject {
  return withMapper(client)['config'] as JsonObject;
}

function attributesOf(client: JsonObject): JsonObject {
  return client['attributes'] as JsonObject;
}

describe('representation helpers', () => {
  it('recognizes only non-array objects', () => {
    expect(isJsonObject({})).toBe(true);
    expect(isJsonObject([])).toBe(false);
    expect(isJsonObject(null)).toBe(false);
    expect(isJsonObject('value')).toBe(false);
  });

  it('recognizes arrays of strings only', () => {
    expect(isStringArray(['a', 'b'])).toBe(true);
    expect(isStringArray('a')).toBe(false);
    expect(isStringArray(['a', 1])).toBe(false);
  });

  it('reads protocol mappers and rejects malformed mapper containers', () => {
    const client = readFixtureClient();
    expect(readProtocolMappers(client)).toHaveLength(1);

    const withoutMappers = { ...client };
    delete withoutMappers['protocolMappers'];
    expect(readProtocolMappers(withoutMappers)).toEqual([]);

    expect(() => readProtocolMappers({ protocolMappers: 'nope' })).toThrow(
      /must be an array/,
    );
    expect(() => readProtocolMappers({ protocolMappers: [1] })).toThrow(
      /must contain objects/,
    );
  });

  it('collects existing mapper ids by name and fails closed on ambiguity', () => {
    expect(readExistingMapperIds(currentClient())).toEqual(MAPPER_IDS);
    expect(readExistingMapperIds(readFixtureClient()).size).toBe(0);

    const emptyId = currentClient();
    withMapper(emptyId)['id'] = '';
    expect(readExistingMapperIds(emptyId).size).toBe(0);

    const missingName = currentClient();
    delete withMapper(missingName)['name'];
    expect(() => readExistingMapperIds(missingName)).toThrow(/missing a name/);

    const emptyName = currentClient();
    withMapper(emptyName)['name'] = '';
    expect(() => readExistingMapperIds(emptyName)).toThrow(/missing a name/);

    const duplicate = currentClient();
    const mapper = withMapper(duplicate);
    duplicate['protocolMappers'] = [mapper, mapper];
    expect(() => readExistingMapperIds(duplicate)).toThrow(/ambiguous protocol mapper/);
  });

  it('merges preserved mapper ids into the full fixture target', () => {
    const desired = readFixtureClient();
    const merged = buildDesiredClient(desired, MAPPER_IDS);
    expect(merged['redirectUris']).toEqual(desired['redirectUris']);
    expect(withMapper(merged)['id']).toBe('mapper-id');

    const withoutExistingId = buildDesiredClient(desired, new Map());
    expect('id' in withMapper(withoutExistingId)).toBe(false);
  });
});

describe('clientMatchesDesired', () => {
  it('matches the full target while ignoring server fields and mapper ids', () => {
    const desired = buildDesiredClient(readFixtureClient(), MAPPER_IDS);
    const current = currentClient();

    expect(clientMatchesDesired(desired, current)).toBe(true);

    const reordered = currentClient();
    reordered['redirectUris'] = [...(reordered['redirectUris'] as string[])].reverse();
    reordered['defaultClientScopes'] = [
      ...(reordered['defaultClientScopes'] as string[]),
    ].reverse();
    expect(clientMatchesDesired(desired, reordered)).toBe(true);

    const extraAttributes = currentClient();
    attributesOf(extraAttributes)['extra.attribute'] = 'ignored';
    expect(clientMatchesDesired(desired, extraAttributes)).toBe(true);

    const differentMapperId = currentClient();
    withMapper(differentMapperId)['id'] = 'different-id';
    expect(clientMatchesDesired(desired, differentMapperId)).toBe(true);
  });

  it('ignores a top-level id on the desired representation', () => {
    const desired = { ...readFixtureClient(), id: 'desired-id' };
    expect(clientMatchesDesired(desired, currentClient())).toBe(true);
  });

  it('detects missing fields and scalar drift', () => {
    const desired = readFixtureClient();

    const missing = currentClient();
    delete missing['name'];
    expect(clientMatchesDesired(desired, missing)).toBe(false);

    expect(clientMatchesDesired(desired, currentClient({ enabled: false }))).toBe(false);
  });

  it('compares attributes as a subset and rejects wrong shapes or values', () => {
    const desired = readFixtureClient();

    const wrongValue = currentClient();
    attributesOf(wrongValue)['pkce.code.challenge.method'] = 'plain';
    expect(clientMatchesDesired(desired, wrongValue)).toBe(false);

    expect(clientMatchesDesired({ attributes: 'nope' }, currentClient())).toBe(false);
    expect(
      clientMatchesDesired({ attributes: {} }, currentClient({ attributes: 'nope' })),
    ).toBe(false);
  });

  it('deep-compares nested values for snapshot rollback verification', () => {
    expect(clientMatchesDesired({ custom: [1, 2] }, { custom: [1, 2] })).toBe(true);
    expect(clientMatchesDesired({ custom: [1, 2] }, { custom: [1, 3] })).toBe(false);
    expect(clientMatchesDesired({ custom: [1] }, { custom: [1, 2] })).toBe(false);
    expect(clientMatchesDesired({ custom: [1] }, { custom: {} })).toBe(false);
    expect(clientMatchesDesired({ custom: {} }, { custom: [] })).toBe(false);
    expect(clientMatchesDesired({ custom: { a: 1 } }, { custom: { a: 1 } })).toBe(true);
    expect(clientMatchesDesired({ custom: { a: 1 } }, { custom: { a: 1, b: 2 } })).toBe(false);
    expect(clientMatchesDesired({ custom: { a: 1 } }, { custom: { b: 1 } })).toBe(false);
    expect(clientMatchesDesired({ custom: { a: 1 } }, { custom: { a: 2 } })).toBe(false);
    expect(clientMatchesDesired({ custom: { a: 1 } }, { custom: 'x' })).toBe(false);
    expect(clientMatchesDesired({ custom: 'x' }, { custom: { a: 1 } })).toBe(false);
    expect(clientMatchesDesired({ custom: 1 }, { custom: 2 })).toBe(false);
    expect(clientMatchesDesired({ custom: null }, { custom: null })).toBe(true);
    expect(clientMatchesDesired({ custom: null }, { custom: {} })).toBe(false);
  });

  it('compares set-like arrays as sets and rejects wrong shapes or values', () => {
    const desired = readFixtureClient();
    const current = currentClient();

    expect(clientMatchesDesired({ redirectUris: 'nope' }, current)).toBe(false);
    expect(
      clientMatchesDesired({ redirectUris: ['http://a'] }, { redirectUris: 'nope' }),
    ).toBe(false);
    expect(
      clientMatchesDesired(
        { redirectUris: ['http://a', 'http://b'] },
        { redirectUris: ['http://a', 'http://c'] },
      ),
    ).toBe(false);
    expect(
      clientMatchesDesired(
        { redirectUris: ['http://a'] },
        { redirectUris: ['http://a', 'http://b'] },
      ),
    ).toBe(false);

    const wrongOrigins = currentClient();
    wrongOrigins['webOrigins'] = ['http://127.0.0.1:9999'];
    expect(clientMatchesDesired(desired, wrongOrigins)).toBe(false);

    const wrongDefaultScopes = currentClient();
    wrongDefaultScopes['defaultClientScopes'] = ['profile'];
    expect(clientMatchesDesired(desired, wrongDefaultScopes)).toBe(false);

    const wrongOptionalScopes = currentClient();
    wrongOptionalScopes['optionalClientScopes'] = ['address', 'phone', 'offline_access'];
    expect(clientMatchesDesired(desired, wrongOptionalScopes)).toBe(false);
  });

  it('compares protocol mappers by name and content, ignoring ids', () => {
    const desired = readFixtureClient();
    const current = currentClient();

    expect(clientMatchesDesired({ protocolMappers: 'nope' }, current)).toBe(false);
    expect(
      clientMatchesDesired({ protocolMappers: [] }, currentClient({ protocolMappers: 'nope' })),
    ).toBe(false);
    expect(clientMatchesDesired({ protocolMappers: [1] }, current)).toBe(false);
    expect(
      clientMatchesDesired({ protocolMappers: [] }, currentClient({ protocolMappers: [1] })),
    ).toBe(false);
    expect(clientMatchesDesired({ protocolMappers: [] }, current)).toBe(false);

    const mapper = withMapper(current);
    expect(
      clientMatchesDesired({ protocolMappers: [mapper, mapper] }, { protocolMappers: [mapper, mapper] }),
    ).toBe(false);

    const extraConfig = currentClient();
    configOf(extraConfig)['extra.config'] = 'ignored';
    expect(clientMatchesDesired(desired, extraConfig)).toBe(true);

    const wrongConfig = currentClient();
    configOf(wrongConfig)['access.token.claim'] = 'false';
    expect(clientMatchesDesired(desired, wrongConfig)).toBe(false);

    const nonObjectConfig = currentClient();
    withMapper(nonObjectConfig)['config'] = 'nope';
    expect(clientMatchesDesired(desired, nonObjectConfig)).toBe(false);

    const wrongProtocol = currentClient();
    withMapper(wrongProtocol)['protocol'] = 'saml';
    expect(clientMatchesDesired(desired, wrongProtocol)).toBe(false);
  });
});

describe('assertD2Fields', () => {
  it('accepts the fixture and a live representation with preserved mapper ids', () => {
    expect(() => assertD2Fields(readFixtureClient())).not.toThrow();
    expect(() => assertD2Fields(currentClient(), MAPPER_IDS)).not.toThrow();
    expect(() => assertD2Fields(currentClient(), new Map())).not.toThrow();
  });

  it.each([
    ['clientId', 'other-client'],
    ['enabled', false],
    ['publicClient', false],
    ['bearerOnly', true],
    ['standardFlowEnabled', false],
    ['implicitFlowEnabled', true],
    ['directAccessGrantsEnabled', true],
    ['serviceAccountsEnabled', true],
    ['protocol', 'saml'],
  ])('rejects %s drift', (field, value) => {
    expect(() => assertD2Fields(currentClient({ [field]: value }))).toThrow(
      /verification failed/,
    );
  });

  it('rejects redirect, origin and scope drift', () => {
    expect(() =>
      assertD2Fields(currentClient({ redirectUris: 'nope' })),
    ).toThrow(/redirectUris/);
    expect(() =>
      assertD2Fields(currentClient({ redirectUris: ['http://127.0.0.1:5174/'] })),
    ).toThrow(/redirectUris/);
    expect(() => assertD2Fields(currentClient({ webOrigins: [] }))).toThrow(
      /webOrigins/,
    );
    expect(() =>
      assertD2Fields(currentClient({ defaultClientScopes: ['profile'] })),
    ).toThrow(/defaultClientScopes/);
    expect(() =>
      assertD2Fields(currentClient({ optionalClientScopes: ['address', 'phone', 'offline_access'] })),
    ).toThrow(/optionalClientScopes/);
  });

  it('rejects malformed or drifted client attributes', () => {
    expect(() => assertD2Fields(currentClient({ attributes: 'nope' }))).toThrow(
      /attributes/,
    );

    const wrongPkce = currentClient();
    attributesOf(wrongPkce)['pkce.code.challenge.method'] = 'plain';
    expect(() => assertD2Fields(wrongPkce)).toThrow(/pkce\.code\.challenge\.method/);

    const wrongLogout = currentClient();
    attributesOf(wrongLogout)['post.logout.redirect.uris'] = 'http://127.0.0.1:5174/wrong';
    expect(() => assertD2Fields(wrongLogout)).toThrow(
      /post\.logout\.redirect\.uris/,
    );
  });

  it('requires exactly one audience mapper with the exact configuration', () => {
    const missing = currentClient();
    missing['protocolMappers'] = [];
    expect(() => assertD2Fields(missing)).toThrow(/exactly one audit-service-audience/);

    const duplicate = currentClient();
    const mapper = withMapper(duplicate);
    duplicate['protocolMappers'] = [mapper, mapper];
    expect(() => assertD2Fields(duplicate)).toThrow(/exactly one audit-service-audience/);

    expect(() =>
      assertD2Fields(currentClient(), MAPPER_IDS),
    ).not.toThrow();
  });

  it('rejects mapper metadata drift', () => {
    expect(() =>
      assertD2Fields(currentClient({ protocolMappers: [{ ...currentMapper(currentClient()), protocol: 'saml' }] })),
    ).toThrow(/protocol/);
    expect(() =>
      assertD2Fields(
        currentClient({
          protocolMappers: [
            { ...currentMapper(currentClient()), protocolMapper: 'oidc-usermodel-attribute-mapper' },
          ],
        }),
      ),
    ).toThrow(/protocolMapper/);
    expect(() =>
      assertD2Fields(
        currentClient({
          protocolMappers: [{ ...currentMapper(currentClient()), consentRequired: true }],
        }),
      ),
    ).toThrow(/consentRequired/);
    expect(() =>
      assertD2Fields(
        currentClient({
          protocolMappers: [{ ...currentMapper(currentClient()), config: 'nope' }],
        }),
      ),
    ).toThrow(/config/);
  });

  it.each([
    'access.token.claim',
    'id.token.claim',
    'userinfo.token.claim',
    'included.custom.audience',
  ])('rejects %s drift in the audience mapper', (field) => {
    const client = currentClient();
    configOf(client)[field] = 'wrong';
    expect(() => assertD2Fields(client)).toThrow(/verification failed/);
  });

  it('rejects a changed or missing preserved mapper id', () => {
    const client = currentClient();
    withMapper(client)['id'] = 'different-id';
    expect(() => assertD2Fields(client, MAPPER_IDS)).toThrow(/id was not preserved/);
  });
});

describe('assertAppliedClient', () => {
  it('accepts a full match and rejects fixture drift', () => {
    const desired = buildDesiredClient(readFixtureClient(), MAPPER_IDS);
    expect(() =>
      assertAppliedClient(desired, currentClient(), MAPPER_IDS),
    ).not.toThrow();
    expect(() =>
      assertAppliedClient(desired, currentClient({ enabled: false }), MAPPER_IDS),
    ).toThrow(/does not match the realm fixture/);
  });

  it('checks preserved mapper ids after a full match', () => {
    const desired = buildDesiredClient(readFixtureClient(), MAPPER_IDS);
    const applied = currentClient();
    withMapper(applied)['id'] = 'different-id';
    expect(() => assertAppliedClient(desired, applied, MAPPER_IDS)).toThrow(
      /id was not preserved/,
    );
  });
});

describe('assertRollbackRestored', () => {
  it('accepts the exact recorded snapshot, including every mapper id', () => {
    const snapshot = currentClient();
    expect(() => assertRollbackRestored(snapshot, currentClient())).not.toThrow();
  });

  it('accepts a snapshot without a top-level id or mapper id', () => {
    const snapshot = currentClient();
    delete snapshot['id'];
    delete withMapper(snapshot)['id'];
    expect(() => assertRollbackRestored(snapshot, structuredClone(snapshot))).not.toThrow();
  });

  it('rejects a changed top-level client id', () => {
    expect(() =>
      assertRollbackRestored(currentClient(), currentClient({ id: 'other-id' })),
    ).toThrow(/client id was not restored/);
  });

  it('rejects changed, missing, extra or ambiguous mapper identities', () => {
    const snapshot = currentClient();

    const changedId = currentClient();
    withMapper(changedId)['id'] = 'different-id';
    expect(() => assertRollbackRestored(snapshot, changedId)).toThrow(
      /protocol mapper audit-service-audience was not restored/,
    );

    const missing = currentClient();
    missing['protocolMappers'] = [];
    expect(() => assertRollbackRestored(snapshot, missing)).toThrow(
      /protocol-mapper set was not restored/,
    );

    const renamed = currentClient();
    withMapper(renamed)['name'] = 'different-mapper';
    expect(() => assertRollbackRestored(snapshot, renamed)).toThrow(
      /protocol mapper audit-service-audience was not restored/,
    );

    const ambiguousSnapshot = currentClient();
    const snapshotMapper = withMapper(ambiguousSnapshot);
    ambiguousSnapshot['protocolMappers'] = [snapshotMapper, snapshotMapper];
    expect(() => assertRollbackRestored(ambiguousSnapshot, currentClient())).toThrow(
      /recorded snapshot has ambiguous mapper/,
    );

    const ambiguousRestored = currentClient();
    const restoredMapper = withMapper(ambiguousRestored);
    ambiguousRestored['protocolMappers'] = [restoredMapper, restoredMapper];
    expect(() => assertRollbackRestored(snapshot, ambiguousRestored)).toThrow(
      /restored client has ambiguous mapper/,
    );
  });

  it('rejects any other snapshot field that was not restored', () => {
    expect(() =>
      assertRollbackRestored(currentClient(), currentClient({ enabled: false })),
    ).toThrow(/recorded client state was not restored/);
  });
});

describe('assertFixtureShape', () => {
  it('accepts the full fixture shape', () => {
    expect(() => assertFixtureShape(readFixtureClient())).not.toThrow();
  });

  it('requires non-empty name and description strings', () => {
    const missingName = readFixtureClient();
    delete missingName['name'];
    expect(() => assertFixtureShape(missingName)).toThrow(/name/);

    expect(() => assertFixtureShape({ ...readFixtureClient(), name: '' })).toThrow(/name/);
    expect(() => assertFixtureShape({ ...readFixtureClient(), description: 1 })).toThrow(
      /description/,
    );
  });

  it('requires boolean consent and frontchannel logout flags', () => {
    expect(() =>
      assertFixtureShape({ ...readFixtureClient(), consentRequired: 'no' }),
    ).toThrow(/consentRequired/);
    expect(() =>
      assertFixtureShape({ ...readFixtureClient(), frontchannelLogout: 'no' }),
    ).toThrow(/frontchannelLogout/);
  });
});
