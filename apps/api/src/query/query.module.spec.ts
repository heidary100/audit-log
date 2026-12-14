import { Buffer } from 'node:buffer';
import type { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { CursorCodec } from './cursor.js';
import {
  buildBatchQueryConfig,
  buildCursorCodec,
  buildEventQueryConfig,
} from './query.module.js';
import type { ListEventsQuery } from './query-params.js';

const ACTIVE = Buffer.alloc(32, 6).toString('base64');
const PREVIOUS = Buffer.alloc(32, 7).toString('base64');

function config(values: Partial<AppEnv>): ConfigService<AppEnv, true> {
  return {
    get: (key: keyof AppEnv) => values[key],
  } as unknown as ConfigService<AppEnv, true>;
}

function query(): ListEventsQuery {
  return {
    order: 'occurredAt.desc',
    limit: 50,
    cursor: undefined,
    from: undefined,
    to: undefined,
    receivedFrom: undefined,
    receivedTo: undefined,
    category: undefined,
    action: undefined,
    outcome: undefined,
    producerId: undefined,
    sourceProduct: undefined,
    sourceEnvironment: undefined,
    actorType: undefined,
    actorId: undefined,
    entityType: undefined,
    entityId: undefined,
    batchId: undefined,
    requestId: undefined,
    correlationId: undefined,
  };
}

describe('query module configuration', () => {
  it('builds a cursor codec with active and previous keys', () => {
    const codec = buildCursorCodec(
      config({
        AUDIT_CURSOR_HMAC_KEY: ACTIVE,
        AUDIT_CURSOR_ACTIVE_KEY_ID: 'active-1',
        AUDIT_CURSOR_PREVIOUS_HMAC_KEY: PREVIOUS,
        AUDIT_CURSOR_PREVIOUS_KEY_ID: 'previous-1',
        AUDIT_CURSOR_TTL_SECONDS: 900,
      }),
    );
    expect(codec).toBeInstanceOf(CursorCodec);
    expect(
      codec.verify(
        codec.issue(query(), '2026-12-05T09:41:00.000000Z', '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c'),
        query(),
      ),
    ).toBeDefined();
  });

  it('builds an active-only codec when no previous key is configured', () => {
    const codec = buildCursorCodec(
      config({
        AUDIT_CURSOR_HMAC_KEY: ACTIVE,
        AUDIT_CURSOR_ACTIVE_KEY_ID: 'active-1',
        AUDIT_CURSOR_PREVIOUS_HMAC_KEY: undefined,
        AUDIT_CURSOR_PREVIOUS_KEY_ID: undefined,
        AUDIT_CURSOR_TTL_SECONDS: 900,
      }),
    );
    expect(codec).toBeInstanceOf(CursorCodec);
  });

  it('reads the visibility lag from configuration', () => {
    expect(
      buildEventQueryConfig(config({ INGEST_VISIBILITY_LAG_SECONDS: 30, AUDIT_READ_SCOPE: 'scoped' })),
    ).toEqual({
      visibilityLagSeconds: 30,
      requireExplicitScope: true,
    });
  });

  it('reads the batch staleness window from configuration', () => {
    expect(buildBatchQueryConfig(config({ BATCH_STALE_AFTER_SECONDS: 3600 }))).toEqual({
      staleAfterSeconds: 3600,
      requireExplicitScope: false,
    });
  });
});
