import { Prisma } from '../generated/prisma/client.js';
import { describe, expect, it, vi } from 'vitest';
import { PgQueryDatabase, PrismaQueryDatabase, sqlParts } from './sql-database.js';

describe('sqlParts', () => {
  it('renumbers tagged parameters in order', () => {
    const where = Prisma.sql`"producerId" = ${'admin-console'}`;
    const query = Prisma.sql`SELECT * FROM audit_events WHERE ${where} AND "batchId" = ${'7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c'}::uuid LIMIT ${51}`;
    expect(sqlParts(query)).toEqual({
      text:
        'SELECT * FROM audit_events WHERE "producerId" = $1 AND "batchId" = $2::uuid LIMIT $3',
      values: ['admin-console', '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c', 51],
    });
  });

  it('handles a query with no parameters', () => {
    expect(sqlParts(Prisma.sql`SELECT 1`)).toEqual({ text: 'SELECT 1', values: [] });
  });
});

describe('PrismaQueryDatabase', () => {
  it('delegates the typed fragment to $queryRaw without unsafe access', async () => {
    const queryRaw = vi.fn(async () => [{ id: 1 }]);
    const db = new PrismaQueryDatabase({ $queryRaw: queryRaw } as never);
    const query = Prisma.sql`SELECT ${1}`;
    await expect(db.query(query)).resolves.toEqual([{ id: 1 }]);
    expect(queryRaw).toHaveBeenCalledWith(query);
  });
});

describe('PgQueryDatabase', () => {
  it('executes the expanded text and ordered values through pg', async () => {
    const query = vi.fn(async () => ({ rows: [{ id: 1 }] }));
    const db = new PgQueryDatabase({ query } as never);
    await expect(db.query(Prisma.sql`SELECT ${1} AS id`)).resolves.toEqual([{ id: 1 }]);
    expect(query).toHaveBeenCalledWith('SELECT $1 AS id', [1]);
  });
});
