import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalizeJson, contentHashOf } from '../canonicalization/canonicalize.js';
import type { JsonObject, JsonValue } from '../validation/json.js';
import { LONG_DENY_TERMS, SHORT_DENY_TERMS } from './deny-list.js';
import { REDACTED_VALUE, redactAcceptedEvent, redactRejectionPayload } from './redact.js';

function resolvePointer(root: JsonValue, pointer: string): JsonValue | undefined {
  if (pointer === '') {
    return root;
  }
  return pointer
    .slice(1)
    .split('/')
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce<JsonValue | undefined>((value, segment) => {
      if (Array.isArray(value)) {
        return value[Number(segment)];
      }
      if (value !== null && typeof value === 'object') {
        return (value as JsonObject)[segment];
      }
      return undefined;
    }, root);
}

const metadataArbitrary = fc.dictionary(
  fc.string({ minLength: 1 }),
  fc.jsonValue({ depthSize: 'small' }),
  { maxKeys: 6 },
);

describe('redaction properties', () => {
  it('is idempotent for accepted events', () => {
    fc.assert(
      fc.property(metadataArbitrary, (metadata) => {
        const first = redactAcceptedEvent({ metadata } as unknown as JsonValue);
        const second = redactAcceptedEvent(first.event);
        expect(second.event).toEqual(first.event);
      }),
    );
  });

  it('records only valid pointers that resolve to the masked value', () => {
    fc.assert(
      fc.property(metadataArbitrary, (metadata) => {
        const result = redactAcceptedEvent({ metadata } as unknown as JsonValue);
        for (const pointer of result.redactedPaths) {
          expect(pointer.startsWith('/metadata')).toBe(true);
          expect(resolvePointer(result.event, pointer)).toBe(REDACTED_VALUE);
        }
      }),
    );
  });

  it('never retains a secret placed under a deny-list key', () => {
    const deniedKeys = [...LONG_DENY_TERMS, ...SHORT_DENY_TERMS];
    fc.assert(
      fc.property(
        fc.constantFrom(...deniedKeys),
        fc.string({ minLength: 1 }).filter((value) => value !== REDACTED_VALUE),
        (key, secret) => {
          const result = redactAcceptedEvent({
            metadata: { [key]: secret },
          } as unknown as JsonValue);
          expect((result.event['metadata'] as JsonObject)[key]).toBe(REDACTED_VALUE);
        },
      ),
    );
  });

  it('removes any unresolved actor identifier regardless of its value', () => {
    fc.assert(
      fc.property(fc.string(), (identifier) => {
        const result = redactAcceptedEvent({
          actor: { type: 'UNRESOLVED', identifier },
        } as unknown as JsonValue);
        expect(
          Object.prototype.hasOwnProperty.call(result.event['actor'], 'identifier'),
        ).toBe(false);
        expect(result.redactedPaths).toContain('/actor/identifier');
      }),
    );
  });

  it('masks rejected payload secrets across the whole structure', () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.constantFrom(...LONG_DENY_TERMS, ...SHORT_DENY_TERMS),
          fc.string({ minLength: 1 }).filter((value) => value !== REDACTED_VALUE),
          { maxKeys: 5 },
        ),
        (secrets) => {
          const result = redactRejectionPayload(secrets as JsonValue);
          for (const key of Object.keys(secrets)) {
            expect((result.redactedPayload as JsonObject)[key]).toBe(REDACTED_VALUE);
          }
        },
      ),
    );
  });

  it('canonicalizes deterministically and hashes independently of key order', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.string({ minLength: 1 }), fc.jsonValue({ depthSize: 'small' }), {
          maxKeys: 6,
        }),
        (value) => {
          expect(canonicalizeJson(value as unknown as JsonValue)).toBe(
            canonicalizeJson(value as unknown as JsonValue),
          );
          const reversed = Object.fromEntries(Object.entries(value).reverse()) as unknown as JsonValue;
          expect(contentHashOf(reversed)).toEqual(contentHashOf(value as unknown as JsonValue));
        },
      ),
    );
  });
});
