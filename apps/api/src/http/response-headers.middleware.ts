import { Injectable, type NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import type { AppEnv } from '../config/env.validation.js';
import { isV1Path } from './problem-details.js';

export const HSTS_VALUE = 'max-age=31536000; includeSubDomains';

/**
 * `/v1` response hardening plus `ENABLE_HSTS`-gated host-wide HSTS.
 *
 * ETag is disabled only for the `/v1` response, by temporarily turning off
 * Express's ETag generation for that send and restoring it immediately; the
 * operational `/health` and `/metrics` responses keep their normal behavior.
 * HSTS is emitted only for a direct HTTPS request (`request.secure`) and never
 * on development HTTP. No trusted-proxy decision exists, so client-supplied
 * forwarding headers are not trusted; a TLS-terminating proxy must own HSTS
 * or the API must be configured with an approved trusted-proxy setting in a
 * future change.
 */
@Injectable()
export class ResponseHeadersMiddleware implements NestMiddleware {
  private readonly hstsEnabled: boolean;

  constructor(config: ConfigService<AppEnv, true>) {
    this.hstsEnabled = config.get('ENABLE_HSTS', { infer: true });
  }

  use(request: Request, response: Response, next: NextFunction): void {
    if (isV1Path(request.path ?? request.originalUrl)) {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Referrer-Policy', 'no-referrer');
      this.suppressEtag(request, response);
    }
    if (this.hstsEnabled && request.secure) {
      response.setHeader('Strict-Transport-Security', HSTS_VALUE);
    }
    next();
  }

  private suppressEtag(request: Request, response: Response): void {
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
}
