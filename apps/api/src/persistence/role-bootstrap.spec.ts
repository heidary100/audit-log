import { describe, expect, it } from 'vitest';
import type { Queryable, QueryResultLike } from './queryable.js';
import {
  APPLICATION_ROLE,
  MIGRATION_ROLE,
  assertRoleBootstrapAllowed,
  parseRoleUrl,
  runRoleBootstrap,
} from './role-bootstrap.js';

interface Call {
  text: string;
  values?: unknown[];
}

function fakeDatabase(options: {
  existing?: Set<string>;
  emptyRoleRows?: boolean;
  emptyFormattedRows?: boolean;
  emptyGrantRows?: boolean;
  serverVersionNum?: number | null;
} = {}): { db: Queryable; calls: Call[] } {
  const calls: Call[] = [];
  const existing = options.existing ?? new Set<string>();

  const db: Queryable = {
    async query<Row>(text: string, values?: unknown[]): Promise<QueryResultLike<Row>> {
      calls.push(values === undefined ? { text } : { text, values });
      if (text.includes('server_version_num')) {
        return {
          rows:
            options.serverVersionNum === null
              ? []
              : ([{ server_version_num: options.serverVersionNum ?? 170_000 }] as Row[]),
          rowCount: options.serverVersionNum === null ? 0 : 1,
        };
      }
      if (text.includes('SELECT EXISTS')) {
        const role = values?.[0] as string;
        return {
          rows: options.emptyRoleRows ? [] : ([{ exists: existing.has(role) }] as Row[]),
          rowCount: 1,
        };
      }
      if (text.includes('SELECT format(')) {
        const empty = text.includes('current_database()')
          ? options.emptyGrantRows
          : options.emptyFormattedRows;
        return {
          rows: empty ? [] : ([{ sql: 'formatted-sql' }] as Row[]),
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  return { db, calls };
}

const config = {
  nodeEnv: 'development' as const,
  grantCreatedb: true,
  migrationRole: { username: MIGRATION_ROLE, password: 'migrator-password' },
  applicationRole: { username: APPLICATION_ROLE, password: 'app-password' },
  transactionTimeoutMs: 25_000,
};

describe('parseRoleUrl', () => {
  it('parses and decodes the exact role URL', () => {
    expect(
      parseRoleUrl(
        'postgresql://audit_migrator:p%40ss%20word@127.0.0.1:5433/audit_logs',
        MIGRATION_ROLE,
      ),
    ).toEqual({ username: MIGRATION_ROLE, password: 'p@ss word' });
  });

  it('accepts the postgres: alias', () => {
    expect(
      parseRoleUrl('postgres://audit_app:secret@localhost/audit_logs', APPLICATION_ROLE),
    ).toEqual({ username: APPLICATION_ROLE, password: 'secret' });
  });

  it.each([
    ['a malformed URL', 'not a url', /must be a valid URL/],
    ['a non-PostgreSQL protocol', 'mysql://audit_app:p@host/db', /must use one of/],
    ['a different username', 'postgresql://audit:p@host/db', /exactly audit_app/],
    ['a missing password', 'postgresql://audit_app@host/db', /must include a password/],
  ])('rejects %s', (_label, raw, expected) => {
    expect(() => parseRoleUrl(raw, APPLICATION_ROLE)).toThrow(expected);
  });
});

describe('assertRoleBootstrapAllowed', () => {
  it('allows development CREATEDB and production without it', () => {
    expect(() => assertRoleBootstrapAllowed('development', true)).not.toThrow();
    expect(() => assertRoleBootstrapAllowed('production', false)).not.toThrow();
  });

  it('refuses the development CREATEDB privilege in production', () => {
    expect(() => assertRoleBootstrapAllowed('production', true)).toThrow(
      /Refusing to grant the development CREATEDB privilege/,
    );
  });
});

describe('runRoleBootstrap', () => {
  it('creates both roles and grants least privilege', async () => {
    const { db, calls } = fakeDatabase();
    const result = await runRoleBootstrap(db, config);

    expect(result).toEqual({ created: [MIGRATION_ROLE, APPLICATION_ROLE], updated: [] });
    expect(calls.some((call) => call.text === 'formatted-sql')).toBe(true);
    const formattedTemplates = calls
      .filter((call) => Array.isArray(call.values) && call.values[0] !== undefined)
      .map((call) => String(call.values?.[0]));
    expect(formattedTemplates).toContain('CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
    expect(formattedTemplates).toContain('CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
    expect(formattedTemplates).toContain('GRANT USAGE, CREATE ON SCHEMA public TO %I');
    expect(formattedTemplates).toContain('GRANT USAGE ON SCHEMA public TO %I');
    expect(formattedTemplates).toContain('REVOKE CREATE ON SCHEMA public FROM %I');
    expect(formattedTemplates).toContain('GRANT CONNECT, CREATE ON DATABASE %I TO %I');
    expect(formattedTemplates).toContain('GRANT CONNECT ON DATABASE %I TO %I');
    expect(formattedTemplates).toContain('ALTER ROLE %I SET transaction_timeout = %L');
    expect(
      calls.some((call) => {
        const formatted = call.values?.[1];
        return (
          call.values?.[0] === 'ALTER ROLE %I SET transaction_timeout = %L' &&
          Array.isArray(formatted) &&
          formatted[1] === '25000ms'
        );
      }),
    ).toBe(true);
  });

  it('omits the transaction_timeout setting when no bound is supplied', async () => {
    const { db, calls } = fakeDatabase();
    const withoutTimeout = {
      nodeEnv: config.nodeEnv,
      grantCreatedb: config.grantCreatedb,
      migrationRole: config.migrationRole,
      applicationRole: config.applicationRole,
    };
    await runRoleBootstrap(db, withoutTimeout);
    const templates = calls
      .filter((call) => Array.isArray(call.values) && call.values[0] !== undefined)
      .map((call) => String(call.values?.[0]));
    expect(templates).not.toContain('ALTER ROLE %I SET transaction_timeout = %L');
  });

  it('sets statement_timeout and idle_in_transaction_session_timeout on PostgreSQL 16', async () => {
    const { db, calls } = fakeDatabase({ serverVersionNum: 160_004 });
    await runRoleBootstrap(db, config);
    const templates = calls
      .filter((call) => Array.isArray(call.values) && call.values[0] !== undefined)
      .map((call) => String(call.values?.[0]));
    expect(templates).not.toContain('ALTER ROLE %I SET transaction_timeout = %L');
    expect(templates).toContain('ALTER ROLE %I SET statement_timeout = %L');
    expect(templates).toContain('ALTER ROLE %I SET idle_in_transaction_session_timeout = %L');
  });

  it('defaults to transaction_timeout when server_version_num row is absent', async () => {
    const { db, calls } = fakeDatabase({ serverVersionNum: null });
    await runRoleBootstrap(db, config);
    const templates = calls
      .filter((call) => Array.isArray(call.values) && call.values[0] !== undefined)
      .map((call) => String(call.values?.[0]));
    expect(templates).toContain('ALTER ROLE %I SET transaction_timeout = %L');
  });

  it('updates existing roles and omits CREATEDB in production', async () => {
    const { db, calls } = fakeDatabase({
      existing: new Set([MIGRATION_ROLE, APPLICATION_ROLE]),
    });
    const result = await runRoleBootstrap(db, {
      ...config,
      nodeEnv: 'production',
      grantCreatedb: false,
    });

    expect(result).toEqual({ created: [], updated: [MIGRATION_ROLE, APPLICATION_ROLE] });
    const templates = calls
      .filter((call) => Array.isArray(call.values) && call.values[0] !== undefined)
      .map((call) => String(call.values?.[0]));
    expect(templates).toContain('ALTER ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
  });

  it('creates a role when the existence query returns no row', async () => {
    const { db } = fakeDatabase({ emptyRoleRows: true });
    const result = await runRoleBootstrap(db, config);
    expect(result.created).toEqual([MIGRATION_ROLE, APPLICATION_ROLE]);
  });

  it('refuses production CREATEDB before touching the database', async () => {
    const { db, calls } = fakeDatabase();
    await expect(
      runRoleBootstrap(db, { ...config, nodeEnv: 'production', grantCreatedb: true }),
    ).rejects.toThrow(/Refusing to grant/);
    expect(calls).toEqual([]);
  });

  it('fails closed when the database returns no formatted SQL', async () => {
    const { db } = fakeDatabase({ emptyFormattedRows: true });
    await expect(runRoleBootstrap(db, config)).rejects.toThrow(
      /did not return formatted role-bootstrap SQL/,
    );
  });

  it('fails closed when the database returns no GRANT DATABASE SQL', async () => {
    const { db } = fakeDatabase({ emptyGrantRows: true });
    await expect(runRoleBootstrap(db, config)).rejects.toThrow(
      /did not return formatted GRANT DATABASE SQL/,
    );
  });
});
