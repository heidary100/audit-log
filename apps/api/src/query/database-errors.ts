import {
  DEPENDENCY_SQLSTATES,
  TRANSIENT_SQLSTATES,
  readDatabaseError,
} from '../persistence/database-errors.js';
import { serviceUnavailable } from '../http/problem-details.js';

/** Prisma/driver failures that mean the database dependency is unavailable. */
export const PRISMA_DEPENDENCY_CODES = new Set([
  'P1001',
  'P1002',
  'P1008',
  'P1010',
  'P1017',
  'P2021',
  'P2022',
  'P2024',
]);

/** Network-level failures surfaced by pg without a SQLSTATE. */
export const NETWORK_DEPENDENCY_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EPIPE',
]);

function errorName(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null
    ? (error as { name?: unknown }).name as string | undefined
    : undefined;
}

/**
 * Shared query-path classifier. Known pg SQLSTATEs (connection, privilege,
 * storage, transaction timeout) and Prisma/network codes map to a sanitized
 * 503 dependency response; anything else remains an unexpected 500.
 */
export function isQueryDatabaseUnavailable(error: unknown): boolean {
  const info = readDatabaseError(error);
  if (
    info !== undefined &&
    (DEPENDENCY_SQLSTATES.has(info.code) ||
      TRANSIENT_SQLSTATES.has(info.code) ||
      PRISMA_DEPENDENCY_CODES.has(info.code) ||
      NETWORK_DEPENDENCY_CODES.has(info.code))
  ) {
    return true;
  }
  return errorName(error) === 'PrismaClientInitializationError';
}

/** Map a query-path database failure to 503, rethrowing unknown failures. */
export function rethrowQueryDatabaseError(error: unknown): never {
  if (isQueryDatabaseUnavailable(error)) {
    throw serviceUnavailable('The audit database is unavailable.');
  }
  throw error;
}
