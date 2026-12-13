/**
 * Host/operator startup wrapper for the Phase 2 gated consumer. It loads only
 * the runtime `.env` (never `.env.operator`), strips operator-only variables
 * from the child environment and starts `scripts/consumer.ts`. The consumer
 * process owns the single authoritative policy-attestation startup gate; this
 * wrapper does not run the old B1 one-shot verification as a prerequisite.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGatedConsumer } from '../src/broker/consumer-startup.js';
import { resolveApplicationRoot } from '../src/config/paths.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const applicationRoot = resolveApplicationRoot({ startDirectory: appDir });

loadEnv({
  path: resolve(applicationRoot, '.env'),
  quiet: true,
});

const result = startGatedConsumer({ env: process.env, appDir });
if (result.verificationFailed) {
  process.stderr.write(`${result.message ?? 'Consumer startup failed'}\n`);
}
process.exitCode = result.exitCode;
