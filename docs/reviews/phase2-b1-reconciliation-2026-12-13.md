# Phase 2 B1 Reconciliation — 2026-12-13

**Change:** `openspec/changes/runtime-policy-attestation-integration/`
**Owner authorization:** `docs/reviews/phase2-owner-authorization-2026-12-13.md`
**Scope:** implementation evidence only; this document does not close any B1
task or record owner acceptance.

## Authoritative startup gate

The Phase 2 per-process challenge/attestation mechanism is the single
authoritative consumer startup gate:

- `scripts/consumer.ts` strips operator-only variables and calls
  `runConsumerPolicyAttestationGate` (`src/broker/policy-attestation-consumer-runtime.ts`)
  before `ConsumerHealthServer` or `IngestionConsumer` starts.
- The gate creates a fresh challenge, waits for a verifier-signed **success**
  attestation, verifies signature/key/binding/expiry/sequence through the
  reviewed Phase 1 helper, and persists `lastAcceptedSequence` in the durable
  consumer acceptance state. Any failure aborts startup.
- `scripts/start-consumer-verified.ts` is now a thin wrapper that spawns the
  gated `scripts/consumer.ts` with a sanitized environment. It does not run the
  old B1 one-shot gate as a separate prerequisite.
- `consumer:start` and `consumer:start:verified` therefore each run the
  authoritative gate exactly once; neither path bypasses it.

## Relationship to the B1 one-shot gate

The B1 one-shot management-API gate (`runPolicyVerificationGate` /
`startVerifiedConsumer` in `src/broker/policy-startup.ts` and
`src/broker/consumer-startup.ts`) remains in the repository for the separate
`bounded-internal-consumer-failures` change and its tests. It is no longer
invoked by `scripts/start-consumer-verified.ts`.

If both mechanisms are deployed in the future, the B1 gate would run first and
the Phase 2 gate would run before ingestion. The owner must decide whether both
remain authoritative or one replaces the other. This change does not decide
that relationship and does not claim the Compose consumer is currently gated:
`infra/docker-compose.yml` is unchanged and still runs `consumer:start`, so
DevOps wiring is a separate approved change.

## B1 tasks and owner disposition

- B1 tasks 1.1, 3.10, 5.5 and 5.6 remain **open and unchecked**.
- No B1 change artifact, spec, task file or implementation file was modified to
  close these tasks.
- The owner must record the disposition of B1 task 3.10 relative to the
  authoritative H5 gate. No B1 owner acceptance is recorded here.

## Evidence

- `apps/api/src/broker/policy-attestation-consumer-runtime.ts` and its unit
  tests: composition, access validation, keyring loading, store/state
  initialization and gate invocation.
- `apps/api/src/broker/policy-consumer-gate.ts` and its unit tests: verified
  success, signed failure, timeout, replay, expired, wrong-instance, corrupt
  state, missing keyring, transport/permission failure and sequence persistence.
- `apps/api/src/broker/consumer-acceptance-state.ts` and its unit/race tests:
  atomic `0600` state, strict parsing, monotonic acceptance, explicit recovery.
- `apps/api/scripts/consumer.ts` and `apps/api/scripts/start-consumer-verified.ts`:
  single authoritative gate on every supported startup path.
- `apps/api/src/broker/policy-startup.spec.ts`,
  `apps/api/src/broker/consumer-startup.spec.ts`,
  `apps/api/src/broker/policy-consumer-verification.spec.ts` and
  `apps/api/src/broker/policy-cli.spec.ts`: sanitization and entrypoint
  isolation updated for Phase 2 without weakening the no-private-key /
  no-management-credential boundary.

## Known residuals

- Startup-only enforcement: post-startup policy drift is not detected
  (separate future decision).
- `T14` signing-key owner/custody/rotation/revocation/recovery and production
  authorization remain unresolved; production is refused without a recorded
  T14 decision reference.
- Same-uid development mode is labelled and refused in production, but it is
  not a real OS boundary; the external same-uid double-replacement residual
  remains for that mode.
- Bounded verifier/gate metrics (`audit_policy_attestation_total`,
  `audit_policy_verifier_ready`) and loopback verifier `/metrics` are now
  implemented; deployment and service wiring remain outside this change.
