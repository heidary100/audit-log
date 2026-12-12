/**
 * RFC 9457 problem details for the `/v1` query API. Detail text is always a
 * fixed, sanitized string: tokens, claims, query values, SQL, stack traces and
 * stored content never reach the response. There is no 422.
 */

export interface ProblemDocument {
  readonly type: 'about:blank';
  readonly title: string;
  readonly status: number;
  readonly detail: string;
}

export const PROBLEM_TITLES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

export function titleForStatus(status: number): string {
  return PROBLEM_TITLES[status] ?? 'Error';
}

export interface ProblemOptions {
  readonly detail: string;
  readonly title?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export class ProblemDetailsException extends Error {
  readonly status: number;

  readonly title: string;

  readonly detail: string;

  readonly headers: Readonly<Record<string, string>>;

  constructor(status: number, options: ProblemOptions) {
    super(options.detail);
    this.name = 'ProblemDetailsException';
    this.status = status;
    this.title = options.title ?? titleForStatus(status);
    this.detail = options.detail;
    this.headers = options.headers ?? {};
  }
}

export function badRequest(detail: string): ProblemDetailsException {
  return new ProblemDetailsException(400, { detail });
}

export function unauthorized(
  detail = 'A valid bearer token is required.',
): ProblemDetailsException {
  return new ProblemDetailsException(401, {
    detail,
    headers: { 'WWW-Authenticate': 'Bearer' },
  });
}

export function forbidden(detail = 'The audit-read role is required.'): ProblemDetailsException {
  return new ProblemDetailsException(403, { detail });
}

export function notFound(detail = 'The requested resource was not found.'): ProblemDetailsException {
  return new ProblemDetailsException(404, { detail });
}

export function methodNotAllowed(): ProblemDetailsException {
  return new ProblemDetailsException(405, {
    detail: 'This resource supports GET only.',
    headers: { Allow: 'GET' },
  });
}

export function tooManyRequests(retryAfterSeconds: number): ProblemDetailsException {
  return new ProblemDetailsException(429, {
    detail: 'The request rate limit was exceeded.',
    headers: { 'Retry-After': String(Math.max(0, Math.ceil(retryAfterSeconds))) },
  });
}

export function serviceUnavailable(detail: string): ProblemDetailsException {
  return new ProblemDetailsException(503, { detail });
}

export function internalError(): ProblemDetailsException {
  return new ProblemDetailsException(500, {
    detail: 'An unexpected error occurred.',
  });
}

/**
 * Presentation-only check for the canonical lowercase `/v1` route family.
 * Never use this to decide whether a handler is public: authentication and
 * authorization use explicit `@Public()` metadata and are default-deny.
 */
export function isV1Path(methodPath: string | undefined): boolean {
  if (methodPath === undefined) {
    return false;
  }
  const pathname = methodPath.split('?')[0] as string;
  return pathname === '/v1' || pathname === '/v1/' || pathname.startsWith('/v1/');
}
