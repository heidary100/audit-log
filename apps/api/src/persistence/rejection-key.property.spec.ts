import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { prepareAcceptedEvent } from '../ingestion/accepted-event.js';
import type { JsonValue } from '../validation/json.js';
import {
  MISSING_COMPONENT_TAG,
  PRESENT_COMPONENT_TAG,
  REJECTION_KEY_DOMAIN,
  buildRejectionKeyInput,
  computeRejectionKey,
} from './rejection-repository.js';

const digest = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((bytes) => Buffer.from(bytes));

describe('rejection key properties', () => {
  it('is stable for identical principal, message ID and body digest', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), digest, (principal, messageId, rawBodySha256) => {
        const input = { principal, messageId, rawBodySha256 };
        expect(computeRejectionKey(input)).toEqual(computeRejectionKey(input));
      }),
    );
  });

  it('changes when the message ID or raw body digest changes', () => {
    fc.assert(
      fc.property(
        fc.string(),
        fc.string(),
        fc.string().filter((other) => other.length > 0),
        digest,
        (principal, messageId, suffix, rawBodySha256) => {
          const first = buildRejectionKeyInput({ principal, messageId, rawBodySha256 });
          const differentMessage = buildRejectionKeyInput({
            principal,
            messageId: `${messageId}${suffix}`,
            rawBodySha256,
          });
          const flipped = Buffer.from(rawBodySha256);
          flipped[31] = (flipped[31] ?? 0) ^ 0xff;
          const differentBody = buildRejectionKeyInput({
            principal,
            messageId,
            rawBodySha256: flipped,
          });
          expect(first.equals(differentMessage)).toBe(false);
          expect(first.equals(differentBody)).toBe(false);
        },
      ),
    );
  });

  it('length-prefixes the UTF-8 bytes for any generated string', () => {
    fc.assert(
      fc.property(fc.string(), digest, (principal, rawBodySha256) => {
        const input = buildRejectionKeyInput({
          principal,
          rawBodySha256,
          messageId: null,
        });
        let offset = REJECTION_KEY_DOMAIN.length;
        expect(input[offset]).toBe(PRESENT_COMPONENT_TAG);
        expect(input.readUInt32BE(offset + 1)).toBe(Buffer.byteLength(principal, 'utf8'));
        offset += 5 + Buffer.byteLength(principal, 'utf8');
        expect(input[offset]).toBe(MISSING_COMPONENT_TAG);
      }),
    );
  });

  it('keeps ambiguous-looking boundaries distinct', () => {
    fc.assert(
      fc.property(fc.string(), fc.string({ minLength: 1 }), digest, (left, right, rawBodySha256) => {
        const first = buildRejectionKeyInput({
          principal: `${left}${right}`,
          messageId: '',
          rawBodySha256,
        });
        const second = buildRejectionKeyInput({
          principal: left,
          messageId: right,
          rawBodySha256,
        });
        expect(first.equals(second)).toBe(false);
      }),
    );
  });

  it('treats masked-only content differences as the same R-05 hash', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (first, second) => {
        const base = {
          metadata: { password: first },
          actor: { type: 'USER', id: 'user-1' },
        } as unknown as JsonValue;
        const other = {
          metadata: { password: second },
          actor: { type: 'USER', id: 'user-1' },
        } as unknown as JsonValue;
        expect(prepareAcceptedEvent(base).contentHash).toEqual(
          prepareAcceptedEvent(other).contentHash,
        );
      }),
    );
  });
});
