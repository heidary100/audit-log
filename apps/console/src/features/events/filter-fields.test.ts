import { describe, expect, it } from 'vitest';
import { DEFAULT_EVENT_QUERY } from '../../lib/event-query-state.js';
import {
  buildQueryFromDraft,
  draftFromQuery,
  type FilterDraft,
} from './filter-fields.js';

const NEW_YORK = 'America/New_York';

function draftWith(
  overrides: Partial<FilterDraft['values']> = {},
): FilterDraft {
  return {
    values: {
      from: '',
      to: '',
      receivedFrom: '',
      receivedTo: '',
      category: '',
      action: '',
      outcome: '',
      producerId: '',
      sourceProduct: '',
      sourceEnvironment: '',
      actorType: '',
      actorId: '',
      entityType: '',
      entityId: '',
      batchId: '',
      requestId: '',
      correlationId: '',
      ...overrides,
    },
    order: 'occurredAt.desc',
    limit: '50',
  };
}

describe('filter-fields', () => {
  it('copies canonical filters and converts UTC timestamps to local inputs', () => {
    const draft = draftFromQuery(
      {
        filters: {
          category: 'AUTHENTICATION',
          producerId: 'admin-console-dev',
          from: '2026-03-08T06:30:00.000Z',
        },
        order: 'receivedAt.asc',
        limit: 100,
      },
      NEW_YORK,
    );

    expect(draft.values.category).toBe('AUTHENTICATION');
    expect(draft.values.producerId).toBe('admin-console-dev');
    expect(draft.values.from).toBe('2026-03-08T01:30');
    expect(draft.order).toBe('receivedAt.asc');
    expect(draft.limit).toBe('100');
  });

  it('builds a validated state and converts local times back to UTC', () => {
    const result = buildQueryFromDraft(
      {
        ...draftWith({
          from: '2026-11-01T01:30',
          category: 'AUTHENTICATION',
          producerId: 'admin-console-dev',
        }),
        limit: '37',
      },
      NEW_YORK,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.filters.from).toBe('2026-11-01T05:30:00.000Z');
    expect(result.state.filters.category).toBe('AUTHENTICATION');
    expect(result.state.filters.producerId).toBe('admin-console-dev');
    expect(result.state.limit).toBe(37);
  });

  it('returns the default state for an empty draft', () => {
    const result = buildQueryFromDraft(draftWith(), NEW_YORK);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state).toEqual(DEFAULT_EVENT_QUERY);
  });

  it('defaults an empty page-size draft to the canonical default', () => {
    const result = buildQueryFromDraft(
      { ...draftWith(), limit: '' },
      NEW_YORK,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.limit).toBe(50);
  });

  it('rejects a DST nonexistent time with a field error', () => {
    const result = buildQueryFromDraft(
      draftWith({ from: '2026-03-08T02:30' }),
      NEW_YORK,
    );
    expect(result).toEqual({
      ok: false,
      error: {
        field: 'from',
        message:
          'This local time does not exist because of the daylight-saving transition.',
      },
    });
  });

  it('rejects malformed local time input', () => {
    const result = buildQueryFromDraft(
      draftWith({ receivedTo: 'not-a-date' }),
      NEW_YORK,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.field).toBe('receivedTo');
  });

  it('rejects an invalid page size', () => {
    const result = buildQueryFromDraft(
      { ...draftWith(), limit: '201' },
      NEW_YORK,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.field).toBe('limit');
  });

  it('rejects an invalid enum through canonical parsing', () => {
    const result = buildQueryFromDraft(
      draftWith({ category: 'BOGUS' }),
      NEW_YORK,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.field).toBe('category');
  });

  it('rejects an invalid time range through canonical parsing', () => {
    const result = buildQueryFromDraft(
      draftWith({
        from: '2026-12-08T10:00',
        to: '2026-12-08T09:00',
      }),
      NEW_YORK,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.field).toBe('to');
  });
});
