/**
 * Read-only policy-attestation fingerprint helper. It loads the operator probe
 * configuration, fetches the effective policy snapshot, verifies it with the
 * same reviewed code the verifier uses, and prints the expected binding and
 * canonical SHA-256 fingerprint for `POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT`.
 * It never creates, updates or deletes policy or topology.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPolicyAttestationProbeConfig } from '../src/broker/policy-attestation-runtime-config.js';
import { createPolicyService } from '../src/broker/policy-service.js';
import { observePolicyBinding } from '../src/broker/policy-verifier-probe.js';
import { resolveApplicationRoot } from '../src/config/paths.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolveApplicationRoot({ startDirectory: appDir });

loadEnv({
  path: [resolve(repositoryRoot, '.env.operator'), resolve(repositoryRoot, '.env')],
  quiet: true,
});

async function main(): Promise<void> {
  const config = buildPolicyAttestationProbeConfig(process.env);
  const observed = await observePolicyBinding({
    service: createPolicyService(config.probe),
    config: config.probe,
    expected: config.expected,
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        expectedBinding: observed.binding,
        policyFingerprint: observed.fingerprint,
      },
      null,
      2,
    )}\n`,
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Policy fingerprint helper failed: ${message}\n`);
  process.exitCode = 1;
});
