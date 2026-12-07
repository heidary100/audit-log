export interface QueryResultLike<Row> {
  readonly rows: Row[];
  readonly rowCount: number | null;
}

/**
 * Narrow database seam shared by repositories, the role bootstrap and tests.
 * `pg.Pool` and `pg.PoolClient` are structurally compatible.
 */
export interface Queryable {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResultLike<Row>>;
}
