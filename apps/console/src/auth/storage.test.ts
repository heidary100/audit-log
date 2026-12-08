import { describe, expect, it } from 'vitest';
import { MemoryAuthStorage } from '../test/auth-fakes.js';
import {
  AUTH_RECORD_TTL_MS,
  AUTH_STORAGE_KEYS,
  AuthStorageUnavailableError,
  cleanupExpiredAuthRecords,
  clearLoginArtifacts,
  clearSilentSsoSuppression,
  consumeLoginTransaction,
  consumeLogoutState,
  consumePendingLogin,
  createBrowserAuthStorage,
  isAuthStorageAvailable,
  isSilentSsoSuppressed,
  setSilentSsoSuppression,
  writeLoginTransaction,
  writeLogoutState,
  writePendingLogin,
} from './storage.js';

const NOW = 1_000_000;

function explodingStorage(): MemoryAuthStorage {
  const storage = new MemoryAuthStorage();
  storage.read = () => {
    throw new AuthStorageUnavailableError();
  };
  storage.write = () => {
    throw new AuthStorageUnavailableError();
  };
  storage.remove = () => {
    throw new AuthStorageUnavailableError();
  };
  return storage;
}

describe('login transaction records', () => {
  it('writes and consumes a one-time login transaction', () => {
    const storage = new MemoryAuthStorage();
    writeLoginTransaction(
      storage,
      { returnPath: '/events/1', marker: 'marker-1' },
      NOW,
    );

    expect(consumeLoginTransaction(storage, NOW)).toEqual({
      returnPath: '/events/1',
      marker: 'marker-1',
    });
    expect(consumeLoginTransaction(storage, NOW)).toBeNull();
    expect(storage.keys()).not.toContain(AUTH_STORAGE_KEYS.loginTransaction);
  });

  it('rejects an expired transaction and removes it', () => {
    const storage = new MemoryAuthStorage();
    writeLoginTransaction(
      storage,
      { returnPath: '/events', marker: 'marker' },
      NOW,
    );

    expect(
      consumeLoginTransaction(storage, NOW + AUTH_RECORD_TTL_MS),
    ).toBeNull();
    expect(storage.keys()).not.toContain(AUTH_STORAGE_KEYS.loginTransaction);
  });

  it('rejects malformed, non-object and missing records', () => {
    const storage = new MemoryAuthStorage();
    expect(consumeLoginTransaction(storage, NOW)).toBeNull();

    storage.write(AUTH_STORAGE_KEYS.loginTransaction, 'not-json');
    expect(consumeLoginTransaction(storage, NOW)).toBeNull();

    storage.write(AUTH_STORAGE_KEYS.loginTransaction, JSON.stringify([1]));
    expect(consumeLoginTransaction(storage, NOW)).toBeNull();

    storage.write(
      AUTH_STORAGE_KEYS.loginTransaction,
      JSON.stringify({ v: { returnPath: '/events' }, e: NOW + 1000 }),
    );
    expect(consumeLoginTransaction(storage, NOW)).toBeNull();

    storage.write(
      AUTH_STORAGE_KEYS.loginTransaction,
      JSON.stringify({ v: { marker: 'x' }, e: 'soon' }),
    );
    expect(consumeLoginTransaction(storage, NOW)).toBeNull();
  });
});

describe('cookie-fallback pending login', () => {
  it('round-trips the path-only return route once', () => {
    const storage = new MemoryAuthStorage();
    writePendingLogin(storage, '/events/42', NOW);

    expect(consumePendingLogin(storage, NOW)).toBe('/events/42');
    expect(consumePendingLogin(storage, NOW)).toBeNull();
  });

  it('rejects expired and malformed pending records', () => {
    const storage = new MemoryAuthStorage();
    writePendingLogin(storage, '/events', NOW);
    expect(consumePendingLogin(storage, NOW + AUTH_RECORD_TTL_MS)).toBeNull();

    storage.write(AUTH_STORAGE_KEYS.pendingLogin, '{"v":42,"e":999999999}');
    expect(consumePendingLogin(storage, NOW)).toBeNull();
  });
});

describe('silent-SSO suppression', () => {
  it('is tab-scoped, clearable and separate from login artifacts', () => {
    const storage = new MemoryAuthStorage();
    writeLoginTransaction(storage, { returnPath: '/events', marker: 'm' }, NOW);

    expect(isSilentSsoSuppressed(storage)).toBe(false);
    setSilentSsoSuppression(storage);
    expect(isSilentSsoSuppressed(storage)).toBe(true);

    clearLoginArtifacts(storage);
    expect(storage.keys()).not.toContain(AUTH_STORAGE_KEYS.loginTransaction);
    expect(isSilentSsoSuppressed(storage)).toBe(true);

    clearSilentSsoSuppression(storage);
    expect(isSilentSsoSuppressed(storage)).toBe(false);
  });
});

