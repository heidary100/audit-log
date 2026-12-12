/**
 * Guard for database-backed tests. The test suite must never contact the
 * unrelated PostgreSQL on 5432 or any non-project database: only the
 * project's Docker Compose instance (localhost/127.0.0.1, port 5433,
 * database audit_logs) is allowed.
 */
const PROJECT_HOSTS = new Set(['localhost', '127.0.0.1']);
const PROJECT_PORT = '5433';
const PROJECT_DATABASE = 'audit_logs';

// Explicitly gated isolated integration stack (disposable docker network).
// It accepts only the exact service DNS name, port and database of the
// `audit-m5-it` stack; any other host/port/database is rejected by the
// default project guard below.
const ISOLATED_HOST = 'postgres';
const ISOLATED_PORT = '5432';
const ISOLATED_DATABASE = 'audit_logs_test';

// Host-side isolated mode: only the published loopback port of the disposable
// `audit-m5-it` PostgreSQL. Never the shared 5433/audit_logs instance.
const ISOLATED_HOST_MODE_HOST = '127.0.0.1';
const ISOLATED_HOST_MODE_PORT = '15433';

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
  const isolated = process.env['INTEGRATION_ISOLATED_STACK'];
  if (isolated === '1') {
    if (url.hostname !== ISOLATED_HOST) {
      return undefined;
    }
    if (url.port !== ISOLATED_PORT) {
      return undefined;
    }
    if (url.pathname.replace(/^\//, '') !== ISOLATED_DATABASE) {
      return undefined;
    }
    return raw;
  }
  if (isolated === 'host') {
    if (url.hostname !== ISOLATED_HOST_MODE_HOST) {
      return undefined;
    }
    if (url.port !== ISOLATED_HOST_MODE_PORT) {
      return undefined;
    }
    if (url.pathname.replace(/^\//, '') !== ISOLATED_DATABASE) {
      return undefined;
    }
    return raw;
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
