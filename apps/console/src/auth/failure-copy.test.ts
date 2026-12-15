import { describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n/LanguageContext.js';
import { authFailure } from './errors.js';
import { authFailureMessage } from './failure-copy.js';

describe('authFailureMessage', () => {
  const english = createTranslator('en');
  const persian = createTranslator('fa');

  it('localizes every sanitized failure category', () => {
    expect(authFailureMessage(authFailure('initialization'), english)).toMatch(
      /Authentication could not be completed/,
    );
    expect(authFailureMessage(authFailure('timeout'), english)).toMatch(
      /did not respond in time/,
    );
    expect(authFailureMessage(authFailure('callback'), english)).toMatch(
      /Start a new sign-in/,
    );
    expect(authFailureMessage(authFailure('session'), english)).toMatch(
      /session has ended/,
    );
    expect(authFailureMessage(authFailure('logout'), english)).toMatch(
      /Sign-out could not be completed/,
    );
    expect(authFailureMessage(authFailure('storage'), english)).toMatch(
      /cannot store the short-lived sign-in transaction/,
    );

    expect(authFailureMessage(authFailure('session'), persian)).toBe(
      'نشست شما به پایان رسیده است. برای ادامه دوباره وارد شوید.',
    );
  });

  it('keeps the sanitized technical configuration message', () => {
    expect(
      authFailureMessage(
        {
          kind: 'configuration',
          message: 'Production builds require a valid Keycloak URL.',
        },
        english,
      ),
    ).toBe('Production builds require a valid Keycloak URL.');
  });
});
