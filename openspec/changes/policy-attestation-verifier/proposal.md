# Proposal: Policy Attestation Verifier (H5 Phase 1)

## Why

The repository contains an unwired policy-attestation protocol core
(`policy-attestation.ts`, `policy-challenge-store.ts`,
`policy-verifier-loop.ts`) that was implemented ahead of an approved
specification. Independent QA and security reviews found no runtime exposure
because no entrypoint imports it, but they also found a broken signed-failure
path, an attestation directory that can permanently wedge the verifier, an
unsafe unverified startup helper, and no owner-approved scenarios or signing-key
lifecycle. A specification is required before the core can be accepted or
wired into any runtime.

This change establishes that missing specification and authorizes remediation
of the Phase 1 protocol core only. It does not authorize consumer, API or
Compose integration; Phase 2 remains blocked.

## What Changes

- Add a `policy-attestation` capability describing the consumer challenge,
  read-only verifier observation, Ed25519-signed success/failure attestation,
  keyring/key rotation, secure filesystem transport, durable single-active
  verifier sequence, replay/expiry checks and bounded failure codes.
- Keep Phase 1 explicitly limited to the protocol core and unit tests. No
  consumer, API, Compose, `consumer:start`, broker policy mutation or runtime
  environment change is included.
- Correct the review findings in the core:
  - reclaim expired attestations and hostile challenge-directory entries so a
    full directory or one symlink/oversized document cannot permanently disable
    the verifier;
  - bind signed `binding_mismatch` failures to the challenge so the documented
    verification function accepts them, and add end-to-end failure verification;
  - replace the unverified "first attestation" startup helper with a
    keyring/challenge/instance/sequence-verified helper;
  - make lock release ownership-aware and make `stop()` wait for an in-flight
    iteration and pending sequence allocation before releasing the lock;
  - reject private-key material in the public keyring, enforce exact private-key
    modes, close read/lstat races, and verify pre-existing directory modes and
    ownership expectations;
  - validate `lastAcceptedSequence`, challenge lifetime and timing
    relationships; wire the monotonic expiry tracker from the signed
    `expiresAt`; reject expired challenges in the standalone signer;
  - map probe failures onto the declared bounded failure taxonomy and remove
    unreachable codes, or make each declared code reachable and tested;
  - bound the rate limiter and document that flooding bounds protect against
    accidental/cooperating writers, not a fully compromised consumer with
    directory write access.
- Add a canonical policy-document schema under `docs/schemas/` and link the
  runtime validators to it, so the protocol is not defined only by TypeScript
  code.
- Record the signing-key owner, custody, rotation, revocation and recovery
  decision as an open decision-register item. The technical rotation mechanism
  is specified, but the organizational decision is not invented here.
- Preserve every existing guarantee: at-least-once delivery, each `eventId`
  stored at most once, no exactly-once claim, no HMAC identifier storage (T5),
  no producer fault isolation (R-02) and no post-commit durability claim
  (R-03).

## Capabilities

### New Capabilities

- `policy-attestation`: consumer challenge and verifier-signed attestation
  protocol, key custody/rotation, filesystem transport security, durable
  single-active verifier sequence, replay/expiry and bounded failure behavior.

### Modified Capabilities

- None. The existing `audit-event-ingestion` one-shot verification gate and its
  remaining task 3.10 are unchanged by this proposal; Phase 2 would need a
  separate change if the attestation mechanism is adopted as the runtime gate.

## Impact

**Affected code (Phase 1 only):**

- `apps/api/src/broker/policy-attestation.ts`
- `apps/api/src/broker/policy-challenge-store.ts`
- `apps/api/src/broker/policy-consumer-verification.ts`
- `apps/api/src/broker/policy-verifier-loop.ts`
- Their adjacent `*.spec.ts` files.
- Contract fixtures/tests under `packages/contracts/test/` and the canonical
  schema `docs/schemas/policy-attestation.v1.schema.json`.
- Documentation: `docs/security.md`, `docs/development.md`,
  `docs/decision-register.md` and the new canonical schema under
  `docs/schemas/`.

**Not changed:**

- `infra/docker-compose.yml`, `.env`, `.env.operator`, `consumer:start`,
  `apps/api/src/main.ts`, `app.module.ts` and broker/persistent state.
- Database schema, Prisma migrations, the canonical event schema and the
  OpenAPI contract.
- The approved one-shot verification gate, task 3.10, main specs and ADR
  statuses.

**Owner gates:**

- Signing-key owner, custody, rotation, revocation and recovery (new open
  decision).
- Any Phase 2 runtime/Compose integration and any application of policy to the
  existing development broker.
