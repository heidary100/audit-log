/**
 * Explicit verifier recovery commands. Neither command is automatic:
 * - `sequence:init [initial]` creates the verifier sequence and refuses to
 *   reset an existing file.
 * - `lock:recover` removes a stale verifier lock only after checking the
 *   recorded pid and requiring `--confirm`; a live lock is never removed.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPolicyAttestationAccess } from '../src/broker/policy-attestation-access.js';
import { buildPolicyAttestationVerifierConfig } from '../src/broker/policy-attestation-runtime-config.js';
import { PolicySequenceState } from '../src/broker/policy-verifier-loop.js';
import {
  initializeVerifierSequence,
  recoverStaleVerifierLock,
} from '../src/broker/policy-verifier-recovery.js';
import { resolveApplicationRoot } from '../src/config/paths.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolveApplicationRoot({ startDirectory: appDir });

loadEnv({
  path: [resolve(repositoryRoot, '.env.operator'), resolve(repositoryRoot, '.env')],
  quiet: true,
});

const HELP = [
  'Usage: policy-verifier-recovery <command> [--confirm]',
  '',
  'Commands:',
  '  sequence:init [initial]   Create the verifier sequence (refuses to reset)',
  '  lock:recover              Remove a stale verifier lock (checks the pid)',
  '',
  'Both commands require --confirm after the command name.',
].join('\n');

function confirmed(): boolean {
  return process.argv.includes('--confirm');
}

function initialSequence(arguments_: readonly string[]): number {
  const positionals: string[] = [];
  for (const argument of arguments_) {
    if (argument === '--confirm') {
      continue;
    }
    if (argument === '--initial') {
      throw new Error('use the positional form: sequence:init [initial]');
    }
    if (argument.startsWith('--')) {
      throw new Error(`Unknown option: ${argument}`);
    }
    positionals.push(argument);
  }
  if (positionals.length > 1) {
    throw new Error('at most one initial sequence may be provided');
  }
  const raw = positionals[0] ?? '0';
  if (!/^\d+$/.test(raw)) {
    throw new Error('initial sequence must be a non-negative safe integer');
  }
  const initial = Number(raw);
  if (!Number.isSafeInteger(initial)) {
    throw new Error('initial sequence must be a non-negative safe integer');
  }
  return initial;
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === undefined || command === 'help' || command === '--help') {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const config = buildPolicyAttestationVerifierConfig(process.env, {
    repositoryRoot,
  });
  if (command === 'sequence:init') {
    if (!confirmed()) {
      throw new Error('sequence initialization requires --confirm');
    }
    const initial = initialSequence(process.argv.slice(3));
    await assertPolicyAttestationAccess(config);
    await initializeVerifierSequence(
      new PolicySequenceState(config.verifierSequencePath),
      initial,
      true,
    );
    process.stdout.write(`Verifier sequence initialized at ${initial}\n`);
    return;
  }
  if (command === 'lock:recover') {
    if (!confirmed()) {
      throw new Error('stale lock recovery requires --confirm');
    }
    await assertPolicyAttestationAccess(config);
    const result = await recoverStaleVerifierLock({
      lockPath: config.verifierLockPath,
      confirmed: true,
    });
    process.stdout.write(
      result.recovered
        ? `Stale verifier lock removed for pid ${result.pid ?? 0}\n`
        : 'No verifier lock to recover\n',
    );
    return;
  }
  throw new Error(`Unknown recovery command: ${command}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Verifier recovery failed: ${message}\n`);
  process.exitCode = 1;
});
