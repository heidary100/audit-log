/**
 * Shared deterministic fakes for auth unit/component tests. This directory is
 * excluded from Vitest coverage and never shipped in the browser bundle.
 */
import { vi } from 'vitest';
import type {
  AuthControllerOptions,
  KeycloakLike,
} from '../auth/AuthController.js';
import type { AuthHistory, AuthLocation } from '../auth/bootstrap.js';
import type { AuthStorage } from '../auth/storage.js';
import type { KeycloakInitOptions, KeycloakLoginOptions } from 'keycloak-js';

export class MemoryAuthStorage implements AuthStorage {
  readonly values = new Map<string, string>();
  failWrites = false;
  failReads = false;
  failRemoves = false;

  read(key: string): string | null {
    if (this.failReads) throw new Error('storage read failed');
    return this.values.get(key) ?? null;
  }

  write(key: string, value: string): void {
    if (this.failWrites) throw new Error('storage write failed');
    this.values.set(key, value);
  }

  remove(key: string): void {
    if (this.failRemoves) throw new Error('storage remove failed');
    this.values.delete(key);
  }

  keys(): string[] {
    return [...this.values.keys()];
  }
}

export interface FakeTokenClaims {
  exp?: number;
  preferred_username?: string;
  sub?: string;
}

/**
 * Minimal `KeycloakLike` double. Individual tests choose the init/login/refresh
 * implementations and trigger adapter callbacks explicitly.
 */
export class FakeKeycloak implements KeycloakLike {
  token?: string | undefined;
  idToken?: string | undefined;
  tokenParsed?: FakeTokenClaims | undefined;
  subject?: string | undefined;
  authenticated = false;

  onAuthSuccess?: (() => void) | undefined;
  onAuthError?: (() => void) | undefined;
  onTokenExpired?: (() => void) | undefined;
  onAuthRefreshSuccess?: (() => void) | undefined;
  onAuthRefreshError?: (() => void) | undefined;
  onAuthLogout?: (() => void) | undefined;

  readonly initCalls: KeycloakInitOptions[] = [];
  readonly loginCalls: KeycloakLoginOptions[] = [];
  readonly updateTokenCalls: number[] = [];
  clearTokenCalls = 0;

  initImpl: (options?: KeycloakInitOptions) => Promise<boolean> = async () =>
    false;
  loginImpl: (options?: KeycloakLoginOptions) => Promise<void> = async () => {
    await Promise.resolve();
  };
  updateTokenImpl: (minValidity: number) => Promise<boolean> = async () =>
    true;

  init(options?: KeycloakInitOptions): Promise<boolean> {
    this.initCalls.push(options ?? {});
    return this.initImpl(options);
  }

  login(options?: KeycloakLoginOptions): Promise<void> {
    this.loginCalls.push(options ?? {});
    return this.loginImpl(options);
  }

  updateToken(minValidity: number): Promise<boolean> {
    this.updateTokenCalls.push(minValidity);
    return this.updateTokenImpl(minValidity);
  }

  clearToken(): Promise<void> {
    this.clearTokenCalls += 1;
    delete this.token;
    delete this.idToken;
    delete this.tokenParsed;
    delete this.subject;
    this.authenticated = false;
    return Promise.resolve();
  }

  /** Establish an in-memory authenticated session and fire the adapter hook. */
  authenticate(
    username: string,
    expSeconds = Math.floor(Date.now() / 1000) + 300,
  ): void {
    this.token = `access-${username}`;
    this.idToken = `id-${username}`;
    this.tokenParsed = { exp: expSeconds, preferred_username: username, sub: username };
    this.subject = username;
    this.authenticated = true;
    this.onAuthSuccess?.();
  }
}

export class FakeBrowser {
  readonly assign = vi.fn<(url: string) => void>();
  readonly replacements: string[] = [];
  readonly history: AuthHistory;
  location: AuthLocation;

  constructor(pathnameAndSearch = '/events') {
    const url = new URL(pathnameAndSearch, 'http://127.0.0.1:5174');
    this.location = {
      origin: url.origin,
      pathname: url.pathname,
      search: url.search,
      href: url.href,
      hash: url.hash,
      assign: this.assign,
    };
    this.history = {
      state: { idx: 1 },
      replaceState: (data, _unused, value) => {
        if (value !== undefined && value !== null) {
          this.replacements.push(value);
          this.setUrl(value);
        }
        (this.history as { state: unknown }).state = data;
      },
    };
  }

  private setUrl(pathnameAndSearch: string): void {
    const next = new URL(pathnameAndSearch, this.location.origin);
    const writable = this.location as {
      pathname: string;
      search: string;
      href: string;
      hash?: string;
    };
    writable.pathname = next.pathname;
    writable.search = next.search;
    writable.href = next.href;
    writable.hash = next.hash;
  }

  goTo(pathnameAndSearch: string): void {
    this.setUrl(pathnameAndSearch);
  }
}

export interface ControllerHarness {
  controller: import('../auth/AuthController.js').AuthController;
  storage: MemoryAuthStorage;
  keycloak: FakeKeycloak;
  browser: FakeBrowser;
  timers: Map<number, () => void>;
  fireTimers(): void;
  options: AuthControllerOptions;
}

export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
} {
  let resolveFn: (value: T) => void = () => undefined;
  let rejectFn: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}
