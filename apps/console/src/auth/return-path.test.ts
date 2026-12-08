import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RETURN_PATH,
  isRootPath,
  sanitizeReturnPath,
} from './return-path.js';

const ORIGIN = 'http://127.0.0.1:5174';

describe('sanitizeReturnPath', () => {
  it('falls back for absent or empty input', () => {
    expect(sanitizeReturnPath(undefined, ORIGIN)).toBe(DEFAULT_RETURN_PATH);
    expect(sanitizeReturnPath(null, ORIGIN)).toBe(DEFAULT_RETURN_PATH);
    expect(sanitizeReturnPath('', ORIGIN)).toBe(DEFAULT_RETURN_PATH);
  });

  it('keeps a root-relative pathname and drops query/fragment state', () => {
    expect(sanitizeReturnPath('/events', ORIGIN)).toBe('/events');
    expect(sanitizeReturnPath('/events/123', ORIGIN)).toBe('/events/123');
    expect(
      sanitizeReturnPath(
        '/events/123?category=AUTHENTICATION&limit=100&order=occurredAt.desc',
        ORIGIN,
      ),
    ).toBe('/events/123');
    expect(sanitizeReturnPath('/events#fragment', ORIGIN)).toBe('/events');
    expect(sanitizeReturnPath('/events/a%20b', ORIGIN)).toBe('/events/a%20b');
  });

  it('rejects protocol-relative and backslash forms', () => {
    expect(sanitizeReturnPath('//evil.example/events', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/\\evil.example/events', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/events\\..\\evil', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
  });

  it('rejects schemes and absolute URLs, including same-origin URLs', () => {
    expect(sanitizeReturnPath('javascript:alert(1)', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('https://evil.example/events', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(
      sanitizeReturnPath('http://127.0.0.1:5174/events', ORIGIN),
    ).toBe(DEFAULT_RETURN_PATH);
  });

  it('rejects encoded separators and control/whitespace characters', () => {
    expect(sanitizeReturnPath('/%2f%2fevil.example', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/a%2Fb', ORIGIN)).toBe(DEFAULT_RETURN_PATH);
    expect(sanitizeReturnPath('/a%5c..%5cevil', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/ events', ORIGIN)).toBe(DEFAULT_RETURN_PATH);
    expect(sanitizeReturnPath('/events\n', ORIGIN)).toBe(DEFAULT_RETURN_PATH);
    expect(sanitizeReturnPath('/events\tx', ORIGIN)).toBe(DEFAULT_RETURN_PATH);
  });

  it('rejects values that normalize to an external origin', () => {
    expect(sanitizeReturnPath('/../..//evil.example', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
  });

  it('rejects the callback and silent-check endpoints, including encoded forms', () => {
    expect(sanitizeReturnPath('/auth/callback', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/auth/callback?code=abc#state=x', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/silent-check-sso.html', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/auth/%63allback', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/%73ilent-check-sso.html', ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
  });

  it('keeps a malformed percent-encoded path that is not reserved', () => {
    expect(sanitizeReturnPath('/events/%E0%A4%A', ORIGIN)).toBe(
      '/events/%E0%A4%A',
    );
  });

  it('rejects over-long values and an invalid console origin', () => {
    expect(sanitizeReturnPath(`/${'a'.repeat(2100)}`, ORIGIN)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(sanitizeReturnPath('/events', 'not a url')).toBe(DEFAULT_RETURN_PATH);
  });

  it('identifies the root path exactly', () => {
    expect(isRootPath('/')).toBe(true);
    expect(isRootPath('/events')).toBe(false);
  });
});
