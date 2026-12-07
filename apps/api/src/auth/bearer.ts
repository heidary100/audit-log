import { AuthenticationError } from './errors.js';

/**
 * Extract exactly one bearer credential. The scheme is case-insensitive and
 * duplicate/ambiguous credentials are rejected rather than guessed.
 */
export function extractBearerToken(headers: Record<string, unknown>): string {
  const raw = headers['authorization'];
  let value: string;
  if (Array.isArray(raw)) {
    if (raw.length !== 1 || typeof raw[0] !== 'string') {
      throw new AuthenticationError('malformed_token', 'Exactly one bearer token is required.');
    }
    value = raw[0];
  } else if (typeof raw === 'string') {
    value = raw;
  } else {
    throw new AuthenticationError('missing_token', 'A bearer token is required.');
  }

  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(value);
  if (match === null || match[1] === undefined) {
    throw new AuthenticationError('malformed_token', 'A bearer token is required.');
  }
  return match[1];
}
