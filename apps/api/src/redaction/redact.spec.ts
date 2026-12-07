import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../validation/json.js';
import {
  REDACTED_VALUE,
  escapePointerSegment,
  redactAcceptedEvent,
  redactRejectionPayload,
} from './redact.js';

function event(overrides: Record<string, unknown> = {}): JsonObject {
  return {
    schemaVersion: '1.0',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    occurredAt: '2026-12-05T09:41:00.000Z',
    source: { product: 'admin-console', environment: 'development' },
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'SUCCESS',
    actor: { type: 'USER', id: 'user-1', identifier: 'j.doe' },
    entity: { type: 'user', id: 'entity-1' },
    change: {
      before: { password: 'old-secret', username: 'j.doe' },
      after: { user: { PassWord: 'new-secret' }, roles: ['operator'] },
      attempted: { pass_word: 'attempted' },
    },
    metadata: { token: 'abc', list: [{ secret: 's' }], safe: 'visible' },
    ...overrides,
  } as JsonObject;
}

describe('redactAcceptedEvent', () => {
  it('masks free-form scopes, records pointers and never mutates the input', () => {
    const original = event();
    const result = redactAcceptedEvent(original);

    expect((result.event['change'] as JsonObject)['before']).toEqual({
      password: REDACTED_VALUE,
      username: 'j.doe',
    });
    expect((result.event['change'] as JsonObject)['after']).toEqual({
      user: { PassWord: REDACTED_VALUE },
      roles: ['operator'],
    });
    expect((result.event['change'] as JsonObject)['attempted']).toEqual({
      pass_word: REDACTED_VALUE,
    });
    expect(result.event['metadata']).toEqual({
      token: REDACTED_VALUE,
      list: [{ secret: REDACTED_VALUE }],
      safe: 'visible',
    });
    expect(result.redactedPaths).toEqual([
      '/change/before/password',
      '/change/after/user/PassWord',
      '/change/attempted/pass_word',
      '/metadata/token',
      '/metadata/list/0/secret',
    ]);

    expect((original['change'] as JsonObject)['before']).toEqual({
      password: 'old-secret',
      username: 'j.doe',
    });
  });

  it('masks a whole object value when the key matches instead of recursing', () => {
    const result = redactAcceptedEvent(
      event({
        change: null,
        metadata: { credentials: { password: 'nested' }, safe: true },
      }),
    );
    expect(result.event['metadata']).toEqual({
      credentials: REDACTED_VALUE,
      safe: true,
    });
    expect(result.redactedPaths).toEqual(['/metadata/credentials']);
  });

  it('escapes RFC 6901 pointer segments', () => {
    const result = redactAcceptedEvent(
      event({ change: null, metadata: { 'token/a~b': 'x', '~secret': 'y' } }),
    );
    expect(result.redactedPaths).toEqual(['/metadata/token~1a~0b', '/metadata/~0secret']);
    expect(escapePointerSegment('a/b~c')).toBe('a~1b~0c');
  });

  it('removes an UNRESOLVED actor identifier and records the pointer', () => {
    const result = redactAcceptedEvent(
      event({ actor: { type: 'UNRESOLVED', identifier: 'typed-password' } }),
    );
    expect(result.event['actor']).toEqual({ type: 'UNRESOLVED' });
    expect(result.redactedPaths).toContain('/actor/identifier');
  });

  it('keeps USER and SERVICE identifiers', () => {
    for (const type of ['USER', 'SERVICE']) {
      const result = redactAcceptedEvent(
        event({ actor: { type, id: `${type.toLowerCase()}-1`, identifier: 'j.doe' } }),
      );
      expect((result.event['actor'] as JsonObject)['identifier']).toBe('j.doe');
      expect(result.redactedPaths).not.toContain('/actor/identifier');
    }
  });

  it('does not record a path when an unresolved actor has no identifier', () => {
    const result = redactAcceptedEvent(event({ actor: { type: 'UNRESOLVED' } }));
    expect(result.redactedPaths).not.toContain('/actor/identifier');
  });

  it.each([
    ['a null change', { change: null, metadata: {} }],
    ['a non-object change', { change: 'no', metadata: {} }],
    ['missing metadata', { change: null, metadata: undefined }],
  ])('skips non-applicable scopes: %s', (_label, overrides) => {
    const result = redactAcceptedEvent(event(overrides as Record<string, unknown>));
    expect(result.redactedPaths).toEqual([]);
  });

  it('handles a non-object actor without failing', () => {
    const result = redactAcceptedEvent(
      event({ actor: 'not-an-object', change: null, metadata: {} }),
    );
    expect(result.redactedPaths).toEqual([]);
  });

  it('keeps prototypes safe', () => {
    const metadata = JSON.parse(
      '{"__proto__":{"polluted":true},"token":"x"}',
    ) as JsonObject;
    const result = redactAcceptedEvent(event({ metadata }));
    expect(Object.getPrototypeOf(result.event)).toBeNull();
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect((result.event['metadata'] as JsonObject)['__proto__']).toEqual({
      polluted: true,
    });
  });

  it('rejects a non-object accepted event', () => {
    expect(() => redactAcceptedEvent([])).toThrow(/must be a JSON object/);
  });
});

