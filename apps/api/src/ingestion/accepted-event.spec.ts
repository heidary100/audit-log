import { describe, expect, it } from 'vitest';
import { contentHashOf } from '../canonicalization/canonicalize.js';
import type { JsonObject, JsonValue } from '../validation/json.js';
import { prepareAcceptedEvent } from './accepted-event.js';

function event(overrides: Record<string, unknown> = {}): JsonObject {
  return {
    schemaVersion: '1.0',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    occurredAt: '2026-12-05T09:41:00.000000Z',
    source: { product: 'admin-console', environment: 'development' },
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'SUCCESS',
    actor: { type: 'USER', id: 'user-1', identifier: 'j.doe' },
    entity: { type: 'user', id: 'entity-1' },
    change: { before: { password: 'old' }, after: { password: 'new' } },
    metadata: { token: 'x', safe: 'visible' },
    ...overrides,
  } as JsonObject;
}

describe('prepareAcceptedEvent', () => {
  it('redacts, records paths and hashes the canonical body only', () => {
    const prepared = prepareAcceptedEvent(event());

    expect(prepared.redactedPaths).toEqual([
      '/change/before/password',
      '/change/after/password',
      '/metadata/token',
    ]);
    expect(prepared.contentHash).toEqual(contentHashOf(prepared.event));
  });

  it('treats masked-only differences as equivalent (R-05)', () => {
    const first = prepareAcceptedEvent(event());
    const second = prepareAcceptedEvent(
      event({
        change: { before: { password: 'different' }, after: { password: 'also-different' } },
      }),
    );

    expect(second.contentHash).toEqual(first.contentHash);
  });

  it('treats removed unresolved-identifier differences as equivalent (R-05)', () => {
    const first = prepareAcceptedEvent(
      event({ actor: { type: 'UNRESOLVED', identifier: 'one' } }),
    );
    const second = prepareAcceptedEvent(
      event({ actor: { type: 'UNRESOLVED', identifier: 'two' } }),
    );

    expect(first.contentHash).toEqual(second.contentHash);
    expect(first.event).not.toHaveProperty('actorIdentifierHmac');
    expect(Object.prototype.hasOwnProperty.call(first.event['actor'], 'identifier')).toBe(false);
  });

  it('changes the hash for a non-redacted value change', () => {
    const first = prepareAcceptedEvent(event());
    const second = prepareAcceptedEvent(event({ metadata: { token: 'x', safe: 'changed' } }));
    expect(second.contentHash).not.toEqual(first.contentHash);
  });

  it('does not hash server-owned envelope fields', () => {
    const prepared = prepareAcceptedEvent(event());
    const withEnvelope = {
      ...prepared.event,
      receivedAt: '2026-12-07T00:00:00.000000Z',
      redactedPaths: prepared.redactedPaths,
    } as JsonObject;

    expect(prepared.contentHash).toEqual(contentHashOf(prepared.event));
    expect(contentHashOf(withEnvelope)).not.toEqual(prepared.contentHash);
  });

  it('rejects a non-object event', () => {
    expect(() => prepareAcceptedEvent([] as JsonValue)).toThrow(/must be a JSON object/);
  });
});
