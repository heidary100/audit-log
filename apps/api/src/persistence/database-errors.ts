/** The only SQLSTATEs explicitly classified as message-level transient. */
export const TRANSIENT_SQLSTATES = new Set(['40001', '40P01', '57014']);

/** Connection, privilege and storage SQLSTATEs that must pause ingestion. */
export const DEPENDENCY_SQLSTATES = new Set([
  '08000',
  '08003',
  '08006',
  '53300',
  '42501',
  '57P01',
  '57P02',
  '57P03',
  '53100',
  '53200',
  '54000',
  '42P01',
  '42703',
  '25P04',
]);

export type PersistenceFailureClass = 'transient' | 'dependency_unavailable';

export interface DatabaseErrorInfo {
  readonly code: string;
  readonly constraint?: string;
}

/**
 * Read the SQLSTATE and constraint from a pg error without exposing values.
 * Any unlisted/unknown SQLSTATE is fail-closed as dependency unavailable.
 */
export function readDatabaseError(error: unknown): DatabaseErrorInfo | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string') {
    return undefined;
  }
  const constraint = (error as { constraint?: unknown }).constraint;
  if (typeof constraint === 'string') {
    return { code, constraint };
  }
  return { code };
}

export function classifySqlState(code: string | undefined): PersistenceFailureClass {
  if (code !== undefined && TRANSIENT_SQLSTATES.has(code)) {
    return 'transient';
  }
  return 'dependency_unavailable';
}
