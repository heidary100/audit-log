import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { applyApiSecurityHeaders } from './security-headers.js';

/**
 * Reject non-canonical pathnames before routing/guards.
 *
 * Node/Express preserve raw dot segments when a true HTTP client sends the
 * request target (for example `/v1/./events`); `fetch` may normalize them
 * client-side before they reach the server. The validator therefore checks the
 * raw pathname for dot segments, duplicate slashes, backslashes and encoded
 * characters. Query-string encoding is outside the pathname and remains valid.
 * Path-parameter values are left untouched so existing validation semantics
 * (for example 400 for a malformed/uppercase UUID) are preserved.
 */
@Injectable()
export class CanonicalPathMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    const rawPath = (request.originalUrl || request.url || '').split('?')[0] as string;
    const hasDotSegment = rawPath
      .split('/')
      .some((segment) => segment === '.' || segment === '..');

    if (
      rawPath !== '/' &&
      (rawPath.endsWith('/') ||
        rawPath.includes('%') ||
        rawPath.includes('\\') ||
        rawPath.includes('//') ||
        hasDotSegment)
    ) {
      applyApiSecurityHeaders(response);
      response.setHeader('Content-Type', 'text/plain; charset=utf-8');
      response.removeHeader('ETag');
      response.statusCode = 404;
      response.end('Not Found');
      return;
    }
    next();
  }
}
