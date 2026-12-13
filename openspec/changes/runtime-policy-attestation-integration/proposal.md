# Proposal: Runtime Policy-Attestation Integration (Phase 2)

## Why

The Phase 1 policy-attestation protocol core is complete, reviewed and
deliberately unwired. The ingestion consumer still starts through the existing
B1 path (`consumer:start` / the one-shot management-API gate), so the H5
challenge/attestation protocol currently provides no runtime enforcement. Phase
2 needs a separate approved change to integrate the core into a dedicated
verifier runtime and a consumer startup gate without reopening the completed
Phase 1 implementation.

Two Phase 1 residuals must be addressed by this change: the same-uid directory
model is not a real OS boundary, and an external same-uid actor can displace a
successor lock in the documented double-replacement case. The signing-key
lifecycle (`T14`) remains an unresolved owner decision, so Phase 2 cannot claim
production acceptance.

## What Changes

- Add a dedicated verifier runtime process that uses the existing Phase 1 core:
  load the operator-only private key, initialize the filesystem store, durable
  sequence and lock, run the verifier loop, perform a read-only policy
  observation, and expose bounded health/readiness and audit signals. The
  verifier is not imported by the API or consumer.
- Add a consumer startup gate: create a challenge, wait for a verifier-signed
  **success** attestation, verify signature/key/binding/expiry/sequence, persist
  the last accepted sequence durably, update a monotonic freshness tracker, and
  only then start ingestion. Missing, mismatched, expired, replayed, invalid or
  timed-out evidence fails closed; there is no unverified fallback.
- Define the Phase 2 OS-level isolation contract: distinct verifier and consumer
  operating-system identities, operator-provisioned directory ownership/ACLs,
  verifier-only private key/sequence/lock storage, consumer-only acceptance
  state, and fail-closed startup when the required separation is absent. A
  same-uid development mode may exist only when explicitly labelled and must
  never be treated as production isolation.
- Resolve the external same-uid lock residual for production by requiring
  verifier-only lock storage and identity separation (or an equivalent OS
  advisory lock); do not claim the Phase 1 same-uid double-replacement case is
  solved without that enforcement.
- Define the verifier’s read-only policy probe and credential boundary: the
  verifier may use an operator-controlled read-only management credential; the
  consumer runtime receives no management credential and no private key. Reuse
  the B1 read-only verification code rather than duplicating policy logic.
- Define startup failure behavior, operator remediation, bounded audit/metrics,
  readiness/liveness, graceful shutdown and sequence/lock recovery.
- Keep the Phase 2 enforcement scope to a **startup gate**. Continuous
  post-startup policy-drift enforcement is explicitly out of scope and requires
  a separate decision.
- Document the runtime/DevOps handoff contract (commands, environment names,
  paths, identities, mounts, health checks) but **do not modify
  `infra/docker-compose.yml`**. Compose changes are DevOps-owned and require
  separate approval.
- Record `T14` as unresolved: key owner, custody, rotation authority,
  revocation, recovery and production authorization remain owner decisions.
  Phase 2 may be implemented only for development/synthetic use until `T14` is
  decided.
- Keep `bounded-internal-consumer-failures` separate. This change does not
  complete, replace or close its tasks 3.10, 5.5 or 5.6, and the owner must
  decide the relationship between the B1 one-shot gate and the Phase 2 gate.
- Do not reopen or rewrite the completed Phase 1 H5 implementation. If runtime
  integration reveals a protocol-level defect, it requires a separate approved
  change or an explicitly authorized update to the Phase 1 change.

## Capabilities

### New Capabilities

- `policy-attestation-runtime`: verifier runtime lifecycle, consumer startup
  enforcement, durable consumer acceptance state, OS-level isolation, failure
  behavior, observability and the Phase 2 operational contract.

### Modified Capabilities

- None. The Phase 1 `policy-attestation` protocol core remains as reviewed; the
  B1 `audit-event-ingestion` one-shot gate and its open tasks are unchanged.

## Impact

**Affected code (implementation phase, not this proposal):**

- A new verifier runtime entrypoint and configuration validation.
- A new consumer startup gate and durable consumer sequence store.
- Reuse of the existing Phase 1 modules in `apps/api/src/broker/` without
  rewriting their protocol behavior.
- Runtime audit/metrics/readiness hooks and operator runbook documentation.
- Unit, filesystem-permission, disposable-broker and end-to-end acceptance
  tests.

**Not changed:**

- `infra/docker-compose.yml`, `.env`, `.env.operator` or any DevOps-owned
  deployment file.
- The completed Phase 1 H5 modules, specs or tasks.
- The B1 change, its tasks 3.10/5.5/5.6 or its owner gates.
- Database schema/Prisma, canonical event/OpenAPI contracts, API/console
  behavior or `consumer:start` semantics in this change.

**Owner/DevOps gates:**

- `T14` signing-key lifecycle and production authorization.
- OS identity/ACL provisioning for distinct verifier and consumer uids.
- Compose/service wiring by DevOps, as a separate approved change.
- The relationship between the B1 one-shot gate and the Phase 2 startup gate.
