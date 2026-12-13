import { spawnSync } from 'node:child_process';
import { RUNTIME_OPERATOR_ONLY_KEYS } from '../config/env.validation.js';
import { POLICY_OPERATOR_ONLY_KEYS } from './policy-config.js';
import { POLICY_ATTESTATION_OPERATOR_ONLY_KEYS } from './policy-attestation-runtime-config.js';

export class PolicyVerificationGateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyVerificationGateError';
  }
}

export interface SpawnResult {
  readonly status: number | null;
}

export interface SpawnOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly stdio: 'inherit';
  readonly cwd?: string;
}

export type SpawnFunction = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => SpawnResult;

export function spawnInherit(
  command: string,
  args: readonly string[],
  options: SpawnOptions,
): SpawnResult {
  const result = spawnSync(command, [...args], {
    stdio: options.stdio,
    env: options.env,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  });
  return { status: result.status };
}

const defaultSpawn = spawnInherit;

/**
 * Runtime environment for the long-running consumer: every operator-only key
 * (policy management, broker administrator, migration, Keycloak bootstrap and
 * Grafana) is removed before the child starts.
 */
const CONSUMER_FORBIDDEN_KEYS = [
  ...RUNTIME_OPERATOR_ONLY_KEYS,
  ...POLICY_OPERATOR_ONLY_KEYS,
  ...POLICY_ATTESTATION_OPERATOR_ONLY_KEYS,
] as const;

export function sanitizeConsumerEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = { ...env };
  for (const key of CONSUMER_FORBIDDEN_KEYS) {
    delete sanitized[key];
  }
  return sanitized;
}

/**
 * Remove operator-only keys from a process environment in place. The consumer
 * runtime calls this before reading configuration so a private key or
 * management credential inherited from the parent cannot be observed.
 */
export function stripConsumerOperatorEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): void {
  for (const key of CONSUMER_FORBIDDEN_KEYS) {
    delete env[key];
  }
}

export interface PolicyVerificationGateOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly spawn?: SpawnFunction;
}

/**
 * One-shot startup gate: run `broker-policy verify` with the operator
 * environment and return the sanitized consumer environment. A missing or
 * mismatched policy throws, so the consumer never starts.
 */
export function runPolicyVerificationGate(
  options: PolicyVerificationGateOptions,
): NodeJS.ProcessEnv {
  const spawn = options.spawn ?? defaultSpawn;
  const result = spawn(options.command, options.args, {
    env: options.env,
    stdio: 'inherit',
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  });
  if (result.status !== 0) {
    throw new PolicyVerificationGateError(
      'Broker effective-policy verification failed; the ingestion consumer will not start. Run "pnpm -C apps/api broker:policy:verify" and apply the remediation it reports.',
    );
  }
  return sanitizeConsumerEnvironment(options.env);
}
