/**
 * URL and browser-history state for the read-only event explorer.
 *
 * Supported filters, ordering and page size live in the console document URL
 * (shareable). The opaque pagination cursor lives only in the current browser
 * history entry's `history.state` and is never parsed, displayed or placed in
 * the document URL. Unknown URL parameters and a URL-supplied cursor are
 * removed before any API request.
 */

import type { EventOrdering, ListEventsParams } from '../api/types.js';
import {
  ACTOR_ID_MAX_LENGTH,
  ACTOR_ID_MIN_LENGTH,
  ACTOR_TYPES,
  CURSOR_MAX_LENGTH,
  CURSOR_MIN_LENGTH,
  DEFAULT_LIMIT,
  ENTITY_ID_MAX_LENGTH,
  ENTITY_ID_MIN_LENGTH,
  ENTITY_TYPE_MAX_LENGTH,
  ENTITY_TYPE_MIN_LENGTH,
  ENTITY_TYPE_PATTERN,
  EVENT_ACTIONS,
  EVENT_CATEGORIES,
  EVENT_ORDERINGS,
  EVENT_OUTCOMES,
  EVENT_QUERY_PARAM_NAMES,
  LIMIT_MAX,
  LIMIT_MIN,
  PRODUCER_ID_MAX_LENGTH,
  PRODUCER_ID_MIN_LENGTH,
  PRODUCER_ID_PATTERN,
  PRODUCT_MAX_LENGTH,
  PRODUCT_MIN_LENGTH,
  PRODUCT_PATTERN,
  SOURCE_ENVIRONMENTS,
  TIMESTAMP_MAX_LENGTH,
  TIMESTAMP_PATTERN,
  TRACE_REF_MAX_LENGTH,
  TRACE_REF_MIN_LENGTH,
  UUID_PATTERN,
} from '../api/types.js';

/** The canonical OpenAPI ordering used when the URL does not select one. */
export const DEFAULT_EVENT_ORDER = 'occurredAt.desc' as const;

/** The UI page-size presets. A valid non-preset limit is still honoured. */
export const EVENT_LIMIT_PRESETS = [25, 50, 100, 200] as const;

/** Router-state key holding the opaque pagination cursor. */
export const EVENT_CURSOR_HISTORY_KEY = 'auditConsole.eventsCursor';

/**
 * Router-state key holding the canonical query the cursor belongs to.
 * A cursor is valid only for the exact filters/order/limit it was issued for.
 */
export const EVENT_CURSOR_QUERY_KEY = 'auditConsole.eventsQuery';

type NonFilterParameter = 'order' | 'limit' | 'cursor';

/** A canonical filter parameter (everything except ordering, limit, cursor). */
export type EventFilterName = Exclude<
  (typeof EVENT_QUERY_PARAM_NAMES)[number],
  NonFilterParameter
>;

const NON_FILTER_PARAMETERS = new Set<string>([
  'order',
  'limit',
  'cursor',
]);

/** Canonical filter names in the OpenAPI parameter order. */
export const EVENT_FILTER_PARAM_NAMES: readonly EventFilterName[] =
  EVENT_QUERY_PARAM_NAMES.filter(
    (name): name is EventFilterName => !NON_FILTER_PARAMETERS.has(name),
  );

/** Query parameters accepted by `GET /v1/events`, without the cursor. */
export type EventFilters = Omit<
  ListEventsParams,
  NonFilterParameter
>;

export interface EventQueryState {
  readonly filters: EventFilters;
  readonly order: EventOrdering;
  readonly limit: number;
}

export const DEFAULT_EVENT_QUERY: EventQueryState = {
  filters: {},
  order: DEFAULT_EVENT_ORDER,
  limit: DEFAULT_LIMIT,
};

export interface EventQueryIssue {
  readonly parameter: string;
  readonly message: string;
}

export interface ParsedEventQuery {
  readonly state: EventQueryState;
  readonly issues: readonly EventQueryIssue[];
  /** URL parameters removed before the query is forwarded (unknown/cursor). */
  readonly removedParameters: readonly string[];
  /** True when a cursor appeared in the document URL and was discarded. */
  readonly cursorInUrl: boolean;
  readonly isValid: boolean;
}

const SUPPORTED_PARAMETERS = new Set<string>(EVENT_QUERY_PARAM_NAMES);

