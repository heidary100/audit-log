/**
 * Reviewed key deny-list from docs/security.md §4 (configuration as code).
 * Matching is case-insensitive, ignores `_`, `-` and `.`, uses substring
 * matching for long terms and exact matching for short terms. Over-redaction
 * is accepted as the fail-safe outcome.
 */

export const LONG_DENY_TERMS = [
  'password',
  'passwd',
  'secret',
  'token',
  'apikey',
  'authorization',
  'cookie',
  'credential',
  'privatekey',
  'sessionid',
  'refreshtoken',
] as const;

export const SHORT_DENY_TERMS = ['pwd', 'otp', 'pin', 'cvv'] as const;

export function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_\-.]/g, '');
}

export function isDeniedKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return (
    LONG_DENY_TERMS.some((term) => normalized.includes(term)) ||
    SHORT_DENY_TERMS.some((term) => normalized === term)
  );
}
