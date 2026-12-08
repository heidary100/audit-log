import { describe, expect, it, vi } from 'vitest';
import {
  applyDevelopmentFramingHeaders,
  developmentFramingHeaders,
} from './dev-security-headers.js';

describe('development framing headers', () => {
  it('denies framing for the console document and disables caching', () => {
    expect(developmentFramingHeaders('/events', 'text/html,application/xhtml+xml')).toEqual({
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('allows only the console origin to frame silent-check assets', () => {
    expect(developmentFramingHeaders('/silent-check-sso.html', undefined)).toEqual({
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': "frame-ancestors 'self'",
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    expect(developmentFramingHeaders('/silent-check-sso.js', 'text/javascript')).toEqual({
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': "frame-ancestors 'self'",
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('leaves assets, HMR and proxied API responses untouched', () => {
    expect(developmentFramingHeaders('/@vite/client', '*/*')).toBeNull();
    expect(developmentFramingHeaders('/v1/events', 'application/json')).toBeNull();
    expect(developmentFramingHeaders('/events', undefined)).toBeNull();
  });

  it('applies path-scoped headers and always continues the middleware chain', () => {
    const setHeader = vi.fn();
    const next = vi.fn();

    applyDevelopmentFramingHeaders(
      { url: '/events?filters=1', headers: { accept: 'text/html' } },
      { setHeader },
      next,
    );

    expect(setHeader).toHaveBeenCalledWith('X-Frame-Options', 'DENY');
    expect(setHeader).toHaveBeenCalledWith(
      'Content-Security-Policy',
      "frame-ancestors 'none'",
    );
    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(setHeader).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer');
    expect(setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('re-asserts headers when Vite later flushes the response', () => {
    const setHeader = vi.fn();
    const originalWriteHead = vi.fn();
    const response = {
      setHeader,
      writeHead: originalWriteHead,
    };
    const next = vi.fn();

    applyDevelopmentFramingHeaders(
      { url: '/silent-check-sso.js', headers: { accept: 'text/javascript' } },
      response,
      next,
    );
    setHeader.mockClear();
    response.writeHead(200);

    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(setHeader).toHaveBeenCalledWith('X-Frame-Options', 'SAMEORIGIN');
    expect(originalWriteHead).toHaveBeenCalledWith(200);
  });

  it('applies silent-check headers and handles a missing URL/accept', () => {
    const setHeader = vi.fn();
    const next = vi.fn();

    applyDevelopmentFramingHeaders(
      { url: '/silent-check-sso.html', headers: {} },
      { setHeader },
      next,
    );
    expect(setHeader).toHaveBeenCalledWith('X-Frame-Options', 'SAMEORIGIN');

    setHeader.mockClear();
    applyDevelopmentFramingHeaders({ headers: {} }, { setHeader }, next);
    expect(setHeader).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(2);
  });
});
