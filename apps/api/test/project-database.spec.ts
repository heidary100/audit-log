import { describe, expect, it } from 'vitest';
import { projectDatabaseUrl } from './project-database.js';

describe('projectDatabaseUrl', () => {
  it.each([undefined, ''])('rejects a missing value (%s)', (raw) => {
    expect(projectDatabaseUrl(raw)).toBeUndefined();
  });

  it('rejects a malformed URL', () => {
    expect(projectDatabaseUrl('not a url')).toBeUndefined();
  });

  it('rejects a non-PostgreSQL URL', () => {
    expect(projectDatabaseUrl('mysql://audit:audit@127.0.0.1:5433/audit_logs')).toBeUndefined();
  });

  it.each(['db.example.com', '192.0.2.10'])('rejects a non-loopback host (%s)', (host) => {
    expect(projectDatabaseUrl(`postgresql://audit:audit@${host}:5433/audit_logs`)).toBeUndefined();
  });

  it('rejects the unrelated PostgreSQL port 5432', () => {
    expect(projectDatabaseUrl('postgresql://audit:audit@127.0.0.1:5432/audit_logs')).toBeUndefined();
  });

  it('rejects a different database on the project port', () => {
    expect(projectDatabaseUrl('postgresql://audit:audit@127.0.0.1:5433/other')).toBeUndefined();
  });

  it.each([
    'postgresql://audit:audit@127.0.0.1:5433/audit_logs',
    'postgres://audit:audit@localhost:5433/audit_logs?schema=public',
  ])('accepts the project database URL %s', (raw) => {
    expect(projectDatabaseUrl(raw)).toBe(raw);
  });
});
