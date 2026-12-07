import canonicalize from 'canonicalize';
import { createHash } from 'node:crypto';
import type { JsonValue } from '../validation/json.js';

/**
 * Narrow interface over the exact pinned `canonicalize@5.1.0` package
 * (RFC 8785 JCS). No bespoke canonicalizer exists in this repository.
 */
export function canonicalizeJson(value: JsonValue): string {
  const result = canonicalize(value);
  if (result === undefined) {
    throw new Error('Value cannot be canonicalized as JSON');
  }
  return result;
}

export function sha256Digest(input: string | Uint8Array): Buffer {
  return createHash('sha256').update(input).digest();
}

/**
 * SHA-256 over the UTF-8 RFC 8785 serialization. Server-owned envelope
 * fields are not part of the value passed here; callers hash the canonical
 * event body only.
 */
export function contentHashOf(event: JsonValue): Buffer {
  return sha256Digest(Buffer.from(canonicalizeJson(event), 'utf8'));
}
