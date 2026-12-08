import { describe, expect, it } from 'vitest';
import {
  ACTOR_TYPES,
  EVENT_ACTIONS,
  EVENT_CATEGORIES,
  EVENT_OUTCOMES,
  EVENT_ORDERINGS,
  SOURCE_ENVIRONMENTS,
} from '../api/types.js';
import {
  DEFAULT_EVENT_ORDER,
  DEFAULT_EVENT_QUERY,
  EVENT_CURSOR_HISTORY_KEY,
  EVENT_CURSOR_QUERY_KEY,
  EVENT_FILTER_PARAM_NAMES,
  EVENT_LIMIT_PRESETS,
  isPresetLimit,
  parseEventQuery,
  readEventCursor,
  serializeEventQuery,
  toListEventsParams,
  withEventCursor,
  type EventQueryState,
} from './event-query-state.js';

const ALL_FILTERS = {
  from: '2026-01-02T03:04:05Z',
  to: '2026-01-02T03:04:06Z',
  receivedFrom: '2026-01-02T03:04:07Z',
  receivedTo: '2026-01-02T03:04:08Z',
  category: 'ENTITY',
  action: 'UPDATE',
  outcome: 'SUCCESS',
  producerId: 'admin-console',
  sourceProduct: 'admin-console',
  sourceEnvironment: 'production',
  actorType: 'USER',
  actorId: 'actor-1',
  entityType: 'user',
  entityId: 'entity-1',
  batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
  requestId: 'request-1',
  correlationId: 'correlation-1',
} as const;

function search(params: Record<string, string>): URLSearchParams {
  return new URLSearchParams(params);
}

describe('event query URL state', () => {
  it('defaults to the first page with limit 50 and occurredAt.desc', () => {
    const parsed = parseEventQuery(new URLSearchParams());

    expect(parsed.state).toEqual(DEFAULT_EVENT_QUERY);
    expect(parsed.state.order).toBe(DEFAULT_EVENT_ORDER);
    expect(parsed.state.limit).toBe(50);
    expect(parsed.issues).toEqual([]);
    expect(parsed.removedParameters).toEqual([]);
    expect(parsed.cursorInUrl).toBe(false);
    expect(parsed.isValid).toBe(true);
  });

  it('parses every canonical filter, the ordering and the limit', () => {
    const parsed = parseEventQuery(
      search({
        ...ALL_FILTERS,
        order: 'receivedAt.asc',
        limit: '200',
      }),
    );

    expect(parsed.isValid).toBe(true);
    expect(parsed.state.filters).toEqual(ALL_FILTERS);
    expect(parsed.state.order).toBe('receivedAt.asc');
    expect(parsed.state.limit).toBe(200);
    expect(EVENT_FILTER_PARAM_NAMES).toHaveLength(17);
  });

  it('accepts 200, rejects 201 and falls back to the default 50', () => {
    expect(parseEventQuery(search({ limit: '200' })).state.limit).toBe(200);

    const rejected = parseEventQuery(search({ limit: '201' }));
    expect(rejected.state.limit).toBe(50);
    expect(rejected.isValid).toBe(false);
    expect(rejected.issues[0]?.parameter).toBe('limit');

    for (const limit of ['0', '1.5', '01', '-1', 'abc', '']) {
      const parsed = parseEventQuery(search({ limit }));
      expect(parsed.state.limit, limit).toBe(50);
      expect(parsed.isValid, limit).toBe(limit === '');
    }
  });

  it('accepts valid non-preset limits and identifies the presets', () => {
    const parsed = parseEventQuery(search({ limit: '37' }));
    expect(parsed.isValid).toBe(true);
    expect(parsed.state.limit).toBe(37);
    for (const preset of EVENT_LIMIT_PRESETS) {
      expect(isPresetLimit(preset)).toBe(true);
    }
    expect(isPresetLimit(37)).toBe(false);
  });

  it('matches the canonical enum values and rejects unknown values', () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ['category', EVENT_CATEGORIES],
      ['action', EVENT_ACTIONS],
      ['outcome', EVENT_OUTCOMES],
      ['sourceEnvironment', SOURCE_ENVIRONMENTS],
      ['actorType', ACTOR_TYPES],
      ['order', EVENT_ORDERINGS],
    ];

    for (const [parameter, allowed] of cases) {
      for (const value of allowed) {
        const parsed = parseEventQuery(search({ [parameter]: value }));
        expect(parsed.isValid, `${parameter}=${value}`).toBe(true);
      }
      const parsed = parseEventQuery(search({ [parameter]: 'NOT_CANONICAL' }));
      expect(parsed.isValid, parameter).toBe(false);
      expect(parsed.issues[0]?.parameter).toBe(parameter);
    }
  });

  it('removes unknown parameters and a cursor supplied in the URL', () => {
    const parsed = parseEventQuery(
      new URLSearchParams('actorIdentifier=j.doe&cursor=opaque&limit=50'),
    );

    expect(parsed.removedParameters).toEqual(['actorIdentifier', 'cursor']);
    expect(parsed.cursorInUrl).toBe(true);
    expect(parsed.state.filters).not.toHaveProperty('actorIdentifier');
    expect(parsed.isValid).toBe(true);
    expect(serializeEventQuery(parsed.state).toString()).toBe('');
  });

  it('validates identifier formats, lengths and timestamp shapes', () => {
    const invalid: Record<string, string> = {
      producerId: 'Admin Console',
      sourceProduct: 'Admin_Console',
      entityType: 'User',
      actorId: 'x'.repeat(256),
      entityId: '',
      batchId: 'not-a-uuid',
      requestId: 'x'.repeat(129),
      correlationId: '',
      from: '2026-13-40T00:00:00Z',
      to: '2026-01-02T03:04:05',
    };

    for (const [parameter, value] of Object.entries(invalid)) {
      const parsed = parseEventQuery(search({ [parameter]: value }));
      if (value === '') {
        expect(parsed.isValid, parameter).toBe(true);
      } else {
        expect(parsed.isValid, parameter).toBe(false);
        expect(parsed.issues[0]?.parameter).toBe(parameter);
      }
    }
  });

  it('validates timestamp length and pattern separately', () => {
    const tooLong = parseEventQuery(search({ from: `${'x'.repeat(41)}` }));
    expect(tooLong.isValid).toBe(false);

    const failsPattern = parseEventQuery(search({ from: '2026-01-02 03:04:05Z' }));
    expect(failsPattern.isValid).toBe(false);

    const invalidDate = parseEventQuery(search({ from: '2026-13-02T03:04:05Z' }));
    expect(invalidDate.isValid).toBe(false);
  });

  it('rejects a lower bound later than its upper bound', () => {
    const occurred = parseEventQuery(
      search({
        from: '2026-01-02T03:04:06Z',
        to: '2026-01-02T03:04:05Z',
      }),
    );
    expect(occurred.isValid).toBe(false);
    expect(occurred.issues[0]?.parameter).toBe('to');

    const received = parseEventQuery(
      search({
        receivedFrom: '2026-01-02T03:04:06Z',
        receivedTo: '2026-01-02T03:04:05Z',
      }),
    );
    expect(received.isValid).toBe(false);
    expect(received.issues[0]?.parameter).toBe('receivedTo');

    const equal = parseEventQuery(
      search({
        from: '2026-01-02T03:04:05Z',
        to: '2026-01-02T03:04:05Z',
      }),
    );
    expect(equal.isValid).toBe(true);
  });

  it('serializes the canonical shareable query without a cursor', () => {
    const state: EventQueryState = {
      filters: ALL_FILTERS,
      order: 'receivedAt.asc',
      limit: 200,
    };
    const serialized = serializeEventQuery(state);

    expect(serialized.toString()).toBe(
      'from=2026-01-02T03%3A04%3A05Z&to=2026-01-02T03%3A04%3A06Z&receivedFrom=2026-01-02T03%3A04%3A07Z&receivedTo=2026-01-02T03%3A04%3A08Z&category=ENTITY&action=UPDATE&outcome=SUCCESS&producerId=admin-console&sourceProduct=admin-console&sourceEnvironment=production&actorType=USER&actorId=actor-1&entityType=user&entityId=entity-1&batchId=0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a&requestId=request-1&correlationId=correlation-1&order=receivedAt.asc&limit=200',
    );
    expect(serialized.has('cursor')).toBe(false);
  });

  it('omits the default ordering, empty filters and unknown parameters', () => {
    const serialized = serializeEventQuery({
      filters: { actorId: '' },
      order: DEFAULT_EVENT_ORDER,
      limit: 50,
    });

    expect(serialized.toString()).toBe('');
  });

  it('builds API parameters with the cursor only when supplied', () => {
    const withoutCursor = toListEventsParams(DEFAULT_EVENT_QUERY, null);
    expect(withoutCursor).toEqual({
      order: DEFAULT_EVENT_ORDER,
      limit: 50,
    });
    expect('cursor' in withoutCursor).toBe(false);

    const withCursor = toListEventsParams(DEFAULT_EVENT_QUERY, 'opaque-cursor');
    expect(withCursor.cursor).toBe('opaque-cursor');
  });
});

