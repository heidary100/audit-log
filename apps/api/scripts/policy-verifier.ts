/**
 * Dedicated Phase 2 policy verifier runtime. This is a thin composition
 * wrapper: configuration, key loading, the protocol loop, probe, audit mapping
 * and lifecycle live in covered `src` modules. The verifier is the only
 * process that loads the operator private key and management credential.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPolicyAttestationAccess } from '../src/broker/policy-attestation-access.js';
import { loadPrivateSigningKey } from '../src/broker/policy-attestation.js';
import { buildPolicyAttestationVerifierConfig } from '../src/broker/policy-attestation-runtime-config.js';
import { PolicyChallengeStore } from '../src/broker/policy-challenge-store.js';
import { createPolicyService } from '../src/broker/policy-service.js';
import { createVerifierHealthServer } from '../src/broker/policy-verifier-health.js';
import { resolveApplicationRoot } from '../src/config/paths.js';
import {
  PolicySequenceState,
  PolicyVerifierLock,
} from '../src/broker/policy-verifier-loop.js';
import { createReadOnlyPolicyProbe } from '../src/broker/policy-verifier-probe.js';
import {
  buildPolicyVerifierLoop,
  startPolicyVerifier,
  type PolicyVerifierRuntime,
} from '../src/broker/policy-verifier-runtime.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolveApplicationRoot({ startDirectory: appDir });

// Operator values win over the runtime file, as in the other operator scripts.
loadEnv({
  path: [resolve(repositoryRoot, '.env.operator'), resolve(repositoryRoot, '.env')],
  quiet: true,
});

async function main(): Promise<void> {
  const config = buildPolicyAttestationVerifierConfig(process.env, {
    repositoryRoot,
  });
  await assertPolicyAttestationAccess(config);
  const privateKey = await loadPrivateSigningKey(config.privateKeyPath);
  const store = new PolicyChallengeStore(
    config.challengeDirectory,
    config.attestationDirectory,
    {
      challengeDirectoryMode: config.challengeDirectoryMode,
      attestationDirectoryMode: config.attestationDirectoryMode,
      challengeDocumentMode: config.challengeDocumentMode,
      attestationDocumentMode: config.attestationDocumentMode,
      challengeExpectedUid: config.identity.consumerUid,
      attestationExpectedUid: config.identity.verifierUid,
    },
  );
  const sequence = new PolicySequenceState(config.verifierSequencePath);
  const lock = new PolicyVerifierLock(config.verifierLockPath);
  const probe = createReadOnlyPolicyProbe({
    service: createPolicyService(config.probe),
    config: config.probe,
    expected: config.expected,
    expectedFingerprint: config.expected.policyFingerprint,
  });
  const loop = buildPolicyVerifierLoop({
    config,
    store,
    sequence,
    lock,
    privateKey,
    probe,
    audit: {
      record: (record) => {
        process.stdout.write(`${JSON.stringify(record)}\n`);
      },
    },
  });
  const holder: { runtime?: PolicyVerifierRuntime } = {};
  const health = createVerifierHealthServer({
    host: config.healthHost,
    port: config.healthPort,
    isReady: () => holder.runtime?.isReady() ?? false,
  });
  holder.runtime = await startPolicyVerifier({ store, loop, lock, health });
  process.stdout.write(
    `Policy verifier started; health http://${config.healthHost}:${config.healthPort}/health/live\n`,
  );

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    await holder.runtime?.stop();
    process.stdout.write('Policy verifier stopped\n');
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Policy verifier startup failed: ${message}\n`);
  process.exitCode = 1;
});
