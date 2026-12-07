/**
 * Select the Prisma CLI datasource URL. Migration commands must use
 * DATABASE_MIGRATION_URL and never fall back to the runtime URL. `generate`
 * and other schema-only commands may use the migration URL when present,
 * otherwise the runtime URL (Prisma 7 requires a datasource URL to generate).
 */
export function selectPrismaDatasourceUrl(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
): string {
  const migrationCommand = argv.some((argument) => argument === 'migrate' || argument === 'db');
  const migrationUrl = env['DATABASE_MIGRATION_URL'];
  const runtimeUrl = env['DATABASE_URL'];

  if (migrationCommand) {
    if (migrationUrl === undefined || migrationUrl === '') {
      throw new Error(
        'DATABASE_MIGRATION_URL is required for Prisma migration commands; the runtime DATABASE_URL is never used as a fallback',
      );
    }
    return migrationUrl;
  }

  if (migrationUrl !== undefined && migrationUrl !== '') {
    return migrationUrl;
  }
  if (runtimeUrl === undefined || runtimeUrl === '') {
    throw new Error('DATABASE_MIGRATION_URL or DATABASE_URL is required for Prisma CLI commands');
  }
  return runtimeUrl;
}