function enumValue<T extends string>(
  value: string,
  allowed: readonly T[],
): T | null {
  return (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

function enumValidator(
  name: string,
  allowed: readonly string[],
): (value: string) => string | null {
  return (value) =>
    enumValue(value, allowed) === null
      ? `The ${name} filter must be one of: ${allowed.join(', ')}.`
      : null;
}

function patternValidator(
  name: string,
  pattern: string,
  minLength: number,
  maxLength: number,
): (value: string) => string | null {
  return (value) => {
    const lengthValid =
      value.length >= minLength && value.length <= maxLength;
    return lengthValid && new RegExp(pattern).test(value)
      ? null
      : `The ${name} filter does not match the canonical format.`;
  };
}

function lengthValidator(
  name: string,
  minLength: number,
  maxLength: number,
): (value: string) => string | null {
  return (value) =>
    value.length >= minLength && value.length <= maxLength
      ? null
      : `The ${name} filter must be ${String(minLength)}-${String(maxLength)} characters.`;
}

function timestampValidator(
  name: string,
): (value: string) => string | null {
  return (value) =>
    value.length <= TIMESTAMP_MAX_LENGTH &&
    new RegExp(TIMESTAMP_PATTERN).test(value) &&
    !Number.isNaN(Date.parse(value))
      ? null
      : `The ${name} filter must be an RFC 3339 timestamp.`;
}

const FILTER_VALIDATORS: Record<
  EventFilterName,
  (value: string) => string | null
> = {
  from: timestampValidator('from'),
  to: timestampValidator('to'),
  receivedFrom: timestampValidator('receivedFrom'),
  receivedTo: timestampValidator('receivedTo'),
  category: enumValidator('category', EVENT_CATEGORIES),
  action: enumValidator('action', EVENT_ACTIONS),
  outcome: enumValidator('outcome', EVENT_OUTCOMES),
  producerId: patternValidator(
    'producerId',
    PRODUCER_ID_PATTERN,
    PRODUCER_ID_MIN_LENGTH,
    PRODUCER_ID_MAX_LENGTH,
  ),
  sourceProduct: patternValidator(
    'sourceProduct',
    PRODUCT_PATTERN,
    PRODUCT_MIN_LENGTH,
    PRODUCT_MAX_LENGTH,
  ),
  sourceEnvironment: enumValidator(
    'sourceEnvironment',
    SOURCE_ENVIRONMENTS,
  ),
  actorType: enumValidator('actorType', ACTOR_TYPES),
  actorId: lengthValidator(
    'actorId',
    ACTOR_ID_MIN_LENGTH,
    ACTOR_ID_MAX_LENGTH,
  ),
  entityType: patternValidator(
    'entityType',
    ENTITY_TYPE_PATTERN,
    ENTITY_TYPE_MIN_LENGTH,
    ENTITY_TYPE_MAX_LENGTH,
  ),
  entityId: lengthValidator(
    'entityId',
    ENTITY_ID_MIN_LENGTH,
    ENTITY_ID_MAX_LENGTH,
  ),
  batchId: patternValidator('batchId', UUID_PATTERN, 1, 36),
  requestId: lengthValidator(
    'requestId',
    TRACE_REF_MIN_LENGTH,
    TRACE_REF_MAX_LENGTH,
  ),
  correlationId: lengthValidator(
    'correlationId',
    TRACE_REF_MIN_LENGTH,
    TRACE_REF_MAX_LENGTH,
  ),
};

function parseOrder(
  params: URLSearchParams,
  issues: EventQueryIssue[],
): EventOrdering {
  const raw = params.get('order');
  if (raw === null || raw === '') return DEFAULT_EVENT_ORDER;
  const order = enumValue(raw, EVENT_ORDERINGS);
  if (order !== null) return order;
  issues.push({
    parameter: 'order',
    message: `The order must be one of: ${EVENT_ORDERINGS.join(', ')}.`,
  });
  return DEFAULT_EVENT_ORDER;
}

function parseLimit(
  params: URLSearchParams,
  issues: EventQueryIssue[],
): number {
  const raw = params.get('limit');
  if (raw === null || raw === '') return DEFAULT_LIMIT;
  if (/^(0|[1-9][0-9]*)$/.test(raw)) {
    const limit = Number(raw);
    if (limit >= LIMIT_MIN && limit <= LIMIT_MAX) return limit;
  }
  issues.push({
    parameter: 'limit',
    message: `The limit must be an integer between ${String(LIMIT_MIN)} and ${String(LIMIT_MAX)}.`,
  });
  return DEFAULT_LIMIT;
}

/**
 * Parse the console URL search parameters into a canonical query state.
 *
 * Invalid values are reported as issues and are not forwarded; unknown
 * parameters and any `cursor` in the URL are removed. The caller must not
 * request data while `isValid` is false.
 */
export function parseEventQuery(params: URLSearchParams): ParsedEventQuery {
  const filters: EventFilters = {};
  const issues: EventQueryIssue[] = [];
  const removedParameters: string[] = [];

  for (const name of new Set(params.keys())) {
    if (!SUPPORTED_PARAMETERS.has(name)) removedParameters.push(name);
  }

  for (const name of EVENT_FILTER_PARAM_NAMES) {
    const value = params.get(name);
    if (value === null || value === '') continue;
    const message = FILTER_VALIDATORS[name](value);
    if (message !== null) {
      issues.push({ parameter: name, message });
      continue;
    }
    Object.assign(filters, { [name]: value });
  }

  const order = parseOrder(params, issues);
  const limit = parseLimit(params, issues);

  const cursorInUrl = params.has('cursor');
  if (cursorInUrl) removedParameters.push('cursor');

  const ranges: ReadonlyArray<
    readonly [EventFilterName, EventFilterName, string]
  > = [
    ['from', 'to', 'occurred-time'],
    ['receivedFrom', 'receivedTo', 'received-time'],
  ];
  for (const [lower, upper, label] of ranges) {
    const lowerValue = filters[lower];
    const upperValue = filters[upper];
    if (
      lowerValue !== undefined &&
      upperValue !== undefined &&
      Date.parse(lowerValue) > Date.parse(upperValue)
    ) {
      issues.push({
        parameter: upper,
        message: `The ${label} range lower bound must not be after its upper bound.`,
      });
    }
  }

  return {
    state: { filters, order, limit },
    issues,
    removedParameters,
    cursorInUrl,
    isValid: issues.length === 0,
  };
}

/**
 * Serialize the canonical shareable query state. It never emits `cursor`
 * (history-state only), unknown parameters, empty filter values or the default
 * page size/ordering, so an unmodified explorer URL stays `/events` while the
 * request still uses `limit=50` and `occurredAt.desc`.
 */
export function serializeEventQuery(state: EventQueryState): URLSearchParams {
  const params = new URLSearchParams();
  for (const name of EVENT_FILTER_PARAM_NAMES) {
    const value = state.filters[name];
    if (value !== undefined && value !== '') params.set(name, value);
  }
  if (state.order !== DEFAULT_EVENT_ORDER) params.set('order', state.order);
  if (state.limit !== DEFAULT_LIMIT) params.set('limit', String(state.limit));
  return params;
}

/** True when a validated limit is one of the UI presets. */
export function isPresetLimit(limit: number): boolean {
  return (EVENT_LIMIT_PRESETS as readonly number[]).includes(limit);
}

/** Build the API parameter object; the cursor is added only when supplied. */
export function toListEventsParams(
  state: EventQueryState,
  cursor: string | null,
): ListEventsParams {
  const params: ListEventsParams = {
    ...state.filters,
    order: state.order,
    limit: state.limit,
  };
  if (cursor !== null) params.cursor = cursor;
  return params;
}

function asHistoryRecord(
  state: unknown,
): Record<string, unknown> | null {
  return state !== null && typeof state === 'object' && !Array.isArray(state)
    ? (state as Record<string, unknown>)
    : null;
}

/**
 * Read the opaque cursor for the current canonical query from a router state
 * value. A cursor issued for a different query is ignored, so a preserved
 * router state can never leak a stale cursor into a new filter/order/limit.
 *
 * Anything other than a non-empty string within the contract length is ignored.
 */
export function readEventCursor(
  historyState: unknown,
  queryKey: string,
): string | null {
  const record = asHistoryRecord(historyState);
  if (record === null) return null;
  const value = record[EVENT_CURSOR_HISTORY_KEY];
  return typeof value === 'string' &&
    value.length >= CURSOR_MIN_LENGTH &&
    value.length <= CURSOR_MAX_LENGTH &&
    record[EVENT_CURSOR_QUERY_KEY] === queryKey
    ? value
    : null;
}

/**
 * Return a copy of a router state with the cursor set for `queryKey` (or both
 * the cursor and its query tag removed), preserving React Router's own keys.
 */
export function withEventCursor(
  historyState: unknown,
  cursor: string | null,
  queryKey: string,
): Record<string, unknown> {
  const next = { ...(asHistoryRecord(historyState) ?? {}) };
  if (cursor === null) {
    delete next[EVENT_CURSOR_HISTORY_KEY];
    delete next[EVENT_CURSOR_QUERY_KEY];
  } else {
    next[EVENT_CURSOR_HISTORY_KEY] = cursor;
    next[EVENT_CURSOR_QUERY_KEY] = queryKey;
  }
  return next;
}