describe('event cursor router state', () => {
  const query = 'category=ENTITY&limit=25';

  it('reads and writes only a valid cursor for its query, preserving other keys', () => {
    const state = withEventCursor({ page: 2 }, 'opaque-cursor', query);
    expect(state).toEqual({
      page: 2,
      [EVENT_CURSOR_HISTORY_KEY]: 'opaque-cursor',
      [EVENT_CURSOR_QUERY_KEY]: query,
    });
    expect(readEventCursor(state, query)).toBe('opaque-cursor');

    const cleared = withEventCursor(state, null, query);
    expect(cleared).toEqual({ page: 2 });
    expect(readEventCursor(cleared, query)).toBeNull();
  });

  it('ignores a cursor issued for another or an untagged query', () => {
    const other = withEventCursor(null, 'opaque-cursor', 'limit=100');
    expect(readEventCursor(other, query)).toBeNull();
    expect(
      readEventCursor({ [EVENT_CURSOR_HISTORY_KEY]: 'opaque-cursor' }, query),
    ).toBeNull();
  });

  it('ignores non-object, array, non-string and out-of-range state', () => {
    expect(readEventCursor(null, query)).toBeNull();
    expect(readEventCursor(undefined, query)).toBeNull();
    expect(readEventCursor('cursor', query)).toBeNull();
    expect(readEventCursor([], query)).toBeNull();
    expect(
      readEventCursor(
        { [EVENT_CURSOR_HISTORY_KEY]: 42, [EVENT_CURSOR_QUERY_KEY]: query },
        query,
      ),
    ).toBeNull();
    expect(
      readEventCursor(
        { [EVENT_CURSOR_HISTORY_KEY]: '', [EVENT_CURSOR_QUERY_KEY]: query },
        query,
      ),
    ).toBeNull();
    expect(
      readEventCursor(
        {
          [EVENT_CURSOR_HISTORY_KEY]: 'x'.repeat(513),
          [EVENT_CURSOR_QUERY_KEY]: query,
        },
        query,
      ),
    ).toBeNull();
  });

  it('starts from an empty object when the router state is absent', () => {
    expect(withEventCursor(null, 'cursor', query)).toEqual({
      [EVENT_CURSOR_HISTORY_KEY]: 'cursor',
      [EVENT_CURSOR_QUERY_KEY]: query,
    });
  });
});
