import { describe, expect, it } from 'vitest';
import { EventValidationError } from './errors.js';
import {
  MAX_EVENT_JSON_DEPTH,
  MAX_EVENT_PAYLOAD_BYTES,
  RABBITMQ_MAX_MESSAGE_SIZE,
  assertJsonDepth,
  assertPayloadSize,
  decodeUtf8Strict,
  inspectEventPayload,
  measureJsonDepth,
} from './limits.js';

const encoder = new TextEncoder();

function expectReason(action: () => unknown, reason: string): void {
  try {
    action();
    expect.unreachable('expected a validation error');
  } catch (error) {
    expect(error).toBeInstanceOf(EventValidationError);
    expect((error as EventValidationError).reason).toBe(reason);
  }
}

describe('limits', () => {
  it('exposes the owner-approved constants', () => {
    expect(MAX_EVENT_PAYLOAD_BYTES).toBe(65536);
    expect(MAX_EVENT_JSON_DEPTH).toBe(32);
    expect(RABBITMQ_MAX_MESSAGE_SIZE).toBe(1048576);
  });

  describe('assertPayloadSize', () => {
    it('accepts a body exactly at the limit', () => {
      expect(() => assertPayloadSize(new Uint8Array(10), 10)).not.toThrow();
    });

    it('rejects one byte above the limit as PAYLOAD_TOO_LARGE', () => {
      expectReason(() => assertPayloadSize(new Uint8Array(11), 10), 'PAYLOAD_TOO_LARGE');
    });

    it('accepts exactly 65,536 bytes and rejects 65,537 bytes', () => {
      expect(() =>
        assertPayloadSize(new Uint8Array(MAX_EVENT_PAYLOAD_BYTES), MAX_EVENT_PAYLOAD_BYTES),
      ).not.toThrow();
      expectReason(
        () =>
          assertPayloadSize(
            new Uint8Array(MAX_EVENT_PAYLOAD_BYTES + 1),
            MAX_EVENT_PAYLOAD_BYTES,
          ),
        'PAYLOAD_TOO_LARGE',
      );
    });
  });

  describe('decodeUtf8Strict', () => {
    it('decodes valid UTF-8 including non-ASCII text', () => {
      expect(decodeUtf8Strict(encoder.encode('{"name":"Zoë"}'))).toBe('{"name":"Zoë"}');
    });

    it('preserves a leading BOM so the parser rejects it', () => {
      expect(decodeUtf8Strict(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]))).toBe('\uFEFF{}');
    });

    it('rejects invalid UTF-8 as MALFORMED_JSON', () => {
      expectReason(() => decodeUtf8Strict(new Uint8Array([0xc3, 0x28])), 'MALFORMED_JSON');
    });
  });

  describe('measureJsonDepth', () => {
    it.each([
      ['a scalar', '42', 0],
      ['a flat object', '{"a":1}', 1],
      ['a nested array', '[[[]]]', 3],
      ['a mixed structure', '{"a":[{"b":{}}]}', 4],
      ['braces inside a string', '{"a":"{{[[","b":"}}"}' , 1],
      ['escaped quotes and backslashes', '{"a":"\\"{{","b":"\\\\"}' , 1],
      ['Unicode escapes', '{"a":"\\u007b\\u007d"}', 1],
      ['unbalanced closers', ']}{', 0],
    ])('measures %s as depth %i', (_label, text, expected) => {
      expect(measureJsonDepth(text)).toBe(expected);
    });
  });

  describe('assertJsonDepth', () => {
    it('accepts depth exactly at the limit', () => {
      expect(() => assertJsonDepth('[[[]]]', 3)).not.toThrow();
    });

    it('rejects depth above the limit as NESTING_TOO_DEEP', () => {
      expectReason(() => assertJsonDepth('[[[[]]]]', 3), 'NESTING_TOO_DEEP');
    });

    it('accepts depth 32 and rejects depth 33', () => {
      const atLimit = `${'['.repeat(MAX_EVENT_JSON_DEPTH)}0${']'.repeat(MAX_EVENT_JSON_DEPTH)}`;
      const overLimit = `[${atLimit}]`;
      expect(() => assertJsonDepth(atLimit, MAX_EVENT_JSON_DEPTH)).not.toThrow();
      expectReason(
        () => assertJsonDepth(overLimit, MAX_EVENT_JSON_DEPTH),
        'NESTING_TOO_DEEP',
      );
    });
  });

  describe('inspectEventPayload', () => {
    it('returns the decoded text for a valid body', () => {
      expect(inspectEventPayload(encoder.encode('{"a":1}'), 100, 2)).toBe('{"a":1}');
    });

    it('checks size before decoding and depth', () => {
      expectReason(
        () => inspectEventPayload(new Uint8Array([0xff, 0xff]), 1, 1),
        'PAYLOAD_TOO_LARGE',
      );
    });

    it('checks UTF-8 before depth', () => {
      expectReason(() => inspectEventPayload(new Uint8Array([0xff]), 10, 0), 'MALFORMED_JSON');
    });

    it('checks depth before parsing', () => {
      expectReason(() => inspectEventPayload(encoder.encode('[[[]]]'), 10, 2), 'NESTING_TOO_DEEP');
    });
  });
});
