import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { applyApiSecurityHeaders, suppressEtag } from './security-headers.js';

describe('API security headers', () => {
  it('sets no-store, nosniff and no-referrer', () => {
    const response = { setHeader: vi.fn() } as unknown as Response;
    applyApiSecurityHeaders(response);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(response.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(response.setHeader).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer');
  });

  it('disables ETag for one send and restores the application setting', () => {
    const app = {
      get: vi.fn(() => 'weak'),
      set: vi.fn(),
    };
    const request = { app } as unknown as Request;
    const send = vi.fn(() => 'sent');
    const response = { send } as unknown as Response;

    suppressEtag(request, response);
    expect(response.send('body' as never)).toBe('sent');
    expect(send).toHaveBeenCalledWith('body');
    expect(app.set).toHaveBeenNthCalledWith(1, 'etag', false);
    expect(app.set).toHaveBeenNthCalledWith(2, 'etag', 'weak');
  });
});