describe('redactRejectionPayload', () => {
  it('masks the entire parsed object recursively and applies R-01', () => {
    const result = redactRejectionPayload({
      actor: { type: 'UNRESOLVED', identifier: 'typed-password' },
      password: 'one',
      nested: [{ token: 'two' }, { safe: true }],
    } as never);

    expect(result.redactedPayload).toEqual({
      actor: { type: 'UNRESOLVED', identifier: REDACTED_VALUE },
      password: REDACTED_VALUE,
      nested: [{ token: REDACTED_VALUE }, { safe: true }],
    });
    expect(result.paths).toEqual([
      '/password',
      '/nested/0/token',
      '/actor/identifier',
    ]);
  });

  it.each([
    ['missing type', { identifier: 'typed' }],
    ['invalid type', { type: 'UNKNOWN', identifier: 'typed' }],
  ])('masks an indeterminate actor identifier (%s)', (_label, actor) => {
    const result = redactRejectionPayload({ actor } as never);
    expect((result.redactedPayload as JsonObject)['actor']).toEqual({
      ...actor,
      identifier: REDACTED_VALUE,
    } as never);
  });

  it('leaves a USER/SERVICE identifier as the documented R-01 residual', () => {
    for (const type of ['USER', 'SERVICE']) {
      const result = redactRejectionPayload({
        actor: { type, identifier: 'typed' },
      } as never);
      expect((result.redactedPayload as JsonObject)['actor']).toEqual({
        type,
        identifier: 'typed',
      });
    }
  });

  it('does not mask an actor without an identifier or a non-object actor', () => {
    expect(
      (redactRejectionPayload({ actor: { type: 'UNRESOLVED' } } as never).redactedPayload as JsonObject)[
        'actor'
      ],
    ).toEqual({ type: 'UNRESOLVED' });
    expect(
      (redactRejectionPayload({ actor: 'x' } as never).redactedPayload as JsonObject)['actor'],
    ).toBe('x');
  });

  it.each([
    ['undefined', undefined],
    ['a string', 'secret'],
    ['a number', 1],
    ['a boolean', true],
    ['null', null],
  ])('returns hash-only for %s', (_label, payload) => {
    expect(redactRejectionPayload(payload as never)).toEqual({
      redactedPayload: null,
      paths: [],
    });
  });

  it('masks an array payload', () => {
    const result = redactRejectionPayload([{ password: 'x' }, 'safe'] as never);
    expect(result.redactedPayload).toEqual([{ password: REDACTED_VALUE }, 'safe']);
    expect(result.paths).toEqual(['/0/password']);
  });

  it('masks nested and array actor identifiers recursively', () => {
    const result = redactRejectionPayload({
      wrapper: {
        actor: { type: 'UNRESOLVED', identifier: 'nested-secret' },
      },
      entries: [
        { actor: { type: 'INVALID', identifier: 'array-secret' } },
        { actor: { type: 'USER', identifier: 'kept-user' } },
      ],
    } as never);

    expect(result.redactedPayload).toEqual({
      wrapper: {
        actor: { type: 'UNRESOLVED', identifier: REDACTED_VALUE },
      },
      entries: [
        { actor: { type: 'INVALID', identifier: REDACTED_VALUE } },
        { actor: { type: 'USER', identifier: 'kept-user' } },
      ],
    });
    expect(result.paths).toEqual([
      '/wrapper/actor/identifier',
      '/entries/0/actor/identifier',
    ]);
  });

  it('handles nested actors inside arrays of objects at multiple depths', () => {
    const result = redactRejectionPayload([
      { level: { actor: { identifier: 'one' } } },
      [[{ actor: { type: 'SERVICE', identifier: 'service' } }]],
    ] as never);
    expect(result.paths).toEqual(['/0/level/actor/identifier']);
    expect(JSON.stringify(result.redactedPayload)).not.toContain('"one"');
    expect(JSON.stringify(result.redactedPayload)).toContain('"service"');
  });
});
