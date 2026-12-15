import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const configGet = vi.fn((key: string): unknown => {
    if (key === 'INGEST_VISIBILITY_LAG_SECONDS') {
      return 30;
    }
    if (key === 'INGEST_TRANSACTION_TIMEOUT_MS') {
      return 25_000;
    }
    return undefined;
  });
  const queryRaw = vi.fn(
    async (): Promise<Array<Record<string, unknown>>> => [{ transaction_timeout: '25s' }],
  );
  const provider = {
    get: configGet,
    $queryRaw: queryRaw,
  };
  const app = {
    disable: vi.fn(),
    enableShutdownHooks: vi.fn(),
    get: vi.fn(() => provider),
    listen: vi.fn(),
  };
  return {
    app,
    create: vi.fn(async (...args: unknown[]) => {
      void args;
      return app;
    }),
    configGet,
    queryRaw,
    log: vi.fn(),
    error: vi.fn(),
  };
});

vi.mock('@nestjs/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/core')>();
  return {
    ...actual,
    NestFactory: {
      create: mocks.create,
    },
  };
});

vi.mock('@nestjs/common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/common')>();
  return { ...actual, Logger: { log: mocks.log, error: mocks.error } };
});

// Importing main.ts executes the top-level `void main()` once, with the
// mocks above; nothing listens on a real port.
import { bootstrap, main } from '../src/main.js';

const originalExitCode = process.exitCode;

describe('bootstrap (main.ts)', () => {
  beforeEach(() => {
    mocks.configGet.mockImplementation((key: string): unknown => {
      if (key === 'INGEST_VISIBILITY_LAG_SECONDS') {
        return 30;
      }
      if (key === 'INGEST_TRANSACTION_TIMEOUT_MS') {
        return 25_000;
      }
      return undefined;
    });
    mocks.queryRaw.mockResolvedValue([{ transaction_timeout: '25s' }]);
  });

  afterEach(() => {
    vi.clearAllMocks();
    process.exitCode = originalExitCode;
  });

  it('creates the app with canonical routing, disables fingerprinting, enables shutdown hooks, and listens on 127.0.0.1 with the default port', async () => {
    await bootstrap();
    expect(mocks.create).toHaveBeenCalledOnce();
    const adapter = mocks.create.mock.calls[0]?.[1] as {
      getInstance(): { get(name: string): unknown };
    };
    expect(adapter.getInstance().get('case sensitive routing')).toBe(true);
    expect(adapter.getInstance().get('strict routing')).toBe(true);
    expect(mocks.app.disable).toHaveBeenCalledWith('x-powered-by');
    expect(mocks.app.enableShutdownHooks).toHaveBeenCalledOnce();
    expect(mocks.app.listen).toHaveBeenCalledOnce();
    expect(mocks.app.listen).toHaveBeenCalledWith(3100, '127.0.0.1');
    expect(mocks.configGet).toHaveBeenCalledWith('HOST', { infer: true });
    expect(mocks.log).toHaveBeenCalledWith(
      'Admin Audit Logging API listening on http://127.0.0.1:3100',
      'Bootstrap',
    );
  });

  it('uses the configured HOST for listen() and the startup log', async () => {
    mocks.configGet.mockImplementation((key: string): unknown => {
      if (key === 'PORT') {
        return 3100;
      }
      if (key === 'HOST') {
        return '0.0.0.0';
      }
      if (key === 'INGEST_VISIBILITY_LAG_SECONDS') {
        return 30;
      }
      if (key === 'INGEST_TRANSACTION_TIMEOUT_MS') {
        return 25_000;
      }
      return undefined;
    });
    await bootstrap();
    expect(mocks.configGet).toHaveBeenCalledWith('HOST', { infer: true });
    expect(mocks.app.listen).toHaveBeenCalledWith(3100, '0.0.0.0');
    expect(mocks.log).toHaveBeenCalledWith(
      'Admin Audit Logging API listening on http://0.0.0.0:3100',
      'Bootstrap',
    );
  });

  it('reads PORT from the ConfigService when it is set', async () => {
    mocks.configGet.mockImplementation((key: string): unknown => {
      if (key === 'PORT') {
        return 4123;
      }
      if (key === 'INGEST_VISIBILITY_LAG_SECONDS') {
        return 30;
      }
      if (key === 'INGEST_TRANSACTION_TIMEOUT_MS') {
        return 25_000;
      }
      return undefined;
    });
    await bootstrap();
    expect(mocks.configGet).toHaveBeenCalledWith('PORT', { infer: true });
    expect(mocks.app.listen).toHaveBeenCalledWith(4123, '127.0.0.1');
    expect(mocks.log).toHaveBeenCalledWith(
      'Admin Audit Logging API listening on http://127.0.0.1:4123',
      'Bootstrap',
    );
  });

  it('verifies PostgreSQL timeout settings at startup (PG 17+ and PG 16)', async () => {
    await bootstrap();
    expect(mocks.queryRaw).toHaveBeenCalledOnce();
    const call = mocks.queryRaw.mock.calls[0] as unknown as
      | [{ strings: string[] }]
      | undefined;
    expect(call?.[0]?.strings?.[0]).toContain("current_setting('server_version_num')");
    expect(call?.[0]?.strings?.[0]).toContain("current_setting('transaction_timeout', true)");

    mocks.queryRaw.mockResolvedValueOnce([
      {
        server_version_num: 160_004,
        transaction_timeout: null,
        statement_timeout: '25s',
        idle_in_transaction_session_timeout: '25s',
      },
    ]);
    await expect(bootstrap()).resolves.toBeUndefined();
  });

  it('fails startup when PostgreSQL reports a disabled transaction_timeout', async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ transaction_timeout: '0' }]);
    await expect(bootstrap()).rejects.toThrow(/must not be disabled/);
    expect(mocks.app.listen).not.toHaveBeenCalled();
  });

  it('falls back to the default port 3100 when PORT is missing', async () => {
    await bootstrap();
    expect(mocks.app.listen).toHaveBeenCalledWith(3100, '127.0.0.1');
    expect(mocks.log).toHaveBeenCalledWith(
      'Admin Audit Logging API listening on http://127.0.0.1:3100',
      'Bootstrap',
    );
  });

  it('main() resolves without touching the exit code after a successful bootstrap', async () => {
    await main();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(originalExitCode);
  });

  it('logs a structured error with the stack and sets exitCode=1 when bootstrap throws', async () => {
    const failure = new Error('configuration exploded');
    mocks.create.mockRejectedValueOnce(failure);
    await expect(main()).resolves.toBeUndefined();
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenCalledWith(
      { message: 'Application bootstrap failed', error: 'configuration exploded' },
      failure.stack,
      'Bootstrap',
    );
    expect(process.exitCode).toBe(1);
  });

  it('handles a non-Error rejection without a stack and still sets exitCode=1', async () => {
    mocks.create.mockRejectedValueOnce('plain rejection');
    await main();
    expect(mocks.error).toHaveBeenCalledWith(
      { message: 'Application bootstrap failed', error: 'plain rejection' },
      undefined,
      'Bootstrap',
    );
    expect(process.exitCode).toBe(1);
  });
});
