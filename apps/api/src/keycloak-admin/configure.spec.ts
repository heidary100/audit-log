import { describe, expect, it } from 'vitest';
import {
  clientListResponse,
  currentClient,
  currentMapper,
  errorWithName,
  FIXTURE_PATH,
  jsonBody,
  jsonResponse,
  ScriptedFetch,
  tokenResponse,
  type FetchStep,
} from '../../test/keycloak-admin-helpers.js';
import { configureAuditConsoleClient } from './configure.js';

const ENV: NodeJS.ProcessEnv = {
  KEYCLOAK_CONFIG_ADMIN_USERNAME: 'audit-config-admin',
  KEYCLOAK_CONFIG_ADMIN_PASSWORD: 'dedicated-password',
};

function run(
  steps: readonly FetchStep[],
  env: NodeJS.ProcessEnv = ENV,
): {
  scripted: ScriptedFetch;
  result: ReturnType<typeof configureAuditConsoleClient>;
} {
  const scripted = new ScriptedFetch(steps);
  return {
    scripted,
    result: configureAuditConsoleClient({
      env,
      fixturePath: FIXTURE_PATH,
      fetchFn: scripted.fetchFn,
      timeoutMs: 1234,
    }),
  };
}

function driftedClient(): Record<string, unknown> {
  const client = currentClient();
  client['enabled'] = false;
  return client;
}

async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected the configuration to fail');
}

