import { badRequest } from '../http/problem-details.js';
import { CANONICAL_UUID_PATTERN, PRODUCT_PATTERN } from '../validation/contract.js';
import { parseRfc3339 } from '../time/rfc3339.js';

export const QUERY_ORDERS = ['occurredAt.desc', 'receivedAt.asc'] as const;
export type QueryOrder = (typeof QUERY_ORDERS)[number];

export const QUERY_CATEGORIES = ['ENTITY', 'AUTHENTICATION'] as const;
export const QUERY_ACTIONS = ['CREATE', 'UPDATE', 'DELETE', 'LOGIN', 'LOGOUT'] as const;
export const QUERY_OUTCOMES = ['SUCCESS', 'FAILURE'] as const;
export const QUERY_ACTOR_TYPES = ['USER', 'SERVICE', 'UNRESOLVED'] as const;
export const QUERY_ENVIRONMENTS = ['production', 'staging', 'development'] as const;

export const QUERY_LIMIT_MIN = 1;
export const QUERY_LIMIT_MAX = 200;
export const QUERY_LIMIT_DEFAULT = 50;
export const QUERY_CURSOR_MAX_LENGTH = 512;

export const QUERY_PARAMETER_NAMES = [
  'order',
  'from',
  'to',
  'receivedFrom',
  'receivedTo',
  'category',
  'action',
  'outcome',
  'producerId',
  'sourceProduct',
  'sourceEnvironment',
  'actorType',
  'actorId',
  'entityType',
  'entityId',
  'batchId',
  'requestId',
  'correlationId',
  'limit',
  'cursor',
] as const;

export interface ListEventsQuery {
  readonly order: QueryOrder;
  readonly limit: number;
  readonly cursor: string | undefined;
  readonly from: string | undefined;
  readonly to: string | undefined;
  readonly receivedFrom: string | undefined;
  readonly receivedTo: string | undefined;
  readonly category: string | undefined;
  readonly action: string | undefined;
  readonly outcome: string | undefined;
  readonly producerId: string | undefined;
  readonly sourceProduct: string | undefined;
  readonly sourceEnvironment: string | undefined;
  readonly actorType: string | undefined;
  readonly actorId: string | undefined;
  readonly entityType: string | undefined;
  readonly entityId: string | undefined;
  readonly batchId: string | undefined;
  readonly requestId: string | undefined;
  readonly correlationId: string | undefined;
}

/** Express may hand us a string, an array, or a parsed object for a query key. */
export type RawQueryValue = unknown;
export type RawQuery = Record<string, RawQueryValue>;

function onlyOne(key: string, raw: unknown): string {
  if (Array.isArray(raw)) {
    throw badRequest(`The query parameter ${key} must not be repeated.`);
  }
  if (typeof raw !== 'string') {
    throw badRequest(`The query parameter ${key} is malformed.`);
  }
  if (raw === '') {
    throw badRequest(`The query parameter ${key} must not be empty.`);
  }
  return raw;
}

function parseEnum<T extends string>(
  key: string,
  raw: unknown,
  allowed: readonly T[],
): T | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = onlyOne(key, raw);
  if (!(allowed as readonly string[]).includes(value)) {
    throw badRequest(`The query parameter ${key} has an unsupported value.`);
  }
  return value as T;
}

function parseTimestamp(key: string, raw: unknown): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = onlyOne(key, raw);
  try {
    return parseRfc3339(value, key).utcMicros;
  } catch {
    throw badRequest(`The query parameter ${key} must be an RFC 3339 timestamp.`);
  }
}

function parseUuid(key: string, raw: unknown): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = onlyOne(key, raw);
  if (!CANONICAL_UUID_PATTERN.test(value)) {
    throw badRequest(`The query parameter ${key} must be a canonical lowercase UUID.`);
  }
  return value;
}

function parseText(key: string, raw: unknown, maxLength: number): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = onlyOne(key, raw);
  if (value.length > maxLength) {
    throw badRequest(`The query parameter ${key} exceeds its maximum length.`);
  }
  return value;
}

function parseProducerId(raw: unknown): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = onlyOne('producerId', raw);
  if (!PRODUCT_PATTERN.test(value)) {
    throw badRequest('The query parameter producerId is not a canonical producer identifier.');
  }
  return value;
}

