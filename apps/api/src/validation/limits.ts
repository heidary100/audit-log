import { EventValidationError } from './errors.js';

/** Application event-body limit (docs/security.md §4; C-06). */
export const MAX_EVENT_PAYLOAD_BYTES = 65_536;

/** Maximum JSON nesting depth; the root container is depth 1. */
export const MAX_EVENT_JSON_DEPTH = 32;

/** Broker-level RabbitMQ message bound (C-06), not a per-queue limit. */
export const RABBITMQ_MAX_MESSAGE_SIZE = 1_048_576;

/**
 * Reject a body above the application size limit. A body exactly at the
 * limit is accepted; the broker refuses anything above 1 MiB before delivery.
 */
export function assertPayloadSize(body: Uint8Array, maxBytes: number): void {
  if (body.byteLength > maxBytes) {
    throw new EventValidationError(
      'PAYLOAD_TOO_LARGE',
      `Event body is ${body.byteLength} bytes; the limit is ${maxBytes}`,
      [{ path: '/', keyword: 'maxBytes' }],
    );
  }
}

/**
 * Decode the raw body as fatal UTF-8. Lossy `Buffer.toString` is never used:
 * invalid byte sequences are `MALFORMED_JSON`. The BOM is preserved so the
 * strict JSON parser rejects it rather than silently accepting it.
 */
export function decodeUtf8Strict(body: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
  } catch {
    throw new EventValidationError('MALFORMED_JSON', 'Body is not valid UTF-8', [
      { path: '/', keyword: 'utf8' },
    ]);
  }
}

/**
 * Non-recursive depth scan over the raw JSON text. Braces and brackets inside
 * strings are ignored; escaped quotes and backslashes are handled. The root
 * object/array is depth 1. Malformed structure is left to the parser; the
 * scanner only measures nesting so no recursive stack is ever used.
 */
export function measureJsonDepth(text: string): number {
  let depth = 0;
  let maxDepth = 0;
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === '{' || character === '[') {
      depth += 1;
      if (depth > maxDepth) {
        maxDepth = depth;
      }
    } else if (character === '}' || character === ']') {
      depth -= 1;
    }
  }

  return maxDepth;
}

/** Reject a body whose nesting exceeds the configured depth. */
export function assertJsonDepth(text: string, maxDepth: number): void {
  const measured = measureJsonDepth(text);
  if (measured > maxDepth) {
    throw new EventValidationError(
      'NESTING_TOO_DEEP',
      `JSON nesting depth ${measured} exceeds the limit ${maxDepth}`,
      [{ path: '/', keyword: 'maxDepth' }],
    );
  }
}

/**
 * Ordered transport inspection before parsing: size, fatal UTF-8 decode,
 * then depth. The first failure wins and returns its rejection reason.
 */
export function inspectEventPayload(body: Uint8Array, maxBytes: number, maxDepth: number): string {
  assertPayloadSize(body, maxBytes);
  const text = decodeUtf8Strict(body);
  assertJsonDepth(text, maxDepth);
  return text;
}