describe('configureAuditConsoleClient', () => {
  it('keeps a fresh-import-equivalent client unchanged without a PUT', async () => {
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, currentClient()),
    ]);

    await expect(result).resolves.toEqual({ status: 'unchanged', clientId: 'audit-console' });
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET']);
  });

  it('applies one in-place PUT, preserves the mapper id and verifies the post-state', async () => {
    const current = currentClient({ enabled: false });
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      new Response(null, { status: 204 }),
      jsonResponse(200, currentClient()),
    ]);

    await expect(result).resolves.toEqual({ status: 'updated', clientId: 'audit-console' });
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET', 'PUT', 'GET']);
    expect(scripted.calls[3]!.url).toBe(
      'http://keycloak:8080/admin/realms/audit-dev/clients/client-id',
    );
    const body = jsonBody(scripted.calls[3]!);
    expect(body['id']).toBe('client-id');
    expect(body['enabled']).toBe(true);
    expect(body['redirectUris']).toEqual([
      'http://127.0.0.1:5174/auth/callback',
      'http://127.0.0.1:5174/silent-check-sso.html',
    ]);
    const mappers = body['protocolMappers'] as Record<string, unknown>[];
    expect(mappers[0]!['id']).toBe('mapper-id');
  });

  it('is a no-op on the second run', async () => {
    const first = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, currentClient()),
    ]);
    await expect(first.result).resolves.toMatchObject({ status: 'unchanged' });

    const second = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, currentClient()),
    ]);
    await expect(second.result).resolves.toMatchObject({ status: 'unchanged' });
    expect(second.scripted.methods()).not.toContain('PUT');
  });

  it('adds a missing mapper id when the live mapper has none', async () => {
    const current = currentClient({ enabled: false });
    delete currentMapper(current)['id'];
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      new Response(null, { status: 204 }),
      jsonResponse(200, currentClient()),
    ]);

    await expect(result).resolves.toMatchObject({ status: 'updated' });
    const body = jsonBody(scripted.calls[3]!);
    const mapper = (body['protocolMappers'] as Record<string, unknown>[])[0]!;
    expect('id' in mapper).toBe(false);
  });

  it('fails closed before network I/O when credentials or configuration are absent', async () => {
    const missing = run([], {});
    await expect(missing.result).rejects.toThrow(
      /KEYCLOAK_CONFIG_ADMIN_USERNAME and KEYCLOAK_CONFIG_ADMIN_PASSWORD are required/,
    );
    expect(missing.scripted.calls).toHaveLength(0);

    const invalidBase = run([], { ...ENV, KEYCLOAK_ADMIN_BASE_URL: 'http://keycloak:8080/' });
    await expect(invalidBase.result).rejects.toThrow(/must be exactly/);
    expect(invalidBase.scripted.calls).toHaveLength(0);
  });

  it('fails closed when the client is absent, duplicated or has an ambiguous mapper', async () => {
    await expect(
      run([tokenResponse(), jsonResponse(200, [])]).result,
    ).rejects.toThrow(/found 0/);

    await expect(
      run([
        tokenResponse(),
        jsonResponse(200, [
          { id: 'a', clientId: 'audit-console' },
          { id: 'b', clientId: 'audit-console' },
        ]),
      ]).result,
    ).rejects.toThrow(/found 2/);

    const ambiguous = currentClient();
    const mapper = currentMapper(ambiguous);
    ambiguous['protocolMappers'] = [mapper, mapper];
    await expect(
      run([
        tokenResponse(),
        clientListResponse(),
        jsonResponse(200, ambiguous),
      ]).result,
    ).rejects.toThrow(/ambiguous protocol mapper/);
  });

  it('sanitizes token, admin, malformed-response, timeout and network failures', async () => {
    const tokenFailure = await rejectionMessage(run([jsonResponse(401)]).result);
    expect(tokenFailure).toMatch(/token endpoint rejected .* \(HTTP 401\)/);
    expect(tokenFailure).not.toMatch(/dedicated-password/);

    const adminFailure = await rejectionMessage(
      run([tokenResponse('secret-token-value'), jsonResponse(403)]).result,
    );
    expect(adminFailure).toMatch(/client lookup access denied \(HTTP 403\)/);
    expect(adminFailure).not.toMatch(/secret-token-value/);

    await expect(
      run([tokenResponse(), jsonResponse(500)]).result,
    ).rejects.toThrow(/client lookup failed with HTTP 500/);

    await expect(
      run([
        tokenResponse(),
        clientListResponse(),
        new Response('not-json', { status: 200 }),
      ]).result,
    ).rejects.toThrow(/client read returned malformed JSON/);

    await expect(run([errorWithName('TimeoutError')]).result).rejects.toThrow(/timed out/);
    await expect(run([new Error('socket closed')]).result).rejects.toThrow(
      /failed before a response was received/,
    );
  });

  it('rolls back to the recorded snapshot when the PUT fails', async () => {
    const current = driftedClient();
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      jsonResponse(500),
      new Response(null, { status: 204 }),
      jsonResponse(200, current),
    ]);

    await expect(result).rejects.toThrow(/client update failed with HTTP 500/);
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET', 'PUT', 'PUT', 'GET']);
    expect(jsonBody(scripted.calls[4]!)).toEqual(current);
  });

  it('rolls back when post-write verification finds a changed mapper id', async () => {
    const current = driftedClient();
    const applied = currentClient();
    currentMapper(applied)['id'] = 'different-id';
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      new Response(null, { status: 204 }),
      jsonResponse(200, applied),
      new Response(null, { status: 204 }),
      jsonResponse(200, current),
    ]);

    await expect(result).rejects.toThrow(/mapper id was not preserved/);
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET', 'PUT', 'GET', 'PUT', 'GET']);
  });

  it('rolls back when post-write verification finds fixture drift', async () => {
    const current = driftedClient();
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      new Response(null, { status: 204 }),
      jsonResponse(200, currentClient({ enabled: false })),
      new Response(null, { status: 204 }),
      jsonResponse(200, current),
    ]);

    await expect(result).rejects.toThrow(/does not match the realm fixture/);
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET', 'PUT', 'GET', 'PUT', 'GET']);
  });

  it('restores every mapper id from the recorded snapshot during rollback', async () => {
    const current = driftedClient();
    const firstMapper = currentMapper(current);
    current['protocolMappers'] = [
      firstMapper,
      { ...firstMapper, name: 'additional-mapper', id: 'extra-id' },
    ];
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      jsonResponse(500),
      new Response(null, { status: 204 }),
      jsonResponse(200, current),
    ]);

    await expect(result).rejects.toThrow(/client update failed with HTTP 500/);
    expect(jsonBody(scripted.calls[4]!)).toEqual(current);
  });

  it('treats a rollback that changes a mapper id as a failed rollback', async () => {
    const current = driftedClient();
    const restored = currentClient();
    currentMapper(restored)['id'] = 'different-id';
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      jsonResponse(500),
      new Response(null, { status: 204 }),
      jsonResponse(200, restored),
    ]);

    await expect(result).rejects.toThrow(/manual operator intervention is required/);
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET', 'PUT', 'PUT', 'GET']);
  });

  it('treats a rollback that changes the top-level client id as a failed rollback', async () => {
    const current = driftedClient();
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      jsonResponse(500),
      new Response(null, { status: 204 }),
      jsonResponse(200, currentClient({ id: 'other-id' })),
    ]);

    await expect(result).rejects.toThrow(/manual operator intervention is required/);
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET', 'PUT', 'PUT', 'GET']);
  });

  it('fails with a manual-intervention error when rollback itself fails', async () => {
    const current = driftedClient();
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      jsonResponse(500),
      jsonResponse(500),
    ]);

    await expect(result).rejects.toThrow(/manual operator intervention is required/);
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET', 'PUT', 'PUT']);
  });

  it('fails with a manual-intervention error when rollback verification fails', async () => {
    const current = driftedClient();
    const { scripted, result } = run([
      tokenResponse(),
      clientListResponse(),
      jsonResponse(200, current),
      new Response(null, { status: 204 }),
      jsonResponse(200, currentClient({ enabled: false })),
      new Response(null, { status: 204 }),
      jsonResponse(200, currentClient()),
    ]);

    await expect(result).rejects.toThrow(/manual operator intervention is required/);
    expect(scripted.methods()).toEqual(['POST', 'GET', 'GET', 'PUT', 'GET', 'PUT', 'GET']);
  });
});
