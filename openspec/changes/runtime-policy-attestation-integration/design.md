# Design

## Context

See `proposal.md` for motivation and
`specs/policy-attestation-runtime/spec.md` for the behavior contract. The Phase 1
H5 protocol core is complete, reviewed and unwired. The B1 change already has a
one-shot management-API verification gate (`runPolicyVerificationGate`) and an
open Compose/consumer task 3.10. The consumer currently starts through
`consumer:start`; no runtime verifier is deployed.

Phase 1 left two security residuals: the same-uid directory model is not a real
OS boundary, and an external same-uid actor can displace a successor lock in the
documented double-replacement case. `T14` (signing-key owner, custody, rotation,
revocation, recovery and Phase 2 authorization) remains open.

Constraints:

- Do not reopen or rewrite the completed Phase 1 H5 implementation.
- Do not modify `infra/docker-compose.yml`, `.env`, `.env.operator` or
  DevOps-owned deployment files.
- Do not close B1 tasks 3.10, 5.5 or 5.6.
- No management credential or private key in the consumer runtime.
- No production claim until `T14`, OS identity provisioning and DevOps wiring
  are approved.

## Goals / Non-Goals

**Goals:**

- Run the Phase 1 verifier as a dedicated runtime with a real read-only probe.
- Gate consumer startup on a verified success attestation with durable
  acceptance state and bounded failure behavior.
- Define and enforce an OS-level identity/directory contract that removes the
  same-uid and external lock residuals for production.
- Define the operational contract for DevOps without editing Compose.
- Keep Phase 1 and B1 unchanged.

**Non-Goals:**

- Continuous post-startup policy-drift enforcement.
- Compose/service deployment, image changes or DevOps-owned environment files.
- A new protocol, schema, signature algorithm or verifier state machine.
- Production key custody or production enablement.
- Closing B1 3.10/5.5/5.6 or deciding the B1 gate relationship unilaterally.
- Database, API or console behavior.

## Decisions

### D1 — Dedicated verifier process, consumer-side gate

The verifier runs as a separate process using the existing
`PolicyVerifierLoop`, private key loader, challenge store, sequence state and
lock. It is not imported by the API or consumer. A separate consumer startup
entrypoint creates the challenge, waits for a verified success using the Phase 1
helper and durable consumer sequence store, then starts ingestion.

Alternative considered: embed the verifier in the API or consumer. Rejected
because it would put the private key in the consumer/API trust boundary and
violate the Phase 1 separation.

### D2 — Startup-only enforcement

Phase 2 gates consumer startup. After a verified success, the consumer starts
ingestion and does not continuously re-attest. Post-startup policy drift is a
documented limitation and requires a separate decision/change.

Alternative considered: periodic re-attestation with automatic stop on
freshness lapse. Rejected for Phase 2 scope because it adds a new long-running
enforcement loop, failure semantics and operational behavior that the owner has
not approved. The Phase 1 tracker remains available for a future change.

### D3 — Durable consumer acceptance state

The consumer gate persists `lastAcceptedSequence` in a `0600` file using the
existing atomic-write pattern. Missing, corrupt, loosened or non-monotonic state
fails closed; operator recovery is documented. The state file is consumer-only
and is never readable by the verifier or another consumer.

Alternative considered: derive the sequence from the attestation directory.
Rejected because the directory contains multiple consumers/instances and is not
a durable consumer-owned acceptance record.

### D4 — OS identity and directory contract

The production contract uses distinct verifier and consumer uids and a shared
transport group:

- challenge directory: consumer-owned, group-shared, setgid, group-writable so
  the verifier can read and remove consumed challenges; one consumer per
  directory in Phase 2;
- attestation directory: verifier-owned, group-readable, **not**
  group-writable, so only the verifier writes attestations and the consumer can
  read them;
- private key, verifier sequence and lock: verifier-only `0700` parent; key
  exact `0400`/`0600`;
- public keyring: operator-provisioned, consumer-readable, not consumer-writable;
- consumer acceptance state: consumer-only `0700` parent.

Startup validates the actual uid/owner/mode contract and fails closed when it
does not match. A same-uid development mode is explicit, labelled and refused in
production. The external lock residual is removed for production because the
lock directory is verifier-only and a non-verifier uid cannot remove/replace it;
the same-uid development mode retains the documented residual and cannot be
treated as production isolation.