function parseLimit(raw: unknown): number {
  if (raw === undefined) {
    return QUERY_LIMIT_DEFAULT;
  }
  const value = onlyOne('limit', raw);
  if (!/^[1-9][0-9]*$/.test(value)) {
    throw badRequest(`The query parameter limit must be an integer between ${QUERY_LIMIT_MIN} and ${QUERY_LIMIT_MAX}.`);
  }
  const limit = Number(value);
  if (limit < QUERY_LIMIT_MIN || limit > QUERY_LIMIT_MAX) {
    throw badRequest(`The query parameter limit must be an integer between ${QUERY_LIMIT_MIN} and ${QUERY_LIMIT_MAX}.`);
  }
  return limit;
}

function parseCursor(raw: unknown): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = onlyOne('cursor', raw);
  if (value.length > QUERY_CURSOR_MAX_LENGTH) {
    throw badRequest('The query parameter cursor exceeds its maximum length.');
  }
  return value;
}

function assertNoUnknownParameters(raw: RawQuery): void {
  for (const key of Object.keys(raw)) {
    if (!(QUERY_PARAMETER_NAMES as readonly string[]).includes(key)) {
      throw badRequest(`Unknown query parameter: ${key}.`);
    }
  }
}

/** Strict parser for `GET /v1/events`; every value is validated before SQL. */
export function parseListEventsQuery(raw: RawQuery): ListEventsQuery {
  assertNoUnknownParameters(raw);

  const order = parseEnum('order', raw['order'], QUERY_ORDERS) ?? 'occurredAt.desc';

  return {
    order,
    limit: parseLimit(raw['limit']),
    cursor: parseCursor(raw['cursor']),
    from: parseTimestamp('from', raw['from']),
    to: parseTimestamp('to', raw['to']),
    receivedFrom: parseTimestamp('receivedFrom', raw['receivedFrom']),
    receivedTo: parseTimestamp('receivedTo', raw['receivedTo']),
    category: parseEnum('category', raw['category'], QUERY_CATEGORIES),
    action: parseEnum('action', raw['action'], QUERY_ACTIONS),
    outcome: parseEnum('outcome', raw['outcome'], QUERY_OUTCOMES),
    producerId: parseProducerId(raw['producerId']),
    sourceProduct: (() => {
      const value = parseText('sourceProduct', raw['sourceProduct'], 64);
      if (value !== undefined && !PRODUCT_PATTERN.test(value)) {
        throw badRequest('The query parameter sourceProduct is not a canonical product identifier.');
      }
      return value;
    })(),
    sourceEnvironment: parseEnum(
      'sourceEnvironment',
      raw['sourceEnvironment'],
      QUERY_ENVIRONMENTS,
    ),
    actorType: parseEnum('actorType', raw['actorType'], QUERY_ACTOR_TYPES),
    actorId: parseText('actorId', raw['actorId'], 255),
    entityType: (() => {
      const value = parseText('entityType', raw['entityType'], 64);
      if (value !== undefined && !PRODUCT_PATTERN.test(value)) {
        throw badRequest('The query parameter entityType is not a canonical entity type.');
      }
      return value;
    })(),
    entityId: parseText('entityId', raw['entityId'], 255),
    batchId: parseUuid('batchId', raw['batchId']),
    requestId: parseText('requestId', raw['requestId'], 128),
    correlationId: parseText('correlationId', raw['correlationId'], 128),
  };
}

/** Strict canonical eventId path parser for `GET /v1/events/{eventId}`. */
export function parseEventIdPath(raw: string): string {
  if (!CANONICAL_UUID_PATTERN.test(raw)) {
    throw badRequest('The eventId path parameter must be a canonical lowercase UUID.');
  }
  return raw;
}

/** Strict canonical batch path parser (used by the slice 2B batch controller). */
export function parseBatchPath(
  rawProducerId: string,
  rawBatchId: string,
): { readonly producerId: string; readonly batchId: string } {
  if (!PRODUCT_PATTERN.test(rawProducerId)) {
    throw badRequest('The producerId path parameter is not a canonical producer identifier.');
  }
  if (!CANONICAL_UUID_PATTERN.test(rawBatchId)) {
    throw badRequest('The batchId path parameter must be a canonical lowercase UUID.');
  }
  return { producerId: rawProducerId, batchId: rawBatchId };
}
