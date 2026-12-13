import {
  ACTOR_TYPES,
  DEFAULT_LIMIT,
  EVENT_ACTIONS,
  EVENT_CATEGORIES,
  EVENT_ORDERINGS,
  EVENT_OUTCOMES,
  SOURCE_ENVIRONMENTS,
  type EventOrdering,
} from '../../api/types.js';
import {
  DEFAULT_EVENT_ORDER,
  EVENT_FILTER_PARAM_NAMES,
  EVENT_LIMIT_PRESETS,
  parseEventQuery,
  serializeEventQuery,
  type EventFilterName,
  type EventFilters,
  type EventQueryState,
} from '../../lib/event-query-state.js';
import {
  localDateTimeToUtc,
  toDateTimeLocalValue,
} from '../../lib/date-time.js';
import type { TranslationKey } from '../../i18n/dictionaries/en.js';

export const FILTER_LABEL_KEYS: Record<EventFilterName, TranslationKey> = {
  from: 'filters.field.from',
  to: 'filters.field.to',
  receivedFrom: 'filters.field.receivedFrom',
  receivedTo: 'filters.field.receivedTo',
  category: 'filters.field.category',
  action: 'filters.field.action',
  outcome: 'filters.field.outcome',
  producerId: 'filters.field.producerId',
  sourceProduct: 'filters.field.sourceProduct',
  sourceEnvironment: 'filters.field.sourceEnvironment',
  actorType: 'filters.field.actorType',
  actorId: 'filters.field.actorId',
  entityType: 'filters.field.entityType',
  entityId: 'filters.field.entityId',
  batchId: 'filters.field.batchId',
  requestId: 'filters.field.requestId',
  correlationId: 'filters.field.correlationId',
};

export const FILTER_PLACEHOLDER_KEYS: Partial<
  Record<EventFilterName, TranslationKey>
> = {
  producerId: 'filters.placeholder.producerId',
  sourceProduct: 'filters.placeholder.sourceProduct',
  actorId: 'filters.placeholder.actorId',
  entityType: 'filters.placeholder.entityType',
  entityId: 'filters.placeholder.entityId',
  batchId: 'filters.placeholder.batchId',
  requestId: 'filters.placeholder.requestId',
  correlationId: 'filters.placeholder.correlationId',
};

export const FILTER_ENUM_OPTIONS: Partial<
  Record<EventFilterName, readonly string[]>
> = {
  category: EVENT_CATEGORIES,
  action: EVENT_ACTIONS,
  outcome: EVENT_OUTCOMES,
  sourceEnvironment: SOURCE_ENVIRONMENTS,
  actorType: ACTOR_TYPES,
};

export const FILTER_ORDER_OPTIONS = EVENT_ORDERINGS;
export const FILTER_LIMIT_PRESETS = EVENT_LIMIT_PRESETS;
export const FILTER_DEFAULT_LIMIT = DEFAULT_LIMIT;
export const FILTER_DEFAULT_ORDER = DEFAULT_EVENT_ORDER;

export interface FilterDraft {
  readonly values: Record<EventFilterName, string>;
  readonly order: EventOrdering;
  readonly limit: string;
}

export interface FilterBuildError {
  readonly field: EventFilterName | 'order' | 'limit' | 'form';
  readonly message: string;
}

export interface FilterErrorMessages {
  readonly dstNonexistent: string;
  readonly invalidLocalDateTime: string;
  readonly invalidLimit: string;
}

/** English defaults keep the library independent from the React language context. */
export const ENGLISH_FILTER_ERRORS: FilterErrorMessages = {
  dstNonexistent:
    'This local time does not exist because of the daylight-saving transition.',
  invalidLocalDateTime: 'Enter a valid local date and time.',
  invalidLimit: 'Page size must be an integer between 1 and 200.',
};

export type FilterBuildResult =
  | { readonly ok: true; readonly state: EventQueryState }
  | { readonly ok: false; readonly error: FilterBuildError };

function emptyValues(): Record<EventFilterName, string> {
  return Object.fromEntries(
    EVENT_FILTER_PARAM_NAMES.map((name) => [name, '']),
  ) as Record<EventFilterName, string>;
}

/** Build an editable draft from canonical URL state. */
export function draftFromQuery(
  query: EventQueryState,
  timeZone: string,
): FilterDraft {
  const values = emptyValues();
  for (const name of EVENT_FILTER_PARAM_NAMES) {
    const value = query.filters[name];
    if (value === undefined) continue;
    if (
      name === 'from' ||
      name === 'to' ||
      name === 'receivedFrom' ||
      name === 'receivedTo'
    ) {
      values[name] = toDateTimeLocalValue(value, timeZone);
    } else {
      values[name] = value;
    }
  }
  return {
    values,
    order: query.order,
    limit: String(query.limit),
  };
}

function filterError(
  field: EventFilterName | 'order' | 'limit' | 'form',
  message: string,
): FilterBuildResult {
  return { ok: false, error: { field, message } };
}

/** Convert a draft into a validated canonical query state. */
export function buildQueryFromDraft(
  draft: FilterDraft,
  timeZone: string,
  messages: FilterErrorMessages = ENGLISH_FILTER_ERRORS,
): FilterBuildResult {
  const filters: Record<string, string | undefined> = {};
  for (const name of EVENT_FILTER_PARAM_NAMES) {
    const raw = draft.values[name].trim();
    if (raw.length === 0) continue;
    if (
      name === 'from' ||
      name === 'to' ||
      name === 'receivedFrom' ||
      name === 'receivedTo'
    ) {
      const converted = localDateTimeToUtc(raw, timeZone);
      if (!converted.ok) {
        return filterError(
          name,
          converted.reason === 'nonexistent'
            ? messages.dstNonexistent
            : messages.invalidLocalDateTime,
        );
      }
      filters[name] = converted.utc;
    } else {
      filters[name] = raw;
    }
  }

  const rawLimit = draft.limit.trim();
  const limit = rawLimit === '' ? DEFAULT_LIMIT : Number(rawLimit);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 200
  ) {
    return filterError(
      'limit',
      messages.invalidLimit,
    );
  }

  const state: EventQueryState = {
    filters: filters as EventFilters,
    order: draft.order,
    limit,
  };
  const parsed = parseEventQuery(serializeEventQuery(state));
  if (!parsed.isValid) {
    // A failed canonical parse always reports at least one issue.
    const issue = parsed.issues[0]!;
    return filterError(
      issue.parameter as FilterBuildError['field'],
      issue.message,
    );
  }
  return { ok: true, state: parsed.state };
}
