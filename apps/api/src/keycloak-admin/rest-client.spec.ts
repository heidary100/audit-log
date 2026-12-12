import { describe, expect, it } from 'vitest';
import {
  clientListResponse,
  currentClient,
  errorWithName,
  jsonResponse,
  ScriptedFetch,
  tokenResponse,
} from '../../test/keycloak-admin-helpers.js';
import type { KeycloakAdminConfig } from './config.js';
import { KeycloakAdminRestClient } from './rest-client.js';

const CONFIG: KeycloakAdminConfig = {
  baseUrl: 'http://keycloak:8080',
  tokenUrl: 'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/token',
  username: 'audit-config-admin',
  password: 'dedicated-password',
};

function client(steps: ConstructorParameters<typeof ScriptedFetch>[0]): {
  scripted: ScriptedFetch;
  rest: KeycloakAdminRestClient;
} {
  const scripted = new ScriptedFetch(steps);
  return { scripted, rest: new KeycloakAdminRestClient(CONFIG, scripted.fetchFn, 1234) };
}

describe('KeycloakAdminRestClient token acquisition', () => {
  it('requests a token with form-body credentials and no URL or argv leakage', async () => {
    const { scripted, rest } = client([tokenResponse('token-value')]);

    await expect(rest.requestToken()).resolves.toBe('token-value');
    const call = scripted.calls[0]!;
    expect(call.url).toBe(CONFIG.tokenUrl);
    expect(call.url).not.toContain('dedicated-password');
    expect(call.url).not.toContain('audit-config-admin');
    expect(call.init.method).toBe('POST');
    expect(call.init.redirect).toBe('error');
    expect(call.init.cache).toBe('no-store');
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    expect(call.init.headers).toEqual({
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(String(call.init.body)).toBe(
      'grant_type=password&client_id=admin-cli&username=audit-config-admin&password=dedicated-password',
    );
  });

  it.each([401, 403])('reports token endpoint HTTP %s without leaking values', async (status) => {
    const { rest } = client([jsonResponse(status, { error: 'invalid_grant' })]);
    let message = '';
    try {
      await rest.requestToken();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(new RegExp(`token endpoint rejected .* \\(HTTP ${status}\\)`));
    expect(message).not.toMatch(/dedicated-password|invalid_grant/);
  });

  it('reports other non-2xx token responses', async () => {
    const { rest } = client([jsonResponse(500)]);
    await expect(rest.requestToken()).rejects.toThrow(
      /Keycloak token endpoint failed with HTTP 500/,
    );
  });

  it('rejects malformed or incomplete token payloads', async () => {
    await expect(client([new Response('not-json', { status: 200 })]).rest.requestToken()).rejects.toThrow(
      /token endpoint returned malformed JSON/,
    );
    await expect(client([jsonResponse(200, [])]).rest.requestToken()).rejects.toThrow(
      /returned a malformed response/,
    );
    await expect(client([jsonResponse(200, {})]).rest.requestToken()).rejects.toThrow(
      /returned a malformed response/,
    );
    await expect(
      client([jsonResponse(200, { access_token: '' })]).rest.requestToken(),
    ).rejects.toThrow(/returned a malformed response/);
  });

  it('sanitizes timeouts, network failures and non-Error rejections', async () => {
    await expect(
      client([errorWithName('TimeoutError')]).rest.requestToken(),
    ).rejects.toThrow(/timed out/);
    await expect(
      client([errorWithName('AbortError')]).rest.requestToken(),
    ).rejects.toThrow(/timed out/);
    await expect(client([new Error('socket closed')]).rest.requestToken()).rejects.toThrow(
      /failed before a response was received/,
    );

    const nonErrorFetch: typeof fetch = async () => {
      throw 'non-error rejection';
    };
    const rest = new KeycloakAdminRestClient(CONFIG, nonErrorFetch, 1234);
    await expect(rest.requestToken()).rejects.toThrow(
      /failed before a response was received/,
    );
  });
});

describe('KeycloakAdminRestClient admin requests', () => {
  it('finds exactly one client id using a bearer token', async () => {
    const { scripted, rest } = client([clientListResponse('client-id')]);
    await expect(rest.findClientId('token-value')).resolves.toBe('client-id');

    const call = scripted.calls[0]!;
    expect(call.url).toBe(
      'http://keycloak:8080/admin/realms/audit-dev/clients?clientId=audit-console',
    );
    expect(call.init.method).toBe('GET');
    expect(call.init.headers).toEqual({
      authorization: 'Bearer token-value',
      'content-type': 'application/json',
    });
    expect(call.init.body).toBeUndefined();
    expect(call.init.redirect).toBe('error');
    expect(call.init.cache).toBe('no-store');
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('filters junk entries but fails closed on zero, duplicate or malformed matches', async () => {
    const { rest: junk } = client([
      jsonResponse(200, [1, { clientId: 'other' }, { id: 'client-id', clientId: 'audit-console' }]),
    ]);
    await expect(junk.findClientId('token')).resolves.toBe('client-id');

    await expect(
      client([jsonResponse(200, [])]).rest.findClientId('token'),
    ).rejects.toThrow(/found 0/);
    await expect(
      client([
        jsonResponse(200, [
          { id: 'a', clientId: 'audit-console' },
          { id: 'b', clientId: 'audit-console' },
        ]),
      ]).rest.findClientId('token'),
    ).rejects.toThrow(/found 2/);
    await expect(
      client([jsonResponse(200, [{ clientId: 'audit-console' }])]).rest.findClientId('token'),
    ).rejects.toThrow(/malformed client id/);
    await expect(
      client([jsonResponse(200, [{ id: '', clientId: 'audit-console' }])]).rest.findClientId(
        'token',
      ),
    ).rejects.toThrow(/malformed client id/);
  });

  it('rejects malformed client-lookup responses', async () => {
    await expect(
      client([jsonResponse(200, {})]).rest.findClientId('token'),
    ).rejects.toThrow(/client lookup returned a malformed response/);
    await expect(
      client([new Response('not-json', { status: 200 })]).rest.findClientId('token'),
    ).rejects.toThrow(/client lookup returned malformed JSON/);
  });

  it('reads the full client representation', async () => {
    const current = currentClient();
    const { scripted, rest } = client([jsonResponse(200, current)]);
    await expect(rest.getClient('token', 'id with/slash')).resolves.toEqual(current);
    expect(scripted.calls[0]!.url).toBe(
      'http://keycloak:8080/admin/realms/audit-dev/clients/id%20with%2Fslash',
    );

    await expect(
      client([jsonResponse(200, [])]).rest.getClient('token', 'client-id'),
    ).rejects.toThrow(/client read returned a malformed response/);
    await expect(
      client([new Response('not-json', { status: 200 })]).rest.getClient('token', 'id'),
    ).rejects.toThrow(/client read returned malformed JSON/);
  });

  it('updates the client in place with the full representation', async () => {
    const representation = { ...currentClient(), id: 'client-id' };
    const { scripted, rest } = client([new Response(null, { status: 204 })]);
    await expect(rest.updateClient('token', 'client-id', representation)).resolves.toBeUndefined();

    const call = scripted.calls[0]!;
    expect(call.url).toBe(
      'http://keycloak:8080/admin/realms/audit-dev/clients/client-id',
    );
    expect(call.init.method).toBe('PUT');
    expect(call.init.body).toBe(JSON.stringify(representation));
  });

  it.each([401, 403])('reports Admin REST HTTP %s as an insufficient-privilege failure', async (status) => {
    const { rest } = client([jsonResponse(status)]);
    await expect(rest.findClientId('token')).rejects.toThrow(
      new RegExp(`client lookup access denied \\(HTTP ${status}\\).*manage-clients`),
    );
  });

  it('reports other Admin REST failures and latest-response status', async () => {
    await expect(
      client([jsonResponse(500)]).rest.findClientId('token'),
    ).rejects.toThrow(/client lookup failed with HTTP 500/);
    await expect(
      client([jsonResponse(502)]).rest.getClient('token', 'id'),
    ).rejects.toThrow(/client read failed with HTTP 502/);
    await expect(
      client([jsonResponse(500)]).rest.updateClient('token', 'id', {}),
    ).rejects.toThrow(/client update failed with HTTP 500/);
  });
});
