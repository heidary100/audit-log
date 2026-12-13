import { describe, expect, it } from 'vitest';
import {
  PRODUCTION_SILENT_CHECK_CSP,
  productionDocumentCsp,
  productionDocumentHeaders,
  productionSilentCheckHeaders,
  redactAccessLogTarget,
} from './gateway-policy.js';

const KEYCLOAK = 'https://sso.example.test';

describe('production gateway policy', () => {
  it('builds a document CSP with the configured Keycloak origin and no framing', () => {
    const csp = productionDocumentCsp(KEYCLOAK);
    expect(csp).toContain(`connect-src 'self' ${KEYCLOAK}`);
    expect(csp).toContain(`frame-src 'self' ${KEYCLOAK}`);
    expect(csp).toContain(`form-action 'self' ${KEYCLOAK}`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('returns the complete document header set', () => {
    expect(productionDocumentHeaders(KEYCLOAK)).toEqual({
      'Content-Security-Policy': productionDocumentCsp(KEYCLOAK),
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    });
  });

  it('allows only same-origin framing for the silent-check page', () => {
    expect(productionSilentCheckHeaders()).toEqual({
      'Content-Security-Policy': PRODUCTION_SILENT_CHECK_CSP,
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    });
    expect(PRODUCTION_SILENT_CHECK_CSP).toContain("frame-ancestors 'self'");
    expect(PRODUCTION_SILENT_CHECK_CSP).not.toContain('frame-ancestors \'none\'');
  });
});

describe('redactAccessLogTarget', () => {
  it('redacts query strings for console documents and login/logout returns', () => {
    expect(redactAccessLogTarget('/events?requestId=secret')).toBe('/events');
    expect(redactAccessLogTarget('/events/1111?x=1')).toBe('/events/1111');
    expect(redactAccessLogTarget('/batches?producerId=p')).toBe('/batches');
    expect(redactAccessLogTarget('/batches/p/b?x=1')).toBe('/batches/p/b');
    expect(redactAccessLogTarget('/?state=logout-secret')).toBe('/');
    expect(redactAccessLogTarget('/auth/callback?code=secret&state=s')).toBe(
      '/auth/callback',
    );
    expect(redactAccessLogTarget('/silent-check-sso.html?x=1')).toBe(
      '/silent-check-sso.html',
    );
    expect(redactAccessLogTarget('/v1/events?cursor=opaque')).toBe('/v1/events');
    expect(redactAccessLogTarget('/v1/events/id?x=1')).toBe('/v1/events/id');
    expect(redactAccessLogTarget('/events?x=1#fragment')).toBe('/events');
  });

  it('keeps asset version queries and unrelated paths untouched', () => {
    expect(redactAccessLogTarget('/assets/index-abc.js?v=1')).toBe(
      '/assets/index-abc.js?v=1',
    );
    expect(redactAccessLogTarget('/health/ready?probe=1')).toBe(
      '/health/ready?probe=1',
    );
    expect(redactAccessLogTarget('/events')).toBe('/events');
    expect(redactAccessLogTarget('/v1/producers/p/batches/b')).toBe(
      '/v1/producers/p/batches/b',
    );
  });
});
