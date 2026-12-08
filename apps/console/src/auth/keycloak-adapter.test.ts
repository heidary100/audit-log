import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * D-M4-16 Option A verification against the pinned adapter (task 3.15).
 *
 * Reads the installed `keycloak-js@26.2.5` source and asserts the documented
 * transaction-storage matrix: localStorage primary `kc-callback-*` record,
 * one-hour logical expiry, one-time consumption, JS-readable 60-minute cookie
 * fallback with no explicit security attributes/Path, and token-free content.
 * This is a static check of the exact pinned package, not a re-implementation.
 */
const SOURCE_CANDIDATES = [
  join(process.cwd(), 'node_modules/keycloak-js/lib/keycloak.js'),
  join(process.cwd(), 'apps/console/node_modules/keycloak-js/lib/keycloak.js'),
];
const SOURCE_PATH = SOURCE_CANDIDATES.find((candidate) =>
  existsSync(candidate),
);
if (SOURCE_PATH === undefined) {
  throw new Error(
    `Cannot locate the pinned keycloak-js source. Tried: ${SOURCE_CANDIDATES.join(', ')}`,
  );
}
const SOURCE = readFileSync(SOURCE_PATH, 'utf8');
const PACKAGE = JSON.parse(
  readFileSync(join(dirname(SOURCE_PATH), '..', 'package.json'), 'utf8'),
) as { version?: string };

describe('pinned keycloak-js transaction storage (D-M4-16 Option A)', () => {
  it('is the exact approved adapter version 26.2.5', () => {
    expect(PACKAGE.version).toBe('26.2.5');
  });

  it('uses localStorage first and the cookie fallback only when unavailable', () => {
    expect(SOURCE).toContain(
      'function createCallbackStorage () {\n  try {\n    return new LocalStorage()\n  } catch (err) {\n    return new CookieStorage()',
    );
    expect(SOURCE).toContain("const STORAGE_KEY_PREFIX = 'kc-callback-'");
  });

  it('records OIDC state, nonce, redirect URI and the PKCE verifier', () => {
    expect(SOURCE).toContain('state,');
    expect(SOURCE).toContain('nonce,');
    expect(SOURCE).toContain('redirectUri,');
    expect(SOURCE).toContain('callbackState.pkceCodeVerifier = codeVerifier');
    expect(SOURCE).toContain('loginOptions: options');
  });

  it('expires localStorage records after one hour and consumes them on get', () => {
    expect(SOURCE).toContain('expires: Date.now() + (60 * 60 * 1000)');
    expect(SOURCE).toContain(
      'if (value) {\n      globalThis.localStorage.removeItem(key)\n      return JSON.parse(value)',
    );
  });

  it('clears invalid/malformed records and other entries on storage-full', () => {
    expect(SOURCE).toContain('this.#clearInvalidValues()');
    expect(SOURCE).toContain('this.#clearAllValues()');
    expect(SOURCE).toContain('globalThis.localStorage.setItem(key, value)');
  });

  it('uses a JS-readable 60-minute cookie with no security attributes or Path', () => {
    expect(SOURCE).toContain('this.#cookieExpiration(60)');
    expect(SOURCE).toContain(
      "const cookie = key + '=' + value + '; ' +\n            'expires=' + expirationDate.toUTCString() + '; '",
    );
    expect(SOURCE).not.toContain('HttpOnly');
    expect(SOURCE).not.toContain('SameSite');
  });

  it('stores no access or refresh token in the callback record', () => {
    expect(SOURCE).not.toContain('access_token: ');
    expect(SOURCE).not.toContain('refresh_token: ');
  });

  it('supports POST logout with id_token_hint/client_id but no state', () => {
    // The adapter's POST form data has no logout state; M4 intentionally adds
    // its own one-time state as an extension.
    expect(SOURCE).toContain(
      'id_token_hint: this.idToken,\n          client_id: this.clientId,\n          post_logout_redirect_uri: redirectUri(options)',
    );
    const dataBlockStart = SOURCE.indexOf('const data = {');
    expect(dataBlockStart).toBeGreaterThan(-1);
    const dataBlock = SOURCE.slice(dataBlockStart, dataBlockStart + 250);
    expect(dataBlock).not.toContain("'state'");
    expect(dataBlock).not.toContain('state:');
  });
});
