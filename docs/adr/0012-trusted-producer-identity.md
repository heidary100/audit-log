# ADR-0012: Trusted producer identity established by the broker

- **Status:** Proposed (new in Phase 1.5; developer approval pending). The broker mechanism is an open operations decision.
- **Date:** 2026-12-05

## Context

`source.product` is a field in the message body: any producer able to publish
can claim any product. Batches, conflict detection and any future read
scoping need an identity the producer cannot forge. Keycloak does not
authenticate RabbitMQ publishers (ADR-0005).

## Decision

- The service records a **`producerId`** for every stored event and
  rejection, derived only from a **broker-enforced** mechanism — never from
  the body.
- Candidate mechanism: RabbitMQ **validated user-ID**. The broker validates
  the `user_id` property *if it is set* (it must equal the connection's
  username); it does not add it when absent. Therefore producers must set it,
  the service **rejects messages without it**, and no producer account may
  hold the `impersonator` tag. Alternative: topic authorization binding each
  account to its own routing-key suffix. Selection is **[OPEN]**
  (operations).
- A **producer registry** (configuration) maps the broker identity to
  `producerId` and the `source.product` / `source.environment` values it
  may claim; mismatches are rejected and alerted.
- Batches are namespaced by `producerId`; read scoping, if adopted, uses
  `producerId`.
- Before production use, an integration test must show the broker refusing
  a forged `user_id`.

## Consequences

- **Positive:** spoofed product claims are detectable; batches of different
  producers cannot merge; an `eventId` reused by another producer is a
  detectable conflict.
- **Negative:** per-producer broker accounts and a registry to maintain;
  the guarantee depends on broker configuration (impersonator tag) and must
  be verified, not assumed.

## Alternatives considered

- Trust `source.product`: rejected — a claim, not an identity.
- Signed messages (producer keys): heavier key management; possible later.
- Keycloak tokens inside messages: rejected — the service would have to
  validate expiring tokens long after publication, and tokens must never be
  persisted.

## Phase 1.5 origin

Findings F-11 and F-34 in docs/reviews/phase-1.5-resolution.md.
