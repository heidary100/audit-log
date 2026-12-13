import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BROKER_POLICY_HELP,
  PolicyCliUsageError,
  parseBrokerPolicyArgs,
  runBrokerPolicyCli,
} from './policy-cli.js';
import type { PolicyOperatorConfig } from './policy-config.js';
import type { PolicyApplyResult } from './policy-service.js';

const repositoryRoot = '/tmp/opencode/policy-cli-root';

function applyResult(action: 'create' | 'merge'): PolicyApplyResult {
  return {
    plan: {
      action,
      policyName: 'policy-a',
      pattern: '^audit\\.events\\.ingest$',
      priority: 10,
      applyTo: 'quorum_queues',
      definition: { 'delayed-retry-type': 'failed' },
      previousDefinition: null,
    },
    verified: { policyName: 'policy-a', effectiveDefinition: {} },
  };
}

function env(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    RABBITMQ_POLICY_MANAGEMENT_URL: 'http://127.0.0.1:15672',
    RABBITMQ_POLICY_MANAGER_USER: 'audit-policy-manager',
    RABBITMQ_POLICY_MANAGER_PASSWORD: 'policy-manager-password',
    RABBITMQ_POLICY_AUDIT_FILE: '/tmp/opencode/audit-policy.jsonl',
    ...overrides,
  };
}

function capture() {
  const output: string[] = [];
  const errors: string[] = [];
  return {
    output,
    errors,
    write: (line: string) => output.push(line),
    writeError: (line: string) => errors.push(line),
  };
}

describe('parseBrokerPolicyArgs', () => {
  it.each([
    [[], 'help'],
    [['help'], 'help'],
    [['--help'], 'help'],
    [['-h'], 'help'],
    [['verify'], 'verify'],
    [['apply', 'init'], 'apply'],
    [['apply', 'existing'], 'apply'],
  ])('parses %j as %s', (argv, kind) => {
    expect(parseBrokerPolicyArgs(argv).kind).toBe(kind);
  });

  it('returns the apply mode', () => {
    expect(parseBrokerPolicyArgs(['apply', 'existing'])).toEqual({
      kind: 'apply',
      mode: 'existing',
    });
  });

  it.each([
    [['verify', 'extra']],
    [['apply']],
    [['apply', 'other']],
    [['apply', 'init', 'extra']],
    [['unknown']],
  ])('rejects the invalid argv %j', (argv) => {
    expect(() => parseBrokerPolicyArgs(argv)).toThrow(PolicyCliUsageError);
  });

  it('describes every command in the help text', () => {
    expect(BROKER_POLICY_HELP).toContain('apply init');
    expect(BROKER_POLICY_HELP).toContain('apply existing');
    expect(BROKER_POLICY_HELP).toContain('verify');
  });
});

