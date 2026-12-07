import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import type { Queryable, QueryResultLike } from '../../src/persistence/queryable.js';
import type { AcceptedEventRecord } from '../../src/persistence/event-repository.js';
import { projectDatabaseUrl } from '../project-database.js';

export const appUrl = projectDatabaseUrl(process.env['DATABASE_URL']);
export const migrationUrl = projectDatabaseUrl(process.env['DATABASE_MIGRATION_URL']);
export const bootstrapUrl = projectDatabaseUrl(process.env['DATABASE_BOOTSTRAP_URL']);
export const integrationEnabled =
  process.env['RUN_INTEGRATION'] === '1' && appUrl !== undefined && migrationUrl !== undefined;

export function appPool(): Pool {
  return new Pool({ connectionString: appUrl as string, max: 4 });
}

export function migrationPool(): Pool {
  return new Pool({ connectionString: migrationUrl as string, max: 2 });
}

/** Structural adapter so pg.Pool satisfies the repository Queryable seam. */
export function queryable(pool: Pool | PoolClient): Queryable {
  return {
    query<Row = Record<string, unknown>>(
      text: string,
      values?: unknown[],
    ): Promise<QueryResultLike<Row>> {
      return pool.query(text, values) as unknown as Promise<QueryResultLike<Row>>;
    },
  };
}

export function uuid(): string {
  return randomUUID();
}

export function makeEventRecord(overrides: Partial<AcceptedEventRecord> = {}): AcceptedEventRecord {
  const eventId = overrides.eventId ?? uuid();
  return {
    eventId,
    producerId: 'admin-console-dev',
    contentHash: Buffer.alloc(32, 1),
    schemaVersion: '1.0',
    event: { eventId, schemaVersion: '1.0' },
    redactedPaths: [],
    occurredAt: '2026-12-05T09:41:00.000000Z',
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'SUCCESS',
    sourceProduct: 'admin-console',
    sourceEnvironment: 'development',
    actorType: 'USER',
    actorId: 'user-1',
    actorIdentifier: 'j.doe',
    entityType: 'user',
    entityId: 'entity-1',
    requestId: 'req-1',
    correlationId: 'corr-1',
    batchId: null,
    batchSequence: null,
    batchTotal: null,
    ...overrides,
  };
}

export function bodyOf(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), 'utf8');
}

export async function expectSqlState(action: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await action();
    throw new Error(`Expected SQLSTATE ${code}`);
  } catch (error) {
    const actual = (error as { code?: string }).code;
    if (actual !== code) {
      throw new Error(`Expected SQLSTATE ${code}, got ${String(actual)}: ${String(error)}`);
    }
  }
}
