import { describe, expect, it } from 'vitest';
import { selectPrismaDatasourceUrl } from './prisma-url.js';

const migrationUrl = 'postgresql://audit_migrator:p@127.0.0.1:5433/audit_logs';
const runtimeUrl = 'postgresql://audit_app:p@127.0.0.1:5433/audit_logs';

describe('selectPrismaDatasourceUrl', () => {
  it('requires DATABASE_MIGRATION_URL for migrate and db commands without fallback', () => {
    expect(() => selectPrismaDatasourceUrl(['migrate', 'deploy'], { DATABASE_URL: runtimeUrl })).toThrow(
      /DATABASE_MIGRATION_URL is required/,
    );
    expect(() => selectPrismaDatasourceUrl(['db', 'pull'], {})).toThrow(
      /DATABASE_MIGRATION_URL is required/,
    );
  });

  it('uses DATABASE_MIGRATION_URL for migration commands', () => {
    expect(
      selectPrismaDatasourceUrl(['migrate', 'deploy'], {
        DATABASE_MIGRATION_URL: migrationUrl,
        DATABASE_URL: runtimeUrl,
      }),
    ).toBe(migrationUrl);
  });

  it('prefers DATABASE_MIGRATION_URL for schema-only commands when present', () => {
    expect(
      selectPrismaDatasourceUrl(['generate'], {
        DATABASE_MIGRATION_URL: migrationUrl,
        DATABASE_URL: runtimeUrl,
      }),
    ).toBe(migrationUrl);
  });

  it('falls back to DATABASE_URL only for non-migration commands', () => {
    expect(selectPrismaDatasourceUrl(['generate'], { DATABASE_URL: runtimeUrl })).toBe(runtimeUrl);
  });

  it('fails clearly when no URL is available', () => {
    expect(() => selectPrismaDatasourceUrl(['generate'], {})).toThrow(
      /DATABASE_MIGRATION_URL or DATABASE_URL is required/,
    );
    expect(() =>
      selectPrismaDatasourceUrl(['generate'], { DATABASE_MIGRATION_URL: '', DATABASE_URL: '' }),
    ).toThrow(/required/);
  });
});
