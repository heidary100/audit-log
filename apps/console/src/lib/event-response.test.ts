import { describe, expect, it } from 'vitest';
import { isCanonicalUuid, isStoredEventResponse } from './event-response.js';

const valid = {
  receivedAt: '2026-12-05T09:50:00.311Z',
  producerId: 'admin-console',
  redactionApplied: false,
  redactedPaths: [],
  event: {
    eventId: '11111111-1111-4111-8111-111111111111',
    schemaVersion: '1.0',
  },
};

describe('isCanonicalUuid', () => {
  it('accepts lowercase canonical UUIDs only', () => {
    expect(isCanonicalUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isCanonicalUuid('11111111-1111-4111-8111-11111111111G')).toBe(false);
    expect(isCanonicalUuid('11111111-1111-4111-8111-111111111111 ')).toBe(false);
    expect(
      isCanonicalUuid('11111111-1111-4111-8111-11111111111A'),
    ).toBe(false);
  });
});

describe('isStoredEventResponse', () => {
  it('accepts a minimal stored-event envelope with an optional event payload', () => {
    expect(isStoredEventResponse(valid)).toBe(true);
    expect(
      isStoredEventResponse({
        ...valid,
        event: { eventId: 'legacy-id' },
      }),
    ).toBe(true);
  });

  it('rejects non-objects and missing or mistyped envelope fields', () => {
    for (const value of [null, undefined, 'event', 42, [], {}]) {
      expect(isStoredEventResponse(value)).toBe(false);
    }
    expect(isStoredEventResponse({ ...valid, receivedAt: 42 })).toBe(false);
    expect(isStoredEventResponse({ ...valid, producerId: null })).toBe(false);
    expect(isStoredEventResponse({ ...valid, redactionApplied: 'no' })).toBe(
      false,
    );
    expect(isStoredEventResponse({ ...valid, redactedPaths: 'none' })).toBe(
      false,
    );
    expect(isStoredEventResponse({ ...valid, redactedPaths: [42] })).toBe(false);
  });

  it('rejects an absent, array, or ID-less event object', () => {
    expect(isStoredEventResponse({ ...valid, event: null })).toBe(false);
    expect(isStoredEventResponse({ ...valid, event: [] })).toBe(false);
    expect(isStoredEventResponse({ ...valid, event: {} })).toBe(false);
    expect(
      isStoredEventResponse({ ...valid, event: { eventId: '' } }),
    ).toBe(false);
    expect(
      isStoredEventResponse({ ...valid, event: { eventId: 42 } }),
    ).toBe(false);
  });
});
