/**
 * C-15 cursor signing decision: canonical base64 keys, >=32 bytes, strict
 * key IDs, distinct material and no fallback.
 */
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  CURSOR_KEY_MIN_BYTES,
  decodeCanonicalBase64,
  validateCursorKeyConfig,
} from './cursor-key.js';

function keyOf(bytes: number, fill = 7): string {
  return Buffer.alloc(bytes, fill).toString('base64');
}

const ACTIVE = keyOf(32, 1);
const PREVIOUS = keyOf(32, 2);

describe('decodeCanonicalBase64', () => {
  it('accepts canonical base64 at the 32-byte boundary', () => {
    expect(decodeCanonicalBase64(keyOf(32), 'KEY')).toHaveLength(CURSOR_KEY_MIN_BYTES);
    expect(decodeCanonicalBase64(keyOf(64), 'KEY')).toHaveLength(64);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['a non-string', 42],
  ])('rejects %s', (_label, value) => {
    expect(() => decodeCanonicalBase64(value, 'KEY')).toThrow(/KEY must be canonical base64/);
  });

  it.each([
    ['31 decoded bytes', keyOf(31)],
    ['a 32-character base64 value (24 bytes)', 'A'.repeat(32)],
    ['a URL-safe alphabet', Buffer.alloc(32, 0xff).toString('base64').replace('/', '_')],
    ['missing padding', keyOf(31, 9).replace(/=+$/, '')],
    ['embedded whitespace', `${keyOf(32).slice(0, 4)} ${keyOf(32).slice(4)}`],
    ['invalid characters', '!'.repeat(44)],
    ['a bad length', 'AAAAA'],
    ['a non-canonical encoding', 'AB=='],
  ])('rejects %s', (_label, value) => {
    expect(() => decodeCanonicalBase64(value, 'KEY')).toThrow();
  });

  it('does not echo key material in the error', () => {
    const value = 'A'.repeat(32);
    try {
      decodeCanonicalBase64(value, 'KEY');
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain(value);
    }
  });
});

describe('validateCursorKeyConfig', () => {
  it('accepts an active-only configuration', () => {
    const result = validateCursorKeyConfig({
      activeKey: ACTIVE,
      activeKeyId: 'active-1',
    });
    expect(result.active.id).toBe('active-1');
    expect(result.active.key).toHaveLength(32);
    expect(result.previous).toBeUndefined();
  });

  it('accepts active plus previous with distinct IDs and material', () => {
    const result = validateCursorKeyConfig({
      activeKey: ACTIVE,
      activeKeyId: 'active-1',
      previousKey: PREVIOUS,
      previousKeyId: 'previous-1',
    });
    expect(result.previous?.id).toBe('previous-1');
  });

  it('accepts 1- and 64-character key IDs', () => {
    expect(
      validateCursorKeyConfig({ activeKey: ACTIVE, activeKeyId: 'a' }).active.id,
    ).toBe('a');
    const max = 'A'.repeat(64);
    expect(validateCursorKeyConfig({ activeKey: ACTIVE, activeKeyId: max }).active.id).toBe(max);
  });

  it.each([
    ['empty', ''],
    ['too long', 'A'.repeat(65)],
    ['an invalid character', 'key/id'],
    ['a space', 'key id'],
  ])('rejects an active key ID that is %s', (_label, activeKeyId) => {
    expect(() => validateCursorKeyConfig({ activeKey: ACTIVE, activeKeyId })).toThrow(
      /AUDIT_CURSOR_ACTIVE_KEY_ID/,
    );
  });

  it.each([
    ['only the previous key', { previousKey: PREVIOUS }],
    ['only the previous ID', { previousKeyId: 'previous-1' }],
  ])('rejects a previous configuration with %s', (_label, extra) => {
    expect(() =>
      validateCursorKeyConfig({ activeKey: ACTIVE, activeKeyId: 'active-1', ...extra }),
    ).toThrow(/must be configured together/);
  });

  it('rejects duplicate IDs', () => {
    expect(() =>
      validateCursorKeyConfig({
        activeKey: ACTIVE,
        activeKeyId: 'same',
        previousKey: PREVIOUS,
        previousKeyId: 'same',
      }),
    ).toThrow(/IDs must be distinct/);
  });

  it('rejects duplicate key material', () => {
    expect(() =>
      validateCursorKeyConfig({
        activeKey: ACTIVE,
        activeKeyId: 'active-1',
        previousKey: ACTIVE,
        previousKeyId: 'previous-1',
      }),
    ).toThrow(/key material must be distinct/);
  });

  it('rejects a non-string previous setting', () => {
    expect(() =>
      validateCursorKeyConfig({
        activeKey: ACTIVE,
        activeKeyId: 'active-1',
        previousKey: 42,
      }),
    ).toThrow(/previous cursor key settings must be strings/);
  });

  it('rejects an invalid previous key ID and previous key', () => {
    expect(() =>
      validateCursorKeyConfig({
        activeKey: ACTIVE,
        activeKeyId: 'active-1',
        previousKey: PREVIOUS,
        previousKeyId: 'bad id',
      }),
    ).toThrow(/AUDIT_CURSOR_PREVIOUS_KEY_ID/);
    expect(() =>
      validateCursorKeyConfig({
        activeKey: ACTIVE,
        activeKeyId: 'active-1',
        previousKey: 'short',
        previousKeyId: 'previous-1',
      }),
    ).toThrow(/AUDIT_CURSOR_PREVIOUS_HMAC_KEY/);
  });
});
