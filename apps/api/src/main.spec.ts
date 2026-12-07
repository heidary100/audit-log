import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const configGet = vi.fn();
  const app = {
    disable: vi.fn(),
    enableShutdownHooks: vi.fn(),
    get: vi.fn(() => ({ get: configGet })),
    listen: vi.fn(),
  };
  return {
    app,
    create: vi.fn(async () => app),
    configGet,
    log: vi.fn(),
    error: vi.fn(),
  };
});

vi.mock('@nestjs/core', () => ({
  NestFactory: {
    create: mocks.create,
  },
}));

vi.mock('@nestjs/common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/common')>();
  return { ...actual, Logger: { log: mocks.log, error: mocks.error } };
});

// Importing main.ts executes the top-level `void main()` once, with the
// mocks above; nothing listens on a real port.
import { bootstrap, main } from '../src/main.js';

const originalExitCode = process.exitCode;

describe('bootstrap (main.ts)', () => {
  afterEach(() => {
    vi.clearAllMocks();
    process.exitCode = originalExitCode;
  });

  it('creates the app, disables fingerprinting, enables shutdown hooks, and listens on 127.0.0.1 with the default port', async () => {
    await bootstrap();
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.app.disable).toHaveBeenCalledWith('x-powered-by');
    expect(mocks.app.enableShutdownHooks).toHaveBeenCalledOnce();
    expect(mocks.app.listen).toHaveBeenCalledOnce();
    expect(mocks.app.listen).toHaveBeenCalledWith(3100, '127.0.0.1');
    expect(mocks.log).toHaveBeenCalledWith(
      'Admin Audit Logging API listening on http://127.0.0.1:3100',
      'Bootstrap',
    );
  });

  it('reads PORT from the ConfigService when it is set', async () => {
    mocks.configGet.mockReturnValue(4123);
    await bootstrap();
    expect(mocks.configGet).toHaveBeenCalledWith('PORT', { infer: true });
    expect(mocks.app.listen).toHaveBeenCalledWith(4123, '127.0.0.1');
    expect(mocks.log).toHaveBeenCalledWith(
      'Admin Audit Logging API listening on http://127.0.0.1:4123',
      'Bootstrap',
    );
  });

  it('falls back to the default port 3100 when PORT is missing', async () => {
    mocks.configGet.mockReturnValue(undefined);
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
