/**
 * Operator-only one-shot broker policy entrypoint. It loads ONLY
 * `.env.operator` (never the runtime `.env`), builds the dedicated
 * policy-manager configuration and delegates to covered src/broker modules. It
 * is never imported by the API or consumer runtime.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBrokerPolicyCli } from '../src/broker/policy-cli.js';
import { createPolicyService } from '../src/broker/policy-service.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(appDir, '../../..');

loadEnv({
  path: resolve(repositoryRoot, '.env.operator'),
  quiet: true,
});

void runBrokerPolicyCli(process.argv.slice(2), {
  env: process.env,
  repositoryRoot,
  createService: (config) => createPolicyService(config),
  write: (line) => process.stdout.write(`${line}\n`),
  writeError: (line) => process.stderr.write(`${line}\n`),
}).then((code) => {
  process.exitCode = code;
});
