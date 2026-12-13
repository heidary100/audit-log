import {
  PolicyVerificationGateError,
  runPolicyVerificationGate,
  sanitizeConsumerEnvironment,
  spawnInherit,
  type SpawnFunction,
  type SpawnResult,
} from './policy-startup.js';

export interface ConsumerStartupOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly appDir: string;
  readonly spawn?: SpawnFunction;
}

export interface ConsumerStartupResult {
  readonly exitCode: number;
  readonly verificationFailed: boolean;
  readonly message?: string;
}

/**
 * Host/operator consumer startup:
 * 1. run the read-only policy verification gate with the operator environment;
 * 2. only on success, start the consumer with the sanitized environment;
 * 3. return the child exit code (or a verification failure without starting).
 */
export function startVerifiedConsumer(options: ConsumerStartupOptions): ConsumerStartupResult {
  const spawn = options.spawn ?? spawnInherit;
  let consumerEnv: NodeJS.ProcessEnv;
  try {
    consumerEnv = runPolicyVerificationGate({
      env: options.env,
      command: 'pnpm',
      args: ['exec', 'tsx', 'scripts/broker-policy.ts', 'verify'],
      cwd: options.appDir,
      spawn,
    });
  } catch (error) {
    const message =
      error instanceof PolicyVerificationGateError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error);
    return { exitCode: 1, verificationFailed: true, message };
  }

  const consumer = spawn('pnpm', ['exec', 'tsx', 'scripts/consumer.ts'], {
    env: consumerEnv,
    stdio: 'inherit',
    cwd: options.appDir,
  });
  return { exitCode: consumer.status ?? 1, verificationFailed: false };
}

export interface GatedConsumerStartupOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly appDir: string;
  readonly spawn?: SpawnFunction;
}

/**
 * Phase 2 host/operator startup: run the gated consumer in a sanitized
 * environment. The consumer process itself owns the authoritative
 * policy-attestation startup gate, so this wrapper never runs a second
 * prerequisite and never loads operator credentials.
 */
export function startGatedConsumer(
  options: GatedConsumerStartupOptions,
): ConsumerStartupResult {
  const spawn = options.spawn ?? spawnInherit;
  let consumer: SpawnResult;
  try {
    consumer = spawn('pnpm', ['exec', 'tsx', 'scripts/consumer.ts'], {
      env: sanitizeConsumerEnvironment(options.env),
      stdio: 'inherit',
      cwd: options.appDir,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { exitCode: 1, verificationFailed: true, message };
  }
  return { exitCode: consumer.status ?? 1, verificationFailed: false };
}