Alternative considered: rely on same-uid `0600` files and documentation.
Rejected because it does not create an OS boundary and leaves the Phase 1
residuals open.

### D5 — Read-only probe and credential boundary

The verifier performs its own read-only observation through the existing
management client/policy verification code with an operator-controlled
read-only credential. It never mutates policy or topology. The consumer receives
no management credential and no private key; the existing environment
sanitization is extended to the new private-key/verifier variables.

Alternative considered: put the management credential in the consumer. Rejected
because it violates the operator-only credential boundary and the Phase 1
threat model.

### D6 — Relationship to the B1 one-shot gate

The B1 one-shot gate and the Phase 2 startup gate are separate mechanisms. If
both are deployed, the B1 gate runs first and the Phase 2 gate runs before
ingestion; the owner must decide whether both remain authoritative or one
replaces the other. This change does not edit B1, does not close 3.10/5.5/5.6
and does not claim the Compose consumer is gated.

Alternative considered: replace the B1 gate in this change. Rejected because B1
is a separate approved change with open owner gates.

### D7 — T14 production gate

Phase 2 uses a development/synthetic key only until `T14` is decided. The
runtime refuses a production configuration without a recorded T14 decision and
does not claim production readiness. Key rotation/revocation/recovery procedures
are documented as operator requirements, not resolved organizational decisions.

### D8 — Compose and DevOps handoff

The change documents the runtime contract: commands, environment names, paths,
uids, directory modes, key/keyring locations, health checks and failure
behavior. It does not edit `infra/docker-compose.yml` or DevOps-owned files. A
separate approved DevOps change is required to deploy the verifier and change
the consumer command.

### D9 — Failure behavior and observability

The verifier and gate use the Phase 1 bounded failure codes. Startup failures
exit non-zero or report not-ready with an actionable reason; readiness is false
until a verified success. Audit/telemetry contains identifiers, result/reason
and duration only, with no keys, credentials, payloads, personal data,
exception text or stacks.

### D10 — Testing and Phase 1 preservation

Unit tests cover config, sequence, gate and failure mapping. Filesystem tests
cover the uid/owner/mode contract. Disposable-broker tests cover the real probe,
missing/mismatched policy, timeout, invalid signature, replay, lock contention
and sequence corruption. End-to-end tests cover success/failure startup and the
no-ingestion guarantee. The Phase 1 modules are reused as reviewed; a protocol
change requires separate approval.

## Risks / Trade-offs

- **Same-uid development mode is not isolation** → Explicit label, production
  refusal, and a documented residual; production requires distinct uids/ACLs.
- **External lock replacement** → Verifier-only lock directory/uid in
  production; same-uid development retains the documented residual.
- **Startup-only enforcement** → Post-startup policy drift is not detected;
  documented as a non-goal and a future change.
- **Consumer sequence corruption** → Fail closed with operator recovery; no
  silent reset.
- **Management credential in the verifier** → Read-only credential, verifier-only
  trust boundary, no consumer/API credential.
- **Key lifecycle unresolved** → `T14` gate blocks production; development-only
  key with explicit labelling.
- **Compose not wired** → Runtime contract only; deployment is not claimed
  complete until the separate DevOps change.
- **Filesystem/ACL variation** → Startup validation fails closed on mismatch;
  operator runbook documents the expected contract.
- **Key rotation during startup** → Bounded timeout and retry; operator
  procedure required; no stale-key acceptance.

## Migration Plan

Phase 2 is opt-in and unwired until implementation. There is no database or
broker migration. Rollback is a configuration/entrypoint revert; no persistent
data is deleted. Existing B1 one-shot gate behavior and Phase 1 files are
unchanged. Production enablement is blocked until T14, OS identity/ACL
provisioning and the DevOps change are approved.

## Open Questions

- `T14`: key owner, custody, rotation authority, revocation, recovery and
  production authorization (owner decision; blocks production).
- Should the B1 one-shot gate and the Phase 2 startup gate both run, or should
  one become authoritative? (Owner decision; both can coexist initially.)
- Will continuous post-startup enforcement be required later? (Separate
  decision/change; not Phase 2.)
- Exact uid/ACL and service topology (separate process vs container) are
  DevOps/owner decisions; the contract in D4 is the required shape.
- Multi-consumer challenge-directory layout (one consumer per directory in
  Phase 2; per-consumer subdirectories are a future extension).
