import { describe, expect, it } from 'vitest';
import { extractBearerToken } from './bearer.js';
import { AuthenticationError } from './errors.js';

describe('extractBearerToken', () => {
  it.each([
    ['lowercase scheme', 'bearer token-value', 'token-value'],
    ['mixed case scheme', 'BeArEr token-value', 'token-value'],
    ['surrounding whitespace', '  Bearer   token-value  ', 'token-value'],
  ])('extracts exactly one bearer credential with %s', (_label, header, expected) => {
    expect(extractBearerToken({ authorization: header })).toBe(expected);
  });

  it('accepts a single-element header array', () => {
    expect(extractBearerToken({ authorization: ['Bearer value'] })).toBe('value');
  });

  it.each([
    ['a missing header', {}],
    ['a duplicate header', { authorization: ['Bearer one', 'Bearer two'] }],
    ['a non-string array entry', { authorization: [42] }],
    ['a non-string header', { authorization: 42 }],
    ['an empty header', { authorization: '' }],
    ['a different scheme', { authorization: 'Basic dXNlcjpwYXNz' }],
    ['a missing token', { authorization: 'Bearer' }],
    ['a duplicated credential', { authorization: 'Bearer one two' }],
    ['a comma-separated credential', { authorization: 'Bearer one, Bearer two' }],
  ])('rejects %s', (_label, headers) => {
    expect(() => extractBearerToken(headers)).toThrow(AuthenticationError);
  });

  it('distinguishes missing from malformed tokens', () => {
    try {
      extractBearerToken({});
    } catch (error) {
      expect((error as AuthenticationError).reason).toBe('missing_token');
    }
    try {
      extractBearerToken({ authorization: 'Basic abc' });
    } catch (error) {
      expect((error as AuthenticationError).reason).toBe('malformed_token');
    }
  });
});
