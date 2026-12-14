import { createHmac, timingSafeEqual } from 'node:crypto';
import { SystemClock, type Clock } from '../common/clock.js';
import type { CursorKeySet, CursorSigningKey } from '../config/cursor-key.js';
import { badRequest } from '../http/problem-details.js';
import { parseRfc3339 } from '../time/rfc3339.js';
import { CANONICAL_UUID_PATTERN } from '../validation/contract.js';
import {
  CURSOR_SIGNATURE_DOMAIN,
  fingerprintFilters,
  fingerprintsEqual,
} from './filter-fingerprint.js';
import {
  QUERY_CURSOR_MAX_LENGTH,
  QUERY_ORDERS,
  type ListEventsQuery,
  type QueryOrder,
} from './query-params.js';

export const CURSOR_VERSION = 1;
const CURSOR_KEYS = ['v', 'k', 'o', 'f', 't', 'e', 'i', 'x'] as const;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

interface CursorPayload {
  readonly v: number;
  readonly k: string;
  readonly o: QueryOrder;
  readonly f: string;
  readonly t: string;
  readonly e: string;
  readonly i: number;
  readonly x: number;
}

export interface VerifiedCursor {
  readonly eventId: string;
  readonly sortTimestamp: string;
}

export interface CursorCodecOptions {
  readonly keys: CursorKeySet;
  readonly ttlSeconds: number;
  readonly clock?: Clock;
}

function invalidCursor(): never {
  throw badRequest('The cursor is invalid or has expired.');
}

function decodeBase64Url(value: string): Buffer {
  if (value === '' || !BASE64URL.test(value)) {
    invalidCursor();
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.toString('base64url') !== value) {
    invalidCursor();
  }
  return decoded;
}

function constantTimeEqual(left: Buffer, right: Buffer): boolean {
  return left.length === right.length && timingSafeEqual(left, right);
}

function signingKey(keys: CursorKeySet, keyId: string): CursorSigningKey {
  if (keys.active.id === keyId) {
    return keys.active;
  }
  if (keys.previous !== undefined && keys.previous.id === keyId) {
    return keys.previous;
  }
  return invalidCursor();
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePayload(body: string): CursorPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(decodeBase64Url(body).toString('utf8')) as unknown;
  } catch {
    return invalidCursor();
  }
  if (!isObject(raw)) {
    return invalidCursor();
  }
  const keys = Object.keys(raw).sort();
  if (keys.join(',') !== [...CURSOR_KEYS].sort().join(',')) {
    return invalidCursor();
  }

  const { v, k, o, f, t, e, i, x } = raw;
  if (v !== CURSOR_VERSION) {
    return invalidCursor();
  }
  if (typeof k !== 'string' || k === '' || k.length > 64) {
    return invalidCursor();
  }
  if (typeof o !== 'string' || !(QUERY_ORDERS as readonly string[]).includes(o)) {
    return invalidCursor();
  }
  if (typeof f !== 'string' || f === '') {
    return invalidCursor();
  }
  if (typeof t !== 'string') {
    return invalidCursor();
  }
  let canonicalTimestamp: string;
  try {
    canonicalTimestamp = parseRfc3339(t, 'cursor sort timestamp').utcMicros;
  } catch {
    return invalidCursor();
  }
  if (canonicalTimestamp !== t) {
    return invalidCursor();
  }
  if (typeof e !== 'string' || !CANONICAL_UUID_PATTERN.test(e)) {
    return invalidCursor();
  }
  if (
    typeof i !== 'number' ||
    !Number.isInteger(i) ||
    typeof x !== 'number' ||
    !Number.isInteger(x) ||
    x <= i
  ) {
    return invalidCursor();
  }

  return { v, k, o: o as QueryOrder, f, t, e, i, x };
}

/**
 * Versioned, opaque HMAC-SHA256 cursor (`base64url(payload).base64url(tag)`)
 * with domain-separated signing and filter binding. New cursors always use the
 * active key; the previous key is accepted until that cursor's own expiry.
 * No internal storage row id is ever placed in the cursor.
 */
export class CursorCodec {
  private readonly keys: CursorKeySet;

  private readonly ttlSeconds: number;

  private readonly clock: Clock;

  constructor(options: CursorCodecOptions) {
    this.keys = options.keys;
    this.ttlSeconds = options.ttlSeconds;
    this.clock = options.clock ?? new SystemClock();
  }

  issue(
    query: ListEventsQuery,
    sortTimestamp: string,
    eventId: string,
    allowedProducerIds?: readonly string[],
  ): string {
    const issued = Math.floor(this.clock.now() / 1_000);
    const payload: CursorPayload = {
      v: CURSOR_VERSION,
      k: this.keys.active.id,
      o: query.order,
      f: fingerprintFilters(this.keys.active.key, query, allowedProducerIds),
      t: sortTimestamp,
      e: eventId,
      i: issued,
      x: issued + this.ttlSeconds,
    };
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signature = this.sign(this.keys.active.key, body).toString('base64url');
    const cursor = `${body}.${signature}`;
    if (cursor.length > QUERY_CURSOR_MAX_LENGTH) {
      throw new Error('Generated cursor exceeds the contract limit');
    }
    return cursor;
  }

  verify(
    cursor: string,
    query: ListEventsQuery,
    allowedProducerIds?: readonly string[],
  ): VerifiedCursor {
    if (cursor.length === 0 || cursor.length > QUERY_CURSOR_MAX_LENGTH) {
      invalidCursor();
    }
    const parts = cursor.split('.');
    if (parts.length !== 2) {
      invalidCursor();
    }
    const [body, signaturePart] = parts as [string, string];
    const payload = parsePayload(body);
    const key = signingKey(this.keys, payload.k);

    const expected = this.sign(key.key, body);
    const actual = decodeBase64Url(signaturePart);
    if (!constantTimeEqual(expected, actual)) {
      invalidCursor();
    }

    const now = Math.floor(this.clock.now() / 1_000);
    if (payload.x <= now) {
      invalidCursor();
    }
    if (payload.o !== query.order) {
      invalidCursor();
    }
    if (
      !fingerprintsEqual(
        payload.f,
        fingerprintFilters(key.key, query, allowedProducerIds),
      )
    ) {
      invalidCursor();
    }

    return { eventId: payload.e, sortTimestamp: payload.t };
  }

  private sign(key: Buffer, body: string): Buffer {
    return createHmac('sha256', key)
      .update(CURSOR_SIGNATURE_DOMAIN)
      .update('\u0000')
      .update(body)
      .digest();
  }
}
