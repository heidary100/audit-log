import { expect, test } from '@playwright/test';
import {
  API_LIVE_URL,
  API_READY_URL,
  CONSOLE_CLIENT_ID,
  CONSOLE_ORIGIN,
  CONSOLE_POST_LOGOUT_URI,
  CONSOLE_REDIRECT_URI,
  CONSOLE_SILENT_CHECK_URI,
  CONSOLE_URL,
  CONSUMER_METRICS_URL,
  KEYCLOAK_AUTH_URL,
  KEYCLOAK_DISCOVERY_URL,
  KEYCLOAK_ISSUER,
  KEYCLOAK_LOGOUT_URL,
  KEYCLOAK_ORIGIN,
  KEYCLOAK_REALM,
} from './support/endpoints.ts';
import { getOrFail } from './support/http.ts';
import { findRealmClient, readDevelopmentRealm } from './support/realm.ts';

const PKCE_CHALLENGE = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

function authorizationUrl(redirectUri: string): string {
  const url = new URL(KEYCLOAK_AUTH_URL);
  url.searchParams.set('client_id', CONSOLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid');
  url.searchParams.set('code_challenge', PKCE_CHALLENGE);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', 'e2e-prerequisite-state');
  return url.toString();
}

function logoutUrl(postLogoutRedirectUri: string): string {
  const url = new URL(KEYCLOAK_LOGOUT_URL);
  url.searchParams.set('client_id', CONSOLE_CLIENT_ID);
  url.searchParams.set('post_logout_redirect_uri', postLogoutRedirectUri);
  return url.toString();
}

test.describe('isolated development E2E prerequisites', () => {
  test('the audit API readiness and liveness endpoints are healthy', async ({
    request,
  }) => {
    const ready = await getOrFail(request, API_READY_URL, 'Audit API readiness');
    expect(
      ready.status(),
      'Audit API readiness must return 200. Start PostgreSQL 5433 and the API on 127.0.0.1:3100.',
    ).toBe(200);
    const readyBody = (await ready.json()) as { status?: unknown };
    expect(readyBody.status, 'Readiness must report {"status":"ok"}.').toBe('ok');

    const live = await getOrFail(request, API_LIVE_URL, 'Audit API liveness');
    expect(
      live.status(),
      'Audit API liveness must return 200 on 127.0.0.1:3100.',
    ).toBe(200);
  });

  test('Keycloak discovery exposes the exact isolated development issuer', async ({
    request,
  }) => {
    const response = await getOrFail(
      request,
      KEYCLOAK_DISCOVERY_URL,
      'Keycloak discovery',
    );
    expect(
      response.status(),
      'Keycloak discovery must return 200. Start the audit-keycloak container on 127.0.0.1:8180.',
    ).toBe(200);

    const discovery = (await response.json()) as {
      issuer?: unknown;
      authorization_endpoint?: unknown;
      token_endpoint?: unknown;
      jwks_uri?: unknown;
      end_session_endpoint?: unknown;
    };
    expect(
      discovery.issuer,
      `Keycloak issuer must be exactly ${KEYCLOAK_ISSUER}.`,
    ).toBe(KEYCLOAK_ISSUER);

    for (const [name, value] of [
      ['authorization_endpoint', discovery.authorization_endpoint],
      ['token_endpoint', discovery.token_endpoint],
      ['jwks_uri', discovery.jwks_uri],
      ['end_session_endpoint', discovery.end_session_endpoint],
    ] as const) {
      expect(typeof value, `${name} must be a URL string.`).toBe('string');
      expect(
        new URL(value as string).origin,
        `${name} must stay on the isolated Keycloak origin ${KEYCLOAK_ORIGIN}.`,
      ).toBe(KEYCLOAK_ORIGIN);
    }
  });

  test('Keycloak accepts only the exact audit-console redirect URIs', async ({
    request,
  }) => {
    const callback = await getOrFail(
      request,
      authorizationUrl(CONSOLE_REDIRECT_URI),
      'Keycloak authorization endpoint (audit-console callback redirect)',
    );
    expect(
      callback.status(),
      `The registered callback redirect ${CONSOLE_REDIRECT_URI} must open the Keycloak login page.`,
    ).toBe(200);
    expect(
      await callback.text(),
      'The Keycloak login page should identify the development-only realm.',
    ).toMatch(/Sign in/i);

    const silentCheck = await getOrFail(
      request,
      authorizationUrl(CONSOLE_SILENT_CHECK_URI),
      'Keycloak authorization endpoint (silent-check redirect)',
    );
    expect(
      silentCheck.status(),
      `The registered silent-check redirect ${CONSOLE_SILENT_CHECK_URI} must be accepted.`,
    ).toBe(200);

    for (const rejected of [
      'http://127.0.0.1:5173/auth/callback',
      'http://localhost:5174/auth/callback',
    ]) {
      const response = await getOrFail(
        request,
        authorizationUrl(rejected),
        'Keycloak authorization endpoint (unregistered redirect)',
      );
      expect(
        response.status(),
        `Keycloak must reject the unregistered redirect URI ${rejected}.`,
      ).toBe(400);
      expect(
        await response.text(),
        `Keycloak must explain the invalid redirect_uri for ${rejected}.`,
      ).toMatch(/Invalid parameter:\s*redirect_uri/i);
    }
  });

  test('Keycloak post-logout redirect is exact and rejects other origins', async ({
    request,
  }) => {
    const valid = await getOrFail(
      request,
      logoutUrl(CONSOLE_POST_LOGOUT_URI),
      'Keycloak post-logout endpoint',
      { maxRedirects: 0 },
    );
    expect(
      valid.status(),
      `The registered post-logout redirect ${CONSOLE_POST_LOGOUT_URI} must return a 302.`,
    ).toBe(302);
    expect(
      valid.headers()['location'],
      `The post-logout redirect must be exactly ${CONSOLE_POST_LOGOUT_URI}.`,
    ).toBe(CONSOLE_POST_LOGOUT_URI);

    const invalid = await getOrFail(
      request,
      logoutUrl('http://127.0.0.1:5173/'),
      'Keycloak post-logout endpoint (unregistered redirect)',
      { maxRedirects: 0 },
    );
    expect(
      invalid.status(),
      'Keycloak must reject a post-logout redirect on an unregistered origin.',
    ).toBe(400);
    expect(await invalid.text()).toMatch(/redirect[_ ]uri/i);
  });

  test('the ingestion consumer exposes its Prometheus metrics endpoint', async ({
    request,
  }) => {
    const response = await getOrFail(
      request,
      CONSUMER_METRICS_URL,
      'Ingestion consumer metrics',
    );
    expect(
      response.status(),
      'Consumer metrics must return 200. The Playwright webServer starts the attested consumer with metrics on 127.0.0.1:3103 (not the normal development consumer on 3101).',
    ).toBe(200);
    const body = await response.text();
    expect(
      body,
      'Consumer metrics must expose the audit ingestion counters.',
    ).toContain('audit_ingest_messages_total');
    expect(
      body,
      'Consumer metrics must expose the ingestion pause gauge.',
    ).toContain('audit_ingest_paused');
  });

  test('the console dev server serves the application root', async ({ request }) => {
    const response = await getOrFail(request, CONSOLE_URL, 'Console dev server');
    expect(
      response.status(),
      'The console root must return 200. Start `pnpm -C apps/console dev` on 127.0.0.1:5174.',
    ).toBe(200);
    expect(response.headers()['content-type']).toContain('text/html');
    const body = await response.text();
    expect(body).toContain('<div id="root"></div>');
    expect(body).toContain('<title>Admin Audit Logging</title>');
  });

  test('the checked-in development realm declares the exact audit-console client', () => {
    const realm = readDevelopmentRealm();
    expect(realm.realm).toBe(KEYCLOAK_REALM);
    expect(realm.users.map((user) => user.username)).toEqual(
      expect.arrayContaining(['audit-reader', 'audit-no-role']),
    );
    expect(realm.realmRoles).toContain('audit.read');

    const client = findRealmClient(realm, CONSOLE_CLIENT_ID);
    expect(client.publicClient).toBe(true);
    expect(client.bearerOnly).toBe(false);
    expect(client.standardFlowEnabled).toBe(true);
    expect(client.implicitFlowEnabled).toBe(false);
    expect(client.directAccessGrantsEnabled).toBe(false);
    expect(client.serviceAccountsEnabled).toBe(false);
    expect([...(client.redirectUris ?? [])].sort()).toEqual(
      [CONSOLE_REDIRECT_URI, CONSOLE_SILENT_CHECK_URI].sort(),
    );
    expect(client.webOrigins).toEqual([CONSOLE_ORIGIN]);
    expect(client.attributes?.['post.logout.redirect.uris']).toBe(
      CONSOLE_POST_LOGOUT_URI,
    );
    expect(client.defaultClientScopes).toContain('profile');
    expect(client.defaultClientScopes).toContain('roles');
    expect(client.optionalClientScopes ?? []).not.toContain('offline_access');
  });
});
