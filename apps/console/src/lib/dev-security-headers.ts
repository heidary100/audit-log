/**
 * Path-scoped development framing headers.
 *
 * The console document is never frameable. The same-origin silent-check page
 * must be frameable by the console so the OIDC silent check can run; it is the
 * only exception. These headers are intentionally minimal so Vite HMR (inline
 * scripts and the WebSocket client) keeps working. The full production CSP is
 * owned by the production gateway (task 8.5).
 */

export type FrameOptions = 'DENY' | 'SAMEORIGIN';

export interface FramingHeaders {
  'X-Frame-Options': FrameOptions;
  'Content-Security-Policy': string;
  'Cache-Control': 'no-store';
  'Referrer-Policy': 'no-referrer';
  'X-Content-Type-Options': 'nosniff';
}

export interface FramingRequest {
  url?: string | undefined;
  headers: {
    accept?: string | undefined;
  };
}

export interface FramingResponse {
  setHeader(name: string, value: string): void;
  /** Optional so simple test doubles need only `setHeader`. */
  writeHead?: ((...args: never[]) => unknown) | undefined;
}

const SILENT_CHECK_PATHS = new Set([
  '/silent-check-sso.html',
  '/silent-check-sso.js',
]);

/**
 * Return the framing headers for a development request, or `null` when the
 * response is neither the console document nor a silent-check asset.
 */
export function developmentFramingHeaders(
  pathname: string,
  accept: string | undefined,
): FramingHeaders | null {
  if (SILENT_CHECK_PATHS.has(pathname)) {
    return {
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': "frame-ancestors 'self'",
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    };
  }
  if (accept?.includes('text/html') === true) {
    return {
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    };
  }
  return null;
}

export function applyDevelopmentFramingHeaders(
  request: FramingRequest,
  response: FramingResponse,
  next: () => void,
): void {
  const rawUrl = request.url ?? '/';
  const queryIndex = rawUrl.indexOf('?');
  const pathname = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
  const headers = developmentFramingHeaders(pathname, request.headers.accept);
  if (headers !== null) {
    const apply = (): void => {
      for (const [name, value] of Object.entries(headers)) {
        response.setHeader(name, value);
      }
    };
    apply();
    // Vite's static middleware may overwrite Cache-Control for served files
    // (for example the silent-check HTML/JS). Re-assert the path-scoped headers
    // immediately before the response is flushed.
    if (response.writeHead !== undefined) {
      const original = response.writeHead.bind(response);
      response.writeHead = ((...args: never[]) => {
        apply();
        return original(...args);
      }) as FramingResponse['writeHead'];
    }
  }
  next();
}
