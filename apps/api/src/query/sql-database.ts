import { Prisma } from '../generated/prisma/client.js';
import type { Pool, PoolClient } from 'pg';

/**
 * Typed parameterized SQL seam for the query path. Production uses Prisma's
 * tagged `Prisma.sql` + `$queryRaw`; tests may use a pg adapter that expands
 * the same typed fragment without ever concatenating user values into SQL.
 */
export interface QueryDatabase {
  query<Row = Record<string, unknown>>(query: Prisma.Sql): Promise<Row[]>;
}

interface SqlShape {
  readonly strings: readonly string[];
  readonly values: readonly unknown[];
}

/** Convert a `Prisma.Sql` fragment to pg-style text + ordered parameters. */
export function sqlParts(query: Prisma.Sql): { text: string; values: unknown[] } {
  const { strings, values } = query as unknown as SqlShape;
  let text = strings[0] as string;
  for (let index = 0; index < values.length; index += 1) {
    text += `$${index + 1}${strings[index + 1] as string}`;
  }
  return { text, values: [...values] };
}

/** Production adapter: Prisma's typed, parameterized `$queryRaw` only. */
export class PrismaQueryDatabase implements QueryDatabase {
  constructor(private readonly prisma: { $queryRaw<T>(query: Prisma.Sql): Promise<T> }) {}

  query<Row = Record<string, unknown>>(query: Prisma.Sql): Promise<Row[]> {
    return this.prisma.$queryRaw<Row[]>(query);
  }
}

/** Test/integration adapter for a real `pg` pool or client. */
export class PgQueryDatabase implements QueryDatabase {
  constructor(private readonly pool: Pool | PoolClient) {}

  async query<Row = Record<string, unknown>>(query: Prisma.Sql): Promise<Row[]> {
    const { text, values } = sqlParts(query);
    const result = await this.pool.query(text, values);
    return result.rows as Row[];
  }
}
