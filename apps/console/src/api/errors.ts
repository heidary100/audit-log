/** RFC 9457 problem details returned by the audit API. */
export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  instance?: string;
}

export type ApiErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'bad-request'
  | 'rate-limited'
  | 'server'
  | 'network';

export interface ApiErrorInit {
  kind: ApiErrorKind;
  message: string;
  status?: number | null;
  problem?: ProblemDetails | null;
}

/** Base error for every failed audit API request. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly problem: ProblemDetails | null;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = 'ApiError';
    this.kind = init.kind;
    this.status = init.status ?? null;
    this.problem = init.problem ?? null;
  }
}

/** 401 — missing, expired or invalid bearer token. Callers should sign in. */
export class UnauthorizedError extends ApiError {
  constructor(problem: ProblemDetails | null = null) {
    super({
      kind: 'unauthorized',
      message: problem?.detail ?? 'Your session has expired. Please sign in again.',
      status: 401,
      problem,
    });
    this.name = 'UnauthorizedError';
  }
}

/** 403 — authenticated but lacking the audit-read role. */
export class ForbiddenError extends ApiError {
  constructor(problem: ProblemDetails | null = null) {
    super({
      kind: 'forbidden',
      message:
        problem?.detail ??
        'Your account does not have the audit-read permission required for this resource.',
      status: 403,
      problem,
    });
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends ApiError {
  constructor(problem: ProblemDetails | null = null) {
    super({
      kind: 'not-found',
      message: problem?.detail ?? 'The requested audit record was not found.',
      status: 404,
      problem,
    });
    this.name = 'NotFoundError';
  }
}

export class BadRequestError extends ApiError {
  constructor(problem: ProblemDetails | null = null) {
    super({
      kind: 'bad-request',
      message: problem?.detail ?? 'The request was rejected as invalid.',
      status: 400,
      problem,
    });
    this.name = 'BadRequestError';
  }
}

/**
 * Parse an HTTP `Retry-After` delay-seconds value.
 *
 * Only a non-negative integer is accepted (RFC 9110 delay-seconds). An absent,
 * malformed, fractional, negative or unsafe value yields `null` so the shared
 * rate-limit presentation falls back to manual retry instead of inventing a
 * countdown. HTTP-date values are deliberately not converted here.
 */
export function parseRetryAfterSeconds(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!/^(0|[1-9][0-9]*)$/.test(trimmed)) return null;
  const seconds = Number(trimmed);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

export class RateLimitedError extends ApiError {
  /** Parsed `Retry-After` delay in seconds, or null when absent/unusable. */
  readonly retryAfterSeconds: number | null;

  constructor(
    problem: ProblemDetails | null = null,
    retryAfterSeconds: number | null = null,
  ) {
    super({
      kind: 'rate-limited',
      message: problem?.detail ?? 'Too many requests. Please try again shortly.',
      status: 429,
      problem,
    });
    this.name = 'RateLimitedError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The request never reached the API (network/DNS/CORS failure). */
export class NetworkError extends ApiError {
  constructor(message = 'Could not reach the audit API.') {
    super({ kind: 'network', message, status: null, problem: null });
    this.name = 'NetworkError';
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}
