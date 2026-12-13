import { describe, expect, it, vi } from 'vitest';
import {
  canonicalDevelopmentOrigin,
  redirectToCanonicalDevelopmentOrigin,
} from './development-origin.js';

describe('development origin canonicalization', () => {
  it('maps localhost to the registered 127.0.0.1 host in development', () => {
    expect(
      canonicalDevelopmentOrigin(
        'http://localhost:5174/events?limit=5#event',
        true,
      ),
    ).toBe('http://127.0.0.1:5174/events?limit=5#event');
  });

  it('leaves the canonical host and non-development builds alone', () => {
    expect(
      canonicalDevelopmentOrigin('http://127.0.0.1:5174/events', true),
    ).toBeNull();
    expect(
      canonicalDevelopmentOrigin('http://localhost:5174/events', false),
    ).toBeNull();
  });

  it('returns null for an unparseable URL', () => {
    expect(canonicalDevelopmentOrigin('not a url', true)).toBeNull();
  });

  it('performs the replace navigation only when canonicalization applies', () => {
    const location = {
      href: 'http://localhost:5174/events?limit=5',
      replace: vi.fn(),
    };

    expect(redirectToCanonicalDevelopmentOrigin(location, true)).toBe(true);
    expect(location.replace).toHaveBeenCalledWith(
      'http://127.0.0.1:5174/events?limit=5',
    );

    const canonicalLocation = {
      href: 'http://127.0.0.1:5174/',
      replace: vi.fn(),
    };
    expect(redirectToCanonicalDevelopmentOrigin(canonicalLocation, true)).toBe(
      false,
    );
    expect(canonicalLocation.replace).not.toHaveBeenCalled();
  });
});
