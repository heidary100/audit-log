import { describe, expect, it } from 'vitest';
import { MemoryAuthStorage } from '../test/auth-fakes.js';
import { bootstrapAuthTransaction } from './bootstrap.js';
import {
  AUTH_STORAGE_KEYS,
  AUTH_RECORD_TTL_MS,
  isSilentSsoSuppressed,
  writeLogoutState,
} from './storage.js';

const NOW = 1_000_000;
const ORIGIN = 'http://127.0.0.1:5174';

function makeOptions(pathnameAndSearch: string, storage = new MemoryAuthStorage()) {
  const url = new URL(pathnameAndSearch, ORIGIN);
  const history: {
    state: unknown;
    replacements: string[];
    replaceState(data: unknown, unused: string, value?: string | null): void;
  } = {
    state: { idx: 7 },
    replacements: [] as string[],
    replaceState(data: unknown, _unused: string, value?: string | null) {
      this.state = data;
      if (value !== undefined && value !== null) this.replacements.push(value);
    },
  };
  return {
    storage,
    history,
    options: {
      location: {
        origin: url.origin,
        pathname: url.pathname,
        search: url.search,
        hash: url.hash,
      },
      history,
      storage,
      now: NOW,
    },
  };
}

describe('bootstrapAuthTransaction', () => {
  it('passes through ordinary routes', () => {
    const { options } = makeOptions('/events');
    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
  });

  it('detects the exact callback path', () => {
    const { options } = makeOptions('/auth/callback');
    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'callback' });
  });

  it('normalizes a trailing slash before callback classification', () => {
    for (const path of [
      '/auth/callback/',
      '/auth/callback///',
      '/auth/callback/?code=abc&state=oidc-state',
      '/auth/callback/?response_mode=fragment',
    ]) {
      const { options } = makeOptions(path);
      expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'callback' });
    }
  });

  it('strips authorization parameters from a non-callback route', () => {
    for (const path of [
      '/events?code=abc&state=oidc-state',
      '/events?error=access_denied&error_description=nope',
      '/events#code=abc&state=oidc-state',
    ]) {
      const { options, history } = makeOptions(path);
      expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
      expect(history.replacements).toHaveLength(1);
      const stripped = history.replacements[0] ?? '';
      expect(stripped).toContain('/events');
      expect(stripped).not.toContain('code=');
      expect(stripped).not.toContain('state=');
      expect(stripped).not.toContain('error=');
    }
  });

  it('leaves ordinary non-callback routes untouched', () => {
    const { options, history } = makeOptions('/events?category=AUTHENTICATION');
    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
    expect(history.replacements).toEqual([]);
  });

  it('preserves non-authorization hash content when stripping a route', () => {
    const { options, history } = makeOptions('/events?code=abc#section');
    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
    expect(history.replacements).toEqual(['/events#section']);

    const fragment = makeOptions('/events#code=abc&keep=1');
    expect(bootstrapAuthTransaction(fragment.options)).toEqual({
      kind: 'standard',
    });
    expect(fragment.history.replacements).toEqual(['/events#keep=1']);
  });

  it('strips authorization parameters when the runtime provides no hash', () => {
    const { options, history } = makeOptions('/events?state=logout-state');
    delete (options.location as { hash?: string }).hash;
    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
    expect(history.replacements).toEqual(['/events']);
  });

  it('treats an all-slash pathname as the root', () => {
    const { options } = makeOptions('/');
    options.location = { ...options.location, pathname: '///' };
    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
  });

  it('does not throw when the URL cannot be replaced', () => {
    const { options, history } = makeOptions('/events?code=abc');
    history.replaceState = () => {
      throw new Error('replace blocked');
    };
    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
  });

  it('validates, consumes and removes a matching post-logout state', () => {
    const storage = new MemoryAuthStorage();
    writeLogoutState(storage, 'state-1', NOW);
    const { options, history } = makeOptions('/?state=state-1', storage);

    expect(bootstrapAuthTransaction(options)).toEqual({
      kind: 'post-logout',
      outcome: 'validated',
    });
    expect(history.replacements).toEqual(['/']);
    expect(history.state).toEqual({ idx: 7 });
    expect(storage.keys()).not.toContain(AUTH_STORAGE_KEYS.logoutState);
    expect(isSilentSsoSuppressed(storage)).toBe(true);
  });

  it('rejects a mismatched state but still strips it from the URL', () => {
    const storage = new MemoryAuthStorage();
    writeLogoutState(storage, 'state-1', NOW);
    const { options, history } = makeOptions('/?state=attacker', storage);

    expect(bootstrapAuthTransaction(options)).toEqual({
      kind: 'post-logout',
      outcome: 'rejected',
    });
    expect(history.replacements).toEqual(['/']);
    expect(isSilentSsoSuppressed(storage)).toBe(true);
  });

  it('forces suppression but reports a storage error when the write fails', () => {
    const storage = new MemoryAuthStorage();
    writeLogoutState(storage, 'state-1', NOW);
    storage.failWrites = true;
    const { options, history } = makeOptions('/?state=state-1', storage);

    expect(bootstrapAuthTransaction(options)).toEqual({
      kind: 'post-logout',
      outcome: 'storage-error',
    });
    expect(history.replacements).toEqual(['/']);
  });

  it('rejects a missing record and an expired record', () => {
    const missing = makeOptions('/?state=whatever');
    expect(bootstrapAuthTransaction(missing.options)).toEqual({
      kind: 'post-logout',
      outcome: 'rejected',
    });
    expect(isSilentSsoSuppressed(missing.storage)).toBe(true);

    const storage = new MemoryAuthStorage();
    writeLogoutState(storage, 'old', NOW);
    const expired = makeOptions('/?state=old', storage);
    expired.options.now = NOW + AUTH_RECORD_TTL_MS;
    expect(bootstrapAuthTransaction(expired.options)).toEqual({
      kind: 'post-logout',
      outcome: 'rejected',
    });
  });

  it('fails closed when the storage API throws', () => {
    const storage = new MemoryAuthStorage();
    storage.read = () => {
      throw new Error('blocked');
    };
    const { options, history } = makeOptions('/?state=x', storage);

    expect(bootstrapAuthTransaction(options)).toEqual({
      kind: 'post-logout',
      outcome: 'storage-error',
    });
    expect(history.replacements).toEqual(['/']);
  });

  it('does not treat a non-root state query as a logout return', () => {
    const storage = new MemoryAuthStorage();
    writeLogoutState(storage, 'state-1', NOW);
    const { options, history } = makeOptions('/events?state=state-1', storage);

    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
    // It is not a logout return, but the authorization-looking `state`
    // parameter is removed before any non-callback initialization.
    expect(history.replacements).toEqual(['/events']);
    expect(storage.keys()).toContain(AUTH_STORAGE_KEYS.logoutState);
  });

  it('ignores a root route without a state parameter', () => {
    const { options, history } = makeOptions('/', new MemoryAuthStorage());
    expect(bootstrapAuthTransaction(options)).toEqual({ kind: 'standard' });
    expect(history.replacements).toEqual([]);
  });
});