describe('logout state', () => {
  it('validates and consumes the one-time state', () => {
    const storage = new MemoryAuthStorage();
    writeLogoutState(storage, 'state-1', NOW);

    expect(consumeLogoutState(storage, 'other', NOW)).toBe(false);
    expect(consumeLogoutState(storage, 'state-1', NOW)).toBe(false);
  });

  it('accepts the matching state exactly once', () => {
    const storage = new MemoryAuthStorage();
    writeLogoutState(storage, 'state-1', NOW);
    expect(consumeLogoutState(storage, 'state-1', NOW)).toBe(true);
    expect(consumeLogoutState(storage, 'state-1', NOW)).toBe(false);
  });

  it('rejects expired, malformed and missing state', () => {
    const storage = new MemoryAuthStorage();
    expect(consumeLogoutState(storage, 'state-1', NOW)).toBe(false);

    writeLogoutState(storage, 'state-1', NOW);
    expect(
      consumeLogoutState(storage, 'state-1', NOW + AUTH_RECORD_TTL_MS),
    ).toBe(false);

    storage.write(AUTH_STORAGE_KEYS.logoutState, '{"v":1,"e":2}');
    expect(consumeLogoutState(storage, 'state-1', NOW)).toBe(false);

    storage.write(AUTH_STORAGE_KEYS.logoutState, 'broken');
    expect(consumeLogoutState(storage, 'state-1', NOW)).toBe(false);
  });
});

describe('startup cleanup', () => {
  it('removes only expired/abandoned transaction records', () => {
    const storage = new MemoryAuthStorage();
    writeLoginTransaction(storage, { returnPath: '/a', marker: 'a' }, NOW);
    writePendingLogin(storage, '/b', NOW);
    writeLogoutState(storage, 'state', NOW);
    setSilentSsoSuppression(storage);

    cleanupExpiredAuthRecords(storage, NOW + AUTH_RECORD_TTL_MS);

    expect(storage.keys()).not.toContain(AUTH_STORAGE_KEYS.loginTransaction);
    expect(storage.keys()).not.toContain(AUTH_STORAGE_KEYS.pendingLogin);
    expect(storage.keys()).not.toContain(AUTH_STORAGE_KEYS.logoutState);
    expect(isSilentSsoSuppressed(storage)).toBe(true);
  });

  it('keeps fresh records and removes malformed ones', () => {
    const storage = new MemoryAuthStorage();
    writeLoginTransaction(storage, { returnPath: '/a', marker: 'a' }, NOW);
    storage.write(AUTH_STORAGE_KEYS.pendingLogin, 'not-json');

    cleanupExpiredAuthRecords(storage, NOW + 1000);

    expect(storage.keys()).toContain(AUTH_STORAGE_KEYS.loginTransaction);
    expect(storage.keys()).not.toContain(AUTH_STORAGE_KEYS.pendingLogin);
  });
});

describe('storage availability', () => {
  it('probes the storage without leaving a key behind', () => {
    const storage = new MemoryAuthStorage();
    expect(isAuthStorageAvailable(storage)).toBe(true);
    expect(storage.keys()).toEqual([]);
  });

  it('reports unavailable when any probe step throws', () => {
    expect(isAuthStorageAvailable(explodingStorage())).toBe(false);
  });

  it('wraps the browser sessionStorage and converts failures', () => {
    const storage = createBrowserAuthStorage();
    storage.write('audit-console.auth.probe', '1');
    expect(storage.read('audit-console.auth.probe')).toBe('1');
    storage.remove('audit-console.auth.probe');
    expect(storage.read('audit-console.auth.probe')).toBeNull();
  });

  it('fails closed for a throwing browser storage', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        return {
          getItem: () => {
            throw new Error('blocked');
          },
          setItem: () => {
            throw new Error('blocked');
          },
          removeItem: () => {
            throw new Error('blocked');
          },
        };
      },
    });
    try {
      const storage = createBrowserAuthStorage();
      expect(() => storage.read('x')).toThrow(AuthStorageUnavailableError);
      expect(() => storage.write('x', '1')).toThrow(AuthStorageUnavailableError);
      expect(() => storage.remove('x')).toThrow(AuthStorageUnavailableError);
    } finally {
      if (original !== undefined) {
        Object.defineProperty(window, 'sessionStorage', original);
      }
    }
  });

  it('reports unavailable when the sessionStorage property getter throws', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    try {
      const storage = createBrowserAuthStorage();
      expect(() => storage.read('x')).toThrow(AuthStorageUnavailableError);
      expect(() => storage.write('x', '1')).toThrow(AuthStorageUnavailableError);
      expect(() => storage.remove('x')).toThrow(AuthStorageUnavailableError);
    } finally {
      if (original !== undefined) {
        Object.defineProperty(window, 'sessionStorage', original);
      }
    }
  });
});
