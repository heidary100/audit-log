/**
 * Explicit consumer acceptance-state initialization. The consumer gate fails
 * closed when its durable `lastAcceptedSequence` file is missing or corrupt, so
 * an operator must create it deliberately before the first start. This command
 * validates the consumer OS access/ownership contract, then creates the `0600`
 * state file exactly once; it refuses to reset an existing file. It prints only
 * the state path and initial sequence, never configuration or secrets.
 *
 * Usage: consumer:state:init [--confirm] [initial]
 *        consumer:state:init [--confirm] [--initial <n>]
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPolicyAttestationAccess } from '../src/broker/policy-attestation-access.js';
import { buildPolicyAttestationConsumerConfig } from '../src/broker/policy-attestation-runtime-config.js';
import { ConsumerAcceptanceState } from '../src/broker/consumer-acceptance-state.js';
import { resolveApplicationRoot } from '../src/config/paths.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolveApplicationRoot({ startDirectory: appDir });

loadEnv({
  path: [resolve(repositoryRoot, '.env.operator'), resolve(repositoryRoot, '.env')],
  quiet: true,
});

interface ParsedArguments {
  readonly confirmed: boolean;
  readonly initial: number;
}

function parseArguments(argv: readonly string[]): ParsedArguments {
  let confirmed = false;
  const sequenceArguments: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] as string;
    if (argument === '--confirm') {
      confirmed = true;
      continue;
    }
    if (argument === '--initial') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error('--initial requires a value');
      }
      sequenceArguments.push(value);
      index += 1;
      continue;
    }
    if (argument.startsWith('--initial=')) {
      sequenceArguments.push(argument.slice('--initial='.length));
      continue;
    }
    if (argument.startsWith('--')) {
      throw new Error(`Unknown option: ${argument}`);
    }
    sequenceArguments.push(argument);
  }
  if (sequenceArguments.length > 1) {
    throw new Error('at most one initial sequence may be provided');
  }
  const raw = sequenceArguments[0] ?? '0';
  if (!/^\d+$/.test(raw)) {
    throw new Error('initial sequence must be a non-negative safe integer');
  }
  const initial = Number(raw);
  if (!Number.isSafeInteger(initial)) {
    throw new Error('initial sequence must be a non-negative safe integer');
  }
  return { confirmed, initial };
}

async function main(): Promise<void> {
  const { confirmed, initial } = parseArguments(process.argv.slice(2));
  if (!confirmed) {
    throw new Error('consumer state initialization requires --confirm');
  }
  const config = buildPolicyAttestationConsumerConfig(process.env, {
    repositoryRoot,
  });
  await assertPolicyAttestationAccess(config);
  await new ConsumerAcceptanceState(config.consumerStatePath).initialize(initial);
  process.stdout.write(
    `Consumer acceptance state initialized at sequence ${initial}: ${config.consumerStatePath}\n`,
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Consumer state initialization failed: ${message}\n`);
  process.exitCode = 1;
});
