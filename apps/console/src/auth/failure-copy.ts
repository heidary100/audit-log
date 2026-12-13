import type { TranslationKey } from '../i18n/dictionaries/en.js';
import type { Translate } from '../i18n/LanguageContext.js';
import type { AuthFailure, AuthFailureKind } from './errors.js';

const FAILURE_KEYS: Record<
  Exclude<AuthFailureKind, 'configuration'>,
  TranslationKey
> = {
  initialization: 'signIn.error.initialization',
  timeout: 'signIn.error.timeout',
  callback: 'signIn.error.callback',
  session: 'signIn.error.session',
  logout: 'signIn.error.logout',
  storage: 'signIn.error.storage',
};

/**
 * Localized copy for a sanitized authentication failure. Configuration errors
 * already carry a sanitized, variable-naming technical message from the
 * console itself and are shown unchanged rather than flattened into a generic
 * sentence.
 */
export function authFailureMessage(
  error: AuthFailure,
  t: Translate,
): string {
  return error.kind === 'configuration'
    ? error.message
    : t(FAILURE_KEYS[error.kind]);
}
