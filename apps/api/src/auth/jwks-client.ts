import { createLocalJWKSet, type JSONWebKeySet, type JWTVerifyGetKey } from 'jose';
import { SystemClock, type Clock } from '../common/clock.js';
import { isExactInternalComposeJwksUri } from '../config/development-endpoint-allowlist.js';
import { isLoopbackHost } from './audit-read-access-policy.js';
import { AuthenticationUnavailableError } from './errors.js';

/** Minimum distance between forced refresh attempts (jose-style cooldown). */
export const JWKS_REFRESH_COOLDOWN_MS = 30_000;

export interface JwksClientOptions {
  readonly issuer: string;
  readonly jwksUri?: string;
  readonly timeoutMs: number;
  readonly cacheMaxAgeSeconds: number;
  /** Development/test may use a loopback HTTP issuer/JWKS. */
  readonly allowInsecureHttp: boolean;
  /**
   * Development-only exception for the exact internal Compose JWKS endpoint.
   * The flag is set only under the three M5 gates; the URI must match both
   * the configured value and the code-defined exact endpoint.
   */
  readonly allowInternalComposeJwks?: boolean;
  readonly internalComposeJwksUri?: string;
  readonly fetchFn?: typeof fetch;
  readonly clock?: Clock;
}

export interface CachedKeySet {
  readonly keySet: JWTVerifyGetKey;
  readonly jwksUri: string;
}

interface CacheEntry extends CachedKeySet {
  readonly fetchedAtMs: number;
  readonly lastAttemptAtMs: number;
}

function normalizeIssuer(value: string): string {
  return value.endsWith('/') ? value.slice(0, -1) : value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * First-party OIDC discovery/JWKS client. It performs a bounded, cached
 * retrieval, enforces issuer consistency and HTTPS (outside development), and
 * refuses redirects. Any retrieval/parse failure is a closed authentication
 * dependency (`AuthenticationUnavailableError` -> 503).
 */
export class OidcJwksClient {
  private readonly options: JwksClientOptions;

  private readonly fetchFn: typeof fetch;

  private readonly clock: Clock;

  private cache: CacheEntry | undefined;

  constructor(options: JwksClientOptions) {
    this.options = options;
    this.fetchFn = options.fetchFn ?? fetch;
    this.clock = options.clock ?? new SystemClock();
  }

  async getKeySet(forceRefresh = false): Promise<CachedKeySet> {
    const now = this.clock.now();
    if (this.cache !== undefined) {
      const age = now - this.cache.fetchedAtMs;
      if (!forceRefresh && age < this.options.cacheMaxAgeSeconds * 1_000) {
        return this.cache;
      }
      if (forceRefresh && now - this.cache.lastAttemptAtMs < JWKS_REFRESH_COOLDOWN_MS) {
        return this.cache;
      }
    }
    return this.refresh(now);
  }

  private async refresh(now: number): Promise<CachedKeySet> {
    const jwksUri = await this.resolveJwksUri();
    this.assertSecureUrl(jwksUri, 'JWKS');
    const document = await this.fetchJson(jwksUri);
    if (!isObject(document) || !Array.isArray(document['keys'])) {
      throw new AuthenticationUnavailableError('The authentication key set is malformed.');
    }
    let keySet: JWTVerifyGetKey;
    try {
      keySet = createLocalJWKSet(document as unknown as JSONWebKeySet);
    } catch {
      throw new AuthenticationUnavailableError('The authentication key set is malformed.');
    }
    this.cache = {
      keySet,
      jwksUri,
      fetchedAtMs: this.clock.now(),
      lastAttemptAtMs: now,
    };
    return this.cache;
  }

  private async resolveJwksUri(): Promise<string> {
    if (this.options.jwksUri !== undefined) {
      this.assertSecureUrl(this.options.jwksUri, 'explicit JWKS');
      return this.options.jwksUri;
    }

    const issuer = this.options.issuer;
    this.assertSecureUrl(issuer, 'issuer');
    const discoveryUrl = new URL(
      '.well-known/openid-configuration',
      issuer.endsWith('/') ? issuer : `${issuer}/`,
    ).toString();
    const document = await this.fetchJson(discoveryUrl);
    if (!isObject(document)) {
      throw new AuthenticationUnavailableError('The OpenID discovery document is malformed.');
    }
    if (typeof document['issuer'] !== 'string') {
      throw new AuthenticationUnavailableError('The OpenID discovery document is malformed.');
    }
    if (normalizeIssuer(document['issuer']) !== normalizeIssuer(issuer)) {
      throw new AuthenticationUnavailableError(
        'The OpenID discovery issuer does not match the configured issuer.',
      );
    }
    const jwksUri = document['jwks_uri'];
    if (typeof jwksUri !== 'string' || jwksUri === '') {
      throw new AuthenticationUnavailableError('The OpenID discovery document has no JWKS URI.');
    }
    this.assertSecureUrl(jwksUri, 'discovered JWKS');
    return jwksUri;
  }

  private assertSecureUrl(raw: string, label: string): void {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new AuthenticationUnavailableError(`The ${label} URL is invalid.`);
    }
    if (url.protocol === 'https:') {
      return;
    }
    if (this.options.allowInsecureHttp && url.protocol === 'http:' && isLoopbackHost(url.hostname)) {
      return;
    }
    if (
      this.options.allowInternalComposeJwks === true &&
      this.options.internalComposeJwksUri !== undefined &&
      raw === this.options.internalComposeJwksUri &&
      isExactInternalComposeJwksUri(raw)
    ) {
      return;
    }
    throw new AuthenticationUnavailableError(`The ${label} URL must use HTTPS or loopback HTTP.`);
  }

  private async fetchJson(url: string): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(this.options.timeoutMs),
        headers: { accept: 'application/json' },
      });
    } catch {
      throw new AuthenticationUnavailableError('The authentication key set could not be retrieved.');
    }

    if (response.status >= 300 && response.status < 400) {
      throw new AuthenticationUnavailableError('The authentication key set redirect was refused.');
    }
    if (!response.ok) {
      throw new AuthenticationUnavailableError('The authentication key set could not be retrieved.');
    }
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new AuthenticationUnavailableError('The authentication key set is malformed.');
    }
  }
}
