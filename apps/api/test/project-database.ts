/**
 * Guard for database-backed tests. The test suite must never contact the
 * unrelated PostgreSQL on 5432 or any non-project database: only the
 * project's Docker Compose instance (localhost/127.0.0.1, port 5433,
 * database audit_logs) is allowed.
 */
const PROJECT_HOSTS = new Set(['localhost', '127.0.0.1']);
const PROJECT_PORT = '5433';
const PROJECT_DATABASE = 'audit_logs';

export function projectDatabaseUrl(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === '') {
    return undefined;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }

  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    return undefined;
  }
  if (!PROJECT_HOSTS.has(url.hostname)) {
    return undefined;
  }
  if (url.port !== PROJECT_PORT) {
    return undefined;
  }
  if (url.pathname.replace(/^\//, '') !== PROJECT_DATABASE) {
    return undefined;
  }
  return raw;
}
