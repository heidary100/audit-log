import { ConsoleConfigurationError } from '../lib/config.js';

/**
 * Sanitized authentication failure categories. User-facing copy comes from a
 * fixed map; raw provider messages, provider URLs, claims and tokens are never
 * surfaced (task 3.10).
 */
export type AuthFailureKind =
  | 'configuration'
  | 'initialization'
  | 'timeout'
  | 'callback'
  | 'session'
  | 'logout'
  | 'storage';

export interface AuthFailure {
  kind: AuthFailureKind;
  message: string;
}

const FAILURE_MESSAGES: Record<Exclude<AuthFailureKind, 'configuration'>, string> = {
  initialization:
    'Authentication could not be completed. Check the identity provider and try signing in again.',
  timeout:
    'The identity provider did not respond in time. Try signing in again.',
  callback:
    'Sign-in could not be completed. Start a new sign-in from this screen.',
  session:
    'Your session has ended. Sign in again to continue.',
  logout:
    'Sign-out could not be completed at the identity provider. Your local session has been cleared.',
  storage:
    'This browser cannot store the short-lived sign-in transaction. Sign-in cannot continue.',
};

export function authFailure(kind: Exclude<AuthFailureKind, 'configuration'>): AuthFailure {
  return { kind, message: FAILURE_MESSAGES[kind] };
}

/**
 * Configuration failures use the console's own sanitized messages, which never
 * echo configured values. Any other error is replaced with a generic message.
 */
export function configurationFailure(error: unknown): AuthFailure {
  const message =
    error instanceof ConsoleConfigurationError
      ? error.message
      : FAILURE_MESSAGES.initialization;
  return { kind: 'configuration', message };
}
