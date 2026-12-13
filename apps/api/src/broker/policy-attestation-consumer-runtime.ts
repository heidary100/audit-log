import type { KeyObject } from 'node:crypto';
import { assertPolicyAttestationAccess } from './policy-attestation-access.js';
import { loadPublicKeyring } from './policy-attestation.js';
import {
  buildPolicyAttestationConsumerConfig,
  type PolicyAttestationConsumerConfig,
} from './policy-attestation-runtime-config.js';
import { ConsumerAcceptanceState } from './consumer-acceptance-state.js';
import { PolicyChallengeStore } from './policy-challenge-store.js';
import {
  runPolicyAttestationGate,
  type ConsumerGateStore,
  type PolicyConsumerGateAuditEvent,
  type PolicyConsumerGateDependencies,
  type PolicyConsumerGateResult,
} from './policy-consumer-gate.js';
import type { PolicyAttestationSleeper } from './policy-consumer-verification.js';

/**
 * Consumer-side composition of the policy-attestation startup gate. It builds
 * the consumer-only configuration, validates the OS access contract, loads the
 * public keyring (never a private key), initializes the transport and durable
 * acceptance state, and runs the gate. It receives no management credential.
 */

export interface ConsumerGateStoreWithInit extends ConsumerGateStore {
  initialize(): Promise<void>;
}

export interface ConsumerAttestationRuntimeDependencies {
  readonly loadKeyring?: (
    path: string,
  ) => Promise<ReadonlyMap<string, KeyObject>>;
  readonly createStore?: (
    config: PolicyAttestationConsumerConfig,
  ) => ConsumerGateStoreWithInit;
  readonly createState?: (path: string) => ConsumerAcceptanceState;
  readonly runGate?: (
    dependencies: PolicyConsumerGateDependencies,
  ) => Promise<PolicyConsumerGateResult>;
  readonly now?: () => Date;
  readonly monotonicNow?: () => number;
  readonly sleeper?: PolicyAttestationSleeper;
  readonly audit?: (
    event: PolicyConsumerGateAuditEvent,
  ) => void | Promise<void>;
}

export interface ConsumerAttestationRuntimeOptions
  extends ConsumerAttestationRuntimeDependencies {
  readonly env: NodeJS.ProcessEnv;
  readonly repositoryRoot: string;
}

export interface ConsumerAttestationRuntimeResult {
  readonly config: PolicyAttestationConsumerConfig;
  readonly result: PolicyConsumerGateResult;
}

export async function runConsumerPolicyAttestationGate(
  options: ConsumerAttestationRuntimeOptions,
): Promise<ConsumerAttestationRuntimeResult> {
  const config = buildPolicyAttestationConsumerConfig(options.env, {
    repositoryRoot: options.repositoryRoot,
  });
  await assertPolicyAttestationAccess(config);
  const loadKeyring = options.loadKeyring ?? loadPublicKeyring;
  const keyring = await loadKeyring(config.publicKeyringPath);
  const store =
    options.createStore?.(config) ??
    new PolicyChallengeStore(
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
  await store.initialize();
  const acceptanceState =
    options.createState?.(config.consumerStatePath) ??
    new ConsumerAcceptanceState(config.consumerStatePath);
  const runGate = options.runGate ?? runPolicyAttestationGate;
  const result = await runGate({
    store,
    keyring,
    acceptanceState,
    expected: config.expected,
    replicaId: config.replicaId,
    timing: config.timing,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.monotonicNow === undefined
      ? {}
      : { monotonicNow: options.monotonicNow }),
    ...(options.sleeper === undefined ? {} : { sleeper: options.sleeper }),
    ...(options.audit === undefined ? {} : { audit: options.audit }),
  });
  return { config, result };
}
