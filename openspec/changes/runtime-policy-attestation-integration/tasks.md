# Tasks

## 1. Approval and validation

- [x] 1.1 Obtain explicit owner approval of this Phase 2 change, including the
  startup-only scope, OS identity contract, T14 gate and B1 separation; record
  the approval reference and verify no implementation starts before it.
  Evidence: `docs/reviews/phase2-owner-authorization-2026-12-13.md`.
- [x] 1.2 Run `DO_NOT_TRACK=1 pnpm exec openspec validate --strict --all` and
  verify this change is valid before any implementation task begins.
  Evidence: strict validation passed 18/18 before implementation.

## 2. Verifier runtime

- [x] 2.1 Add verifier configuration validation for the private key, public
  keyring, challenge/attestation paths, expected binding, sequence/lock paths,
  timings and read-only probe credential; verify invalid, missing or
  consumer-visible management/private-key configuration fails closed.
- [x] 2.2 Add the dedicated verifier entrypoint that loads the key, initializes
  the store/sequence/lock, runs the Phase 1 loop, exposes bounded
  readiness/liveness and shuts down gracefully; verify the API and consumer do
  not import it.
- [x] 2.3 Implement the verifier’s real read-only policy probe using the existing
  read-only verification code; map bounded failures to the Phase 1 taxonomy and
  verify no policy/topology mutation is possible.
- [x] 2.4 Enforce the verifier’s OS identity, directory ownership/mode and
  key/state/lock parent contract; verify mismatch fails closed, the same-uid
  development mode is explicit and production refuses it.

## 3. Consumer startup gate

- [x] 3.1 Add the durable consumer `lastAcceptedSequence` store with atomic
  `0600` writes, monotonic checks and fail-closed corruption handling; verify
  restart persistence, replay rejection and explicit operator initialization via
  the runnable `pnpm -C apps/api consumer:state:init` surface (an existing file
  is never reset).
- [x] 3.2 Add the consumer gate that creates a challenge, waits for a verified
  **success** attestation, updates the required freshness tracker and starts
  ingestion only on success; verify signed failures, invalid evidence, expiry,
  replay and timeout prevent startup.
- [x] 3.3 Add bounded actionable gate errors and readiness behavior; verify
  there is no production bypass or unverified fallback and ingestion is never
  reported ready before a success.
- [x] 3.4 Extend environment sanitization so the consumer receives no private
  key, verifier state or management credential; verify the child environment
  and runtime cannot read the signing key or manage policy.

## 4. OS isolation and T14

- [x] 4.1 Implement the production distinct-uid/ACL contract: consumer-writable
  challenge directory, verifier-writable/consumer-readable attestation
  directory, verifier-only key/sequence/lock, consumer-only acceptance state;
  verify each boundary and fail closed on mismatch.
- [x] 4.2 Remediate the external same-uid lock residual for production with
  verifier-only lock storage or an equivalent OS advisory lock; verify a
  non-verifier cannot remove/replace the lock and document the same-uid
  development residual.
- [x] 4.3 Add the T14 production gate: development/synthetic key only until the
  owner records key owner/custody/rotation/revocation/recovery; verify a
  production configuration is refused and the operator runbook covers rotation
  and recovery.

## 5. DevOps and B1 boundaries

- [x] 5.1 Document the runtime/DevOps contract (commands, environment names,
  paths, uids, modes, mounts, health checks, failure behavior); verify
  `infra/docker-compose.yml` and DevOps-owned files are unchanged and a separate
  approved DevOps change is required. Evidence:
  `docs/reviews/phase2-runtime-handoff-2026-12-13.md` and
  `docs/reviews/phase2-b1-reconciliation-2026-12-13.md`; Compose is unchanged.
- [x] 5.2 Record the B1 separation: tasks 3.10, 5.5 and 5.6 remain unchecked,
  no B1 file is modified, and the owner must decide whether the B1 one-shot gate
  and the Phase 2 startup gate both run or one becomes authoritative.

## 6. Observability

- [x] 6.1 Add bounded verifier/gate audit, metrics and readiness; verify only
  identifiers, result/reason and duration are recorded, with no credentials,
  keys, policy payloads, message bodies, personal data, exception text or
  stacks. Evidence: `audit_policy_attestation_total{result=success|failure|
  timeout|error}` and `audit_policy_verifier_ready` in
  `metrics.registry.ts`; gate increments in `policy-consumer-gate.ts`; verifier
  readiness and loopback `/metrics` in `policy-verifier-runtime.ts` /
  `policy-verifier-health.ts`; bounded audit mapping in
  `sanitizeVerifierAuditEvent`; unit tests in `policy-consumer-gate.spec.ts`,
  `policy-verifier-runtime.spec.ts`, `policy-verifier-health.spec.ts` and
  `metrics.registry.spec.ts`.

## 7. Tests and review

- [x] 7.1 Add unit tests for verifier config, consumer sequence state, gate
  success/failure mapping, environment sanitization and readiness; verify
  boundary and failure paths, not happy paths only.
- [x] 7.2 Add filesystem permission tests for the distinct-uid/ACL contract,
  key/state/lock ownership and fail-closed mismatch; verify the same-uid
  development mode is labelled and refused in production.
- [x] 7.3 Add disposable-broker integration tests for the real read-only probe
  (matching policy, missing policy, mismatched policy/fingerprint) and one
  probe → verifier loop → consumer gate success E2E; verify no persistent
  broker/volume is touched. Timeout, invalid signature, replay, lock contention
  and sequence corruption are unit-tested rather than disposable-tested.
  Evidence: `apps/api/test/broker-disposable/policy-attestation.spec.ts`
  (4 disposable tests) and the corresponding unit specs.
- [x] 7.4 Add end-to-end startup tests proving a verified success starts
  ingestion and every failure prevents ingestion/readiness; verify no unverified
  fallback. Evidence: `consumer-startup-order.spec.ts` proves the gate call
  precedes `new IngestionConsumer`, `createAmqplibConsumerAdapter` and
  `consumer.start`, and that the B1 one-shot gate is not a second prerequisite;
  the combined readiness test in `consumer-health-server.spec.ts` requires both
  initialization and `isPolicyAttested`; the disposable suite runs the real
  probe → verifier loop → consumer gate end to end.
- [x] 7.5 Run `pnpm -C apps/api test:coverage`, `pnpm typecheck`, `pnpm lint`,
  `pnpm contract` and strict OpenSpec validation; verify 100% global/per-file
  coverage, no threshold/exclusion changes and no skipped required test.
- [x] 7.6 Request independent `qa-reviewer` and `security-reviewer` reviews;
  verify findings are resolved or explicitly owner-accepted and no
  milestone-completion claim is made before both reviews finish. Evidence:
  independent QA/security re-reviews on 2026-12-13 found no blocker/high;
  proxy, consumer-state, fingerprint, recovery, CI and documentation findings
  were fixed and re-inspected. Remaining CI/browser-evidence mediums are
  recorded in `docs/reviews/phase2-peer-review-remediation-2026-12-13.md` and
  remain owner/DevOps-gated; no milestone-completion or production-readiness
  claim is made.

## Workflow follow-up

- Owner acceptance and any spec sync/archive require explicit authorization;
  this planning change does not authorize them.
- The separate DevOps Compose/service change requires its own approval.
- B1 tasks 3.10, 5.5 and 5.6 remain owner-gated and separate.
- The completed Phase 1 H5 implementation is not reopened by this change.
- Continuous post-startup enforcement, if required, is a separate decision and
  change.
