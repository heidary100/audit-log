/**
 * Strict validation of the HMAC cursor signing keys (decision C-15).
 *
 * The active key is required; the previous key is optional during rotation.
 * Both use canonical base64 that decodes to at least 32 bytes. There is no
 * generated, hardcoded or fallback key. Error messages never include key
 * material, so a startup failure cannot leak a secret into logs.
 */

export const CURSOR_KEY_MIN_BYTES = 32;
export const CURSOR_KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export interface CursorSigningKey {
  readonly id: string;
  readonly key: Buffer;
}

export interface CursorKeySet {
  readonly active: CursorSigningKey;
  readonly previous?: CursorSigningKey;
}

export interface CursorKeyInput {
  readonly activeKey: unknown;
  readonly activeKeyId: unknown;
  readonly previousKey?: unknown;
  readonly previousKeyId?: unknown;
}

const CANONICAL_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Decode canonical base64 and reject anything that is not the unique
 * canonical encoding (URL-safe alphabets, missing padding, embedded
 * whitespace or any encoding whose re-encoding differs).
 */
export function decodeCanonicalBase64(value: unknown, name: string): Buffer {
  if (typeof value !== 'string' || value === '') {
    throw new Error(`Invalid environment: ${name} must be canonical base64`);
  }
  if (value.length % 4 !== 0 || !CANONICAL_BASE64.test(value)) {
    throw new Error(`Invalid environment: ${name} must be canonical base64`);
  }
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value) {
    throw new Error(`Invalid environment: ${name} must be canonical base64`);
  }
  if (decoded.length < CURSOR_KEY_MIN_BYTES) {
    throw new Error(
      `Invalid environment: ${name} must decode to at least ${CURSOR_KEY_MIN_BYTES} bytes`,
    );
  }
  return decoded;
}

function parseKeyId(value: unknown, name: string): string {
  if (typeof value !== 'string' || !CURSOR_KEY_ID_PATTERN.test(value)) {
    throw new Error(
      `Invalid environment: ${name} must be 1-64 characters from [A-Za-z0-9._-]`,
    );
  }
  return value;
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new Error('Invalid environment: previous cursor key settings must be strings');
  }
  return value;
}

/**
 * Validate the active-only or active-plus-previous cursor configuration.
 * Both previous settings must be supplied together; IDs and key material
 * must be distinct.
 */
export function validateCursorKeyConfig(input: CursorKeyInput): CursorKeySet {
  const activeId = parseKeyId(input.activeKeyId, 'AUDIT_CURSOR_ACTIVE_KEY_ID');
  const activeKey = decodeCanonicalBase64(input.activeKey, 'AUDIT_CURSOR_HMAC_KEY');

  const previousKeyRaw = optionalString(input.previousKey);
  const previousIdRaw = optionalString(input.previousKeyId);
  if ((previousKeyRaw === undefined) !== (previousIdRaw === undefined)) {
    throw new Error(
      'Invalid environment: AUDIT_CURSOR_PREVIOUS_HMAC_KEY and AUDIT_CURSOR_PREVIOUS_KEY_ID must be configured together',
    );
  }

  if (previousKeyRaw === undefined || previousIdRaw === undefined) {
    return { active: { id: activeId, key: activeKey } };
  }

  const previousId = parseKeyId(previousIdRaw, 'AUDIT_CURSOR_PREVIOUS_KEY_ID');
  const previousKey = decodeCanonicalBase64(
    previousKeyRaw,
    'AUDIT_CURSOR_PREVIOUS_HMAC_KEY',
  );
  if (previousId === activeId) {
    throw new Error('Invalid environment: active and previous cursor key IDs must be distinct');
  }
  if (previousKey.equals(activeKey)) {
    throw new Error('Invalid environment: active and previous cursor key material must be distinct');
  }

  return { active: { id: activeId, key: activeKey }, previous: { id: previousId, key: previousKey } };
}
