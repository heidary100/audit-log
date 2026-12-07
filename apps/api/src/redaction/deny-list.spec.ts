import { describe, expect, it } from 'vitest';
import {
  LONG_DENY_TERMS,
  SHORT_DENY_TERMS,
  isDeniedKey,
  normalizeKey,
} from './deny-list.js';

describe('deny-list', () => {
  it('normalizes case and separators', () => {
    expect(normalizeKey('Pass-Word_Key.Name')).toBe('passwordkeyname');
  });

  it.each(['PassWord', 'pass-word', 'pass_word', 'pass.word', 'PASSWORD'])(
    'matches the password variants %s',
    (key) => {
      expect(isDeniedKey(key)).toBe(true);
    },
  );

  it.each([
    'token',
    'refresh_token',
    'api-key',
    'private.key',
    'session-id',
    'authorization',
    'cookie',
    'credential',
  ])('matches the long term %s', (key) => {
    expect(isDeniedKey(key)).toBe(true);
  });

  it.each([...SHORT_DENY_TERMS])('matches the short term %s exactly', (key) => {
    expect(isDeniedKey(key)).toBe(true);
  });

  it.each(['pwdcode', 'pinned', 'cvvalue', 'otpValue'])('does not substring-match short term %s', (key) => {
    expect(isDeniedKey(key)).toBe(false);
  });

  it.each(['username', 'displayName', 'error', 'authentication', 'meta'])(
    'does not match innocuous key %s',
    (key) => {
      expect(isDeniedKey(key)).toBe(false);
    },
  );

  it('publishes the reviewed term lists', () => {
    expect(LONG_DENY_TERMS).toContain('password');
    expect(SHORT_DENY_TERMS).toContain('cvv');
  });
});
