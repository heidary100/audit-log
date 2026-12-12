import type { Request, Response } from 'express';

/**
 * Shared API response hardening. Applied to `/v1` responses and to API error
 * responses that may be produced before or outside the `/v1` response-header
 * middleware (early canonical-path 404s and non-`/v1` 404s).
 */
export function applyApiSecurityHeaders(response: Response): void {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * Suppress Express ETag generation for one send and restore the application
 * setting immediately. Used by the `/v1` middleware and by error responses
 * that must not advertise an ETag.
 */
export function suppressEtag(request: Request, response: Response): void {
  const originalSend = response.send.bind(response);
  response.send = ((body?: unknown) => {
    const previous = request.app.get('etag');
    request.app.set('etag', false);
    try {
      return originalSend(body as never);
    } finally {
      request.app.set('etag', previous);
    }
  }) as Response['send'];
}
