import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RejectionBudgetService } from '../../src/rejection/budget-service.js';
import { buildRejectionDraft, type RejectionSource } from '../../src/rejection/rejection-builder.js';
import { persistRejection } from '../../src/rejection/rejection-store.js';
import type { RejectionStoreOutcome } from '../../src/rejection/rejection-store.js';
import {
  appPool,
  bodyOf,
  integrationEnabled,
  queryable,
  uuid,
} from './helpers.js';

describe.skipIf(!integrationEnabled)('rejection persistence against the project PostgreSQL', () => {
  let app: Pool;

  beforeAll(() => {
    app = appPool();
  });

  afterAll(async () => {
    await app.end();
  });

  function budget(maxRows = 100): RejectionBudgetService {
    return new RejectionBudgetService(
      {
        maxRows,
        maxBytes: 10_000_000,
        writeRatePerSecond: 10,
        alertRatio: 0.8,
        reseedIntervalSeconds: 60,
      },
      { now: () => Date.now() },
    );
  }

  function source(overrides: Partial<RejectionSource> = {}): RejectionSource {
    const eventId = uuid();
    const batchId = uuid();
    const parsed = {
      eventId,
      batch: { batchId, sequence: 0, total: 2 },
      actor: { type: 'UNRESOLVED', identifier: 'typed-password' },
      password: 'secret',
    };
    return {
      reason: 'SCHEMA_VIOLATION',
      rawBody: bodyOf(parsed),
      parsed,
      brokerUserId: 'audit-producer-dev',
      amqpMessageId: `msg-${uuid()}`,
      producerId: 'admin-console-dev',
      ...overrides,
    };
  }

  async function rowByKey(rejectionKey: Buffer) {
    const result = await app.query(
      `SELECT "reason", "eventId", "batchId", "redactedPayload", "bodySha256",
              "bodySize", "rejectionKey"
       FROM ingestion_rejections WHERE "rejectionKey" = $1`,
      [rejectionKey],
    );
    return result.rows[0] as
      | {
          reason: string;
          eventId: string | null;
          batchId: string | null;
          redactedPayload: unknown;
          bodySha256: Buffer;
          bodySize: number;
          rejectionKey: Buffer;
        }
      | undefined;
  }

  it('stores a masked parseable rejection with canonical batch identity', async () => {
    const rejectionSource = source();
    const draft = buildRejectionDraft(rejectionSource);
    const outcome = await persistRejection(queryable(app), budget(), rejectionSource);

    expect(outcome.class).toBe('stored');
    const row = await rowByKey(draft.rejectionKey);
    expect(row?.reason).toBe('SCHEMA_VIOLATION');
    expect(row?.eventId).toBe(
      (rejectionSource.parsed as { eventId: string }).eventId,
    );
    expect(row?.batchId).toBe(
      (rejectionSource.parsed as { batch: { batchId: string } }).batch.batchId,
    );
    expect(row?.redactedPayload).toEqual({
      eventId: (rejectionSource.parsed as { eventId: string }).eventId,
      batch: {
        batchId: (rejectionSource.parsed as { batch: { batchId: string } }).batch.batchId,
        sequence: 0,
        total: 2,
      },
      actor: { type: 'UNRESOLVED', identifier: '[REDACTED]' },
      password: '[REDACTED]',
    });
    expect(row?.redactedPayload).not.toEqual(
      expect.objectContaining({ password: 'secret' }),
    );
    expect(JSON.stringify(row)).not.toContain('typed-password');
    expect(JSON.stringify(row)).not.toContain('secret');
    expect(row?.bodySha256).toEqual(draft.bodySha256);
    expect(row?.bodySize).toBe(rejectionSource.rawBody.byteLength);
  });

  it.each([
    ['malformed', { reason: 'MALFORMED_JSON' as const, parsed: undefined }],
    ['oversized', { reason: 'PAYLOAD_TOO_LARGE' as const, parsed: undefined }],
    ['too deep', { reason: 'NESTING_TOO_DEEP' as const, parsed: undefined }],
    ['scalar', { reason: 'SCHEMA_VIOLATION' as const, parsed: 'scalar' as const }],
  ])('stores %s rejection as hash-only', async (_label, overrides) => {
    const rejectionSource = source(overrides);
    const draft = buildRejectionDraft(rejectionSource);
    const outcome = await persistRejection(queryable(app), budget(), rejectionSource);
    expect(outcome.class).toBe('stored');

    const row = await rowByKey(draft.rejectionKey);
    expect(row?.redactedPayload).toBeNull();
    expect(row?.eventId).toBeNull();
    expect(row?.batchId).toBeNull();
    expect(row?.bodySha256).toEqual(draft.bodySha256);
  });

  it('masks an UNRESOLVED authentication identifier (R-01)', async () => {
    const parsed = {
      category: 'AUTHENTICATION',
      actor: { type: 'UNRESOLVED', identifier: 'typed-password' },
      metadata: { token: 'token-value' },
    };
    const rejectionSource = source({ parsed: parsed as never, rawBody: bodyOf(parsed) });
    const draft = buildRejectionDraft(rejectionSource);
    await persistRejection(queryable(app), budget(), rejectionSource);
    const row = await rowByKey(draft.rejectionKey);
    expect(row?.redactedPayload).toEqual({
      category: 'AUTHENTICATION',
      actor: { type: 'UNRESOLVED', identifier: '[REDACTED]' },
      metadata: { token: '[REDACTED]' },
    });
    expect(JSON.stringify(row)).not.toContain('typed-password');
  });

  it('stores one row and does not increment the budget twice for a duplicate', async () => {
    const rejectionSource = source();
    const draft = buildRejectionDraft(rejectionSource);
    const service = budget();
    const first = await persistRejection(queryable(app), service, rejectionSource);
    const second = await persistRejection(queryable(app), service, rejectionSource);

    expect(first.class).toBe('stored');
    expect(second.class).toBe('duplicate');
    expect(service.rowCount).toBe(1);

    const count = await app.query(
      'SELECT count(*)::int AS count FROM ingestion_rejections WHERE "rejectionKey" = $1',
      [draft.rejectionKey],
    );
    expect(count.rows[0]?.count).toBe(1);
  });

  it('keeps distinct message IDs distinct and collapses a missing message ID', async () => {
    const body = bodyOf({ password: 'x', run: uuid() });
    const parsed = { password: 'x' };
    const first = source({ rawBody: body, parsed, amqpMessageId: `m-${uuid()}` });
    const second = source({ rawBody: body, parsed, amqpMessageId: `m-${uuid()}` });
    await persistRejection(queryable(app), budget(), first);
    await persistRejection(queryable(app), budget(), second);
    expect(buildRejectionDraft(first).rejectionKey).not.toEqual(
      buildRejectionDraft(second).rejectionKey,
    );

    const missingA = source({
      rawBody: body,
      parsed,
      amqpMessageId: null,
      brokerUserId: 'audit-producer-dev',
    });
    const missingB = source({
      rawBody: body,
      parsed,
      amqpMessageId: null,
      brokerUserId: 'audit-producer-dev',
    });
    const a = await persistRejection(queryable(app), budget(), missingA);
    const b = await persistRejection(queryable(app), budget(), missingB);
    expect(a.class).toBe('stored');
    expect(b.class).toBe('duplicate');
  });

  it('collapses a fully unattributed fallback without inventing identity', async () => {
    const body = bodyOf({ password: 'x', run: uuid() });
    const parsed = { password: 'x' };
    const first = source({
      rawBody: body,
      parsed,
      amqpMessageId: null,
      brokerUserId: null,
      producerId: null,
    });
    const second = source({
      rawBody: body,
      parsed,
      amqpMessageId: null,
      brokerUserId: null,
      producerId: null,
    });
    await persistRejection(queryable(app), budget(), first);
    expect((await persistRejection(queryable(app), budget(), second)).class).toBe('duplicate');
  });

  it('uses one row for concurrent identical rejections', async () => {
    const rejectionSource = source();
    const secondPool = appPool();
    try {
      const outcomes = await Promise.all([
        persistRejection(queryable(app), budget(), rejectionSource),
        persistRejection(queryable(secondPool), budget(), rejectionSource),
      ]);
      expect(outcomes.map((outcome) => outcome.class).sort()).toEqual([
        'duplicate',
        'stored',
      ]);
    } finally {
      await secondPool.end();
    }
  });

  it('does not create a second row when the classification changes', async () => {
    const rejectionSource = source();
    const first = await persistRejection(queryable(app), budget(), rejectionSource);
    expect(first.class).toBe('stored');
    const changed = source({
      ...rejectionSource,
      reason: 'PRODUCT_NOT_AUTHORIZED',
    });
    expect((await persistRejection(queryable(app), budget(), changed)).class).toBe('duplicate');
    const row = await rowByKey(buildRejectionDraft(rejectionSource).rejectionKey);
    expect(row?.reason).toBe('SCHEMA_VIOLATION');
  });

  it('pauses at the hard budget and resumes only after an explicit operator raise', async () => {
    const service = budget(1);
    const first = source();
    expect((await persistRejection(queryable(app), service, first)).class).toBe('stored');
    expect(service.paused).toBe(true);

    const second = source();
    const paused: RejectionStoreOutcome = await persistRejection(
      queryable(app),
      service,
      second,
    );
    expect(paused).toEqual({
      class: 'budget_paused',
      decision: { kind: 'hard_limit', limit: 'rows' },
    });
    expect(service.rowCount).toBe(1);
    expect((await rowByKey(buildRejectionDraft(second).rejectionKey))).toBeUndefined();

    service.operatorRecover({ maxRows: 2 });
    expect(service.paused).toBe(false);
    expect((await persistRejection(queryable(app), service, second)).class).toBe('stored');
    expect(service.rowCount).toBe(2);
  });
});
