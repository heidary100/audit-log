/** Authentication failure categories used for 401/503 mapping and metrics. */

export const AUTH_FAILURE_REASONS = [
  'missing_token',
  'malformed_token',
  'invalid_token',
  'jwks_unavailable',
] as const;

export type AuthFailureReason = (typeof AUTH_FAILURE_REASONS)[number];

export class AuthenticationError extends Error {
  readonly reason: AuthFailureReason;

  constructor(reason: Exclude<AuthFailureReason, 'jwks_unavailable'>, message: string) {
    super(message);
    this.name = 'AuthenticationError';
    this.reason = reason;
  }
}

/** A closed authentication dependency (JWKS/discovery) maps to 503. */
export class AuthenticationUnavailableError extends Error {
  readonly reason = 'jwks_unavailable' as const;

  constructor(message = 'The authentication key set is unavailable.') {
    super(message);
    this.name = 'AuthenticationUnavailableError';
  }
}