describe('runBrokerPolicyCli', () => {
  it('prints help without building configuration', async () => {
    const output = capture();
    const createService = vi.fn();
    const code = await runBrokerPolicyCli(['help'], {
      env: {},
      repositoryRoot,
      createService,
      write: output.write,
      writeError: output.writeError,
    });
    expect(code).toBe(0);
    expect(createService).not.toHaveBeenCalled();
    expect(output.output).toEqual([BROKER_POLICY_HELP]);
  });

  it('reports a usage error on stderr and returns non-zero', async () => {
    const output = capture();
    const code = await runBrokerPolicyCli(['apply'], {
      env: {},
      repositoryRoot,
      createService: vi.fn(),
      write: output.write,
      writeError: output.writeError,
    });
    expect(code).toBe(1);
    expect(output.errors[0]).toMatch(/apply requires exactly init or existing/);
  });

  it('verifies with a read-only service and prints a sanitized summary', async () => {
    const output = capture();
    const verify = vi.fn(async () => ({ policyName: 'policy-a', effectiveDefinition: {} }));
    const apply = vi.fn();
    let captured: PolicyOperatorConfig | undefined;
    const code = await runBrokerPolicyCli(['verify'], {
      env: env(),
      repositoryRoot,
      createService: (config) => {
        captured = config;
        return { apply, verify };
      },
      write: output.write,
      writeError: output.writeError,
    });
    expect(code).toBe(0);
    expect(captured?.mode).toBe('verify');
    expect(verify).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    expect(output.output).toEqual(['Broker policy verified: policy=policy-a']);
    expect(output.output.join('')).not.toContain('policy-manager-password');
  });

  it('applies in init mode and prints the action', async () => {
    const output = capture();
    const apply = vi.fn(async () => applyResult('create'));
    const code = await runBrokerPolicyCli(['apply', 'init'], {
      env: env(),
      repositoryRoot,
      createService: () => ({ apply, verify: vi.fn() }),
      write: output.write,
      writeError: output.writeError,
    });
    expect(code).toBe(0);
    expect(output.output).toEqual([
      'Broker policy apply complete: mode=init action=create policy=policy-a',
    ]);
  });

  it('requires and passes the approval reference for existing mode', async () => {
    const output = capture();
    let captured: PolicyOperatorConfig | undefined;
    const code = await runBrokerPolicyCli(['apply', 'existing'], {
      env: env({ RABBITMQ_POLICY_APPROVAL_REFERENCE: 'AUDIT-REF' }),
      repositoryRoot,
      createService: (config) => {
        captured = config;
        return {
          apply: vi.fn(async () => applyResult('merge')),
          verify: vi.fn(),
        };
      },
      write: output.write,
      writeError: output.writeError,
    });
    expect(code).toBe(0);
    expect(captured?.mode).toBe('existing');
    expect(captured?.approvalReference).toBe('AUDIT-REF');
  });

  it('reports a configuration failure without echoing credentials', async () => {
    const output = capture();
    const code = await runBrokerPolicyCli(['verify'], {
      env: env({ RABBITMQ_POLICY_MANAGER_PASSWORD: '' }),
      repositoryRoot,
      createService: vi.fn(),
      write: output.write,
      writeError: output.writeError,
    });
    expect(code).toBe(1);
    expect(output.errors[0]).toContain('RABBITMQ_POLICY_MANAGER_PASSWORD is required');
    expect(output.errors[0]).not.toContain('secret');
  });

  it('reports Error and non-Error service failures', async () => {
    const output = capture();
    const errorCode = await runBrokerPolicyCli(['verify'], {
      env: env(),
      repositoryRoot,
      createService: () => ({
        apply: vi.fn(),
        verify: vi.fn(async () => {
          throw new Error('verify failed');
        }),
      }),
      write: output.write,
      writeError: output.writeError,
    });
    expect(errorCode).toBe(1);
    expect(output.errors.at(-1)).toBe('Broker policy command failed: verify failed');

    const stringCode = await runBrokerPolicyCli(['verify'], {
      env: env(),
      repositoryRoot,
      createService: () => {
        throw 'service string failure';
      },
      write: output.write,
      writeError: output.writeError,
    });
    expect(stringCode).toBe(1);
    expect(output.errors.at(-1)).toBe('Broker policy command failed: service string failure');
  });
});

describe('operator entrypoint isolation', () => {
  it('is not imported by the API or consumer entrypoints', () => {
    const api = readFileSync(resolve(process.cwd(), 'src/main.ts'), 'utf8');
    expect(api).not.toMatch(
      /policy-(service|cli|config|audit|attestation|verifier)|broker-policy/,
    );
    const consumer = readFileSync(
      resolve(process.cwd(), 'scripts/consumer.ts'),
      'utf8',
    );
    expect(consumer).not.toMatch(
      /policy-(service|cli|config|audit|verifier)|broker-policy/,
    );
  });

  it('the broker policy script loads only the operator environment', () => {
    const source = readFileSync(resolve(process.cwd(), 'scripts/broker-policy.ts'), 'utf8');
    expect(source).toContain('.env.operator');
    expect(source).not.toMatch(/resolve\(repositoryRoot, '\.env'\)/);
  });
});
