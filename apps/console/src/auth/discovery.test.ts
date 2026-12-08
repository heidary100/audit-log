import { describe, expect, it, vi } from 'vitest';
import {
  DISCOVERY_TIMEOUT_MS,
  LogoutEndpointError,
  resolveEndSessionEndpoint,
} from './discovery.js';

const ISSUER = 'http://127.0.0.1:8180/realms/audit-dev';
const ENDPOINT = `${ISSUER}/protocol/openid-connect/logout`;

function discoveryResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function validDocument(): Record<string, unknown> {
  return {
    issuer: ISSUER,
    end_session_endpoint: ENDPOINT,
    authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
  };
}

function fetchReturning(response: Response | Promise<Response>) {
  return vi.fn().mockImplementation(() => Promise.resolve(response));
}

async function expectRejected(
  fetchFn: ReturnType<typeof vi.fn>,
  allowLoopbackHttp = true,
  issuer = ISSUER,
  timeoutMs?: number,
): Promise<void> {
  await expect(
    resolveEndSessionEndpoint({
      issuer,
      allowLoopbackHttp,
      fetchFn: fetchFn as unknown as typeof fetch,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    }),
  ).rejects.toBeInstanceOf(LogoutEndpointError);
}

describe('resolveEndSessionEndpoint', () => {
  it('accepts an exact issuer with a loopback HTTP endpoint in development', async () => {
    const fetchFn = fetchReturning(discoveryResponse(validDocument()));
    await expect(
      resolveEndSessionEndpoint({
        issuer: ISSUER,
        allowLoopbackHttp: true,
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).resolves.toBe(ENDPOINT);

    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${ISSUER}/.well-known/openid-configuration`);
    expect(init.credentials).toBe('omit');
    expect(init.method).toBe('GET');
    expect(DISCOVERY_TIMEOUT_MS).toBe(10_000);
  });

  it('accepts HTTPS endpoints on the issuer origin', async () => {
    const issuer = 'https://sso.audit.internal/realms/audit-prod';
    const endpoint = `${issuer}/protocol/openid-connect/logout`;
    const fetchFn = fetchReturning(
      discoveryResponse({ issuer, end_session_endpoint: endpoint }),
    );
    await expect(
      resolveEndSessionEndpoint({
        issuer,
        allowLoopbackHttp: false,
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).resolves.toBe(endpoint);
  });

  it('rejects loopback HTTP when the caller does not allow it', async () => {
    await expectRejected(
      fetchReturning(discoveryResponse(validDocument())),
      false,
    );
  });

  it('uses the normalized loopback helper for trailing dots and mapped IPv6', async () => {
    const cases = [
      {
        issuer: 'http://localhost.:8180/realms/audit-dev',
        endpoint: 'http://localhost.:8180/realms/audit-dev/logout',
      },
      {
        issuer: 'http://[::ffff:7f00:1]:8180/realms/audit-dev',
        endpoint: 'http://[::ffff:7f00:1]:8180/realms/audit-dev/logout',
      },
    ];
    for (const { issuer, endpoint } of cases) {
      const fetchFn = fetchReturning(
        discoveryResponse({ issuer, end_session_endpoint: endpoint }),
      );
      await expect(
        resolveEndSessionEndpoint({
          issuer,
          allowLoopbackHttp: true,
          fetchFn: fetchFn as unknown as typeof fetch,
        }),
      ).resolves.toBe(endpoint);
    }
  });

  it('rejects non-loopback HTTP even in development', async () => {
    const issuer = 'http://sso.internal/realms/audit-dev';
    await expectRejected(
      fetchReturning(
        discoveryResponse({
          issuer,
          end_session_endpoint: `${issuer}/logout`,
        }),
      ),
      true,
      issuer,
    );
  });

  it('rejects an issuer mismatch', async () => {
    await expectRejected(
      fetchReturning(
        discoveryResponse({
          ...validDocument(),
          issuer: 'http://127.0.0.1:8180/realms/other',
        }),
      ),
    );
  });

  it('rejects endpoints on a different origin', async () => {
    await expectRejected(
      fetchReturning(
        discoveryResponse({
          ...validDocument(),
          end_session_endpoint: 'http://127.0.0.1:9999/realms/audit-dev/logout',
        }),
      ),
    );
  });

  it('rejects credentialed endpoints', async () => {
    await expectRejected(
      fetchReturning(
        discoveryResponse({
          ...validDocument(),
          end_session_endpoint: `http://user:pass@127.0.0.1:8180/realms/audit-dev/logout`,
        }),
      ),
    );
  });

  it('rejects missing, non-string and unparseable endpoints', async () => {
    for (const document of [
      { issuer: ISSUER },
      { issuer: ISSUER, end_session_endpoint: 42 },
      { issuer: ISSUER, end_session_endpoint: 'not a url' },
      { issuer: ISSUER, end_session_endpoint: 'ftp://127.0.0.1:8180/logout' },
    ]) {
      await expectRejected(fetchReturning(discoveryResponse(document)));
    }
  });

  it('rejects non-object and invalid JSON bodies', async () => {
    await expectRejected(fetchReturning(discoveryResponse([1, 2])));
    await expectRejected(
      fetchReturning(
        new Response('not-json', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
  });

  it('rejects non-2xx responses and network failures', async () => {
    await expectRejected(fetchReturning(discoveryResponse({}, 500)));
    await expectRejected(
      vi.fn().mockImplementation(() => Promise.reject(new TypeError('offline'))),
    );
  });

  it('rejects an invalid configured issuer', async () => {
    await expectRejected(
      fetchReturning(discoveryResponse(validDocument())),
      true,
      'not a url',
    );
  });

  it('rejects when the discovery request exceeds the timeout', async () => {
    const fetchFn = vi.fn().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    await expectRejected(fetchFn, true, ISSUER, 5);
  });

  it('never exposes provider details in the error message', async () => {
    const error = await resolveEndSessionEndpoint({
      issuer: ISSUER,
      allowLoopbackHttp: true,
      fetchFn: fetchReturning(discoveryResponse({}, 500)) as unknown as typeof fetch,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LogoutEndpointError);
    expect((error as Error).message).toBe(
      'The identity provider logout endpoint could not be validated.',
    );
    expect((error as Error).message).not.toContain('127.0.0.1');
  });

  it('uses the global fetch when none is injected', async () => {
    const globalFetch = vi.fn().mockResolvedValue(discoveryResponse(validDocument()));
    vi.stubGlobal('fetch', globalFetch);
    try {
      await expect(
        resolveEndSessionEndpoint({ issuer: ISSUER, allowLoopbackHttp: true }),
      ).resolves.toBe(ENDPOINT);
      expect(globalFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
