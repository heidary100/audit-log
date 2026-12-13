import type { PolicyOperatorConfig, PolicyMode } from './policy-config.js';
import { buildPolicyOperatorConfig } from './policy-config.js';
import type { PolicyService } from './policy-service.js';

export class PolicyCliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyCliUsageError';
  }
}

export type BrokerPolicyCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'apply'; readonly mode: 'init' | 'existing' }
  | { readonly kind: 'verify' };

export const BROKER_POLICY_HELP = [
  'Usage: broker-policy <command>',
  '',
  'Commands:',
  '  apply init       Create the managed delayed-retry policy when no regular policy matches',
  '  apply existing   Merge delayed retry into exactly one approved existing policy (requires',
  '                   RABBITMQ_POLICY_APPROVAL_REFERENCE)',
  '  verify           Read-only effective-policy verification (startup gate)',
  '  help             Show this help',
].join('\n');

export function parseBrokerPolicyArgs(argv: readonly string[]): BrokerPolicyCommand {
  const first = argv[0];
  if (first === undefined || first === 'help' || first === '--help' || first === '-h') {
    return { kind: 'help' };
  }
  if (first === 'verify') {
    if (argv.length !== 1) {
      throw new PolicyCliUsageError('verify takes no additional arguments');
    }
    return { kind: 'verify' };
  }
  if (first === 'apply') {
    const mode = argv[1];
    if (mode !== 'init' && mode !== 'existing') {
      throw new PolicyCliUsageError('apply requires exactly init or existing');
    }
    if (argv.length !== 2) {
      throw new PolicyCliUsageError('apply takes only a mode argument');
    }
    return { kind: 'apply', mode };
  }
  throw new PolicyCliUsageError(`Unknown broker policy command: ${first}`);
}

export interface PolicyCliDependencies {
  readonly env: NodeJS.ProcessEnv;
  readonly repositoryRoot: string;
  readonly createService: (
    config: PolicyOperatorConfig,
  ) => Pick<PolicyService, 'apply' | 'verify'>;
  readonly write?: (line: string) => void;
  readonly writeError?: (line: string) => void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Thin, sanitized operator CLI. It never prints credentials, request headers or
 * connection URLs; only the action, policy name and outcome.
 */
export async function runBrokerPolicyCli(
  argv: readonly string[],
  dependencies: PolicyCliDependencies,
): Promise<number> {
  let command: BrokerPolicyCommand;
  try {
    command = parseBrokerPolicyArgs(argv);
  } catch (error) {
    dependencies.writeError?.(`Broker policy command failed: ${messageOf(error)}`);
    return 1;
  }

  if (command.kind === 'help') {
    dependencies.write?.(BROKER_POLICY_HELP);
    return 0;
  }

  try {
    const mode: PolicyMode = command.kind === 'verify' ? 'verify' : command.mode;
    const config = buildPolicyOperatorConfig(dependencies.env, {
      mode,
      repositoryRoot: dependencies.repositoryRoot,
    });
    const service = dependencies.createService(config);
    if (command.kind === 'verify') {
      const result = await service.verify();
      dependencies.write?.(`Broker policy verified: policy=${result.policyName}`);
    } else {
      const result = await service.apply();
      dependencies.write?.(
        `Broker policy apply complete: mode=${command.mode} action=${result.plan.action} policy=${result.plan.policyName}`,
      );
    }
    return 0;
  } catch (error) {
    dependencies.writeError?.(`Broker policy command failed: ${messageOf(error)}`);
    return 1;
  }
}
