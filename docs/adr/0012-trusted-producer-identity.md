# ADR-0012: Trusted producer identity established by the broker

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval. The broker mechanism is an open operations decision (T1) and a **production blocker**. |
| **Dates** | Proposed 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0005](0005-keycloak-authentication.md), [ADR-0008](0008-bulk-events-batch-summary.md), [security.md §2](../security.md#2-trusted-producer-identity), [messaging.md §7](../messaging.md#7-producer-identity-at-the-broker) |

## Context and problem

`source.product` is a field in the message body, so any producer able to
publish can claim any product. Batches, conflict detection and any future
read scoping need an identity the producer cannot forge. Keycloak does not
authenticate RabbitMQ publishers (ADR-0005).

## Decision

- The service records a **`producerId`** for every stored event and
  rejection, derived only from a **broker-enforced** mechanism and never
  from the body.
- Candidate mechanism: RabbitMQ **validated user-ID**. The broker validates
  the `user_id` property *if it is set*: it must equal the connection's
  username. The broker does not add the property when it is absent.
  Therefore:
  - producers must set it;
  - the service **rejects messages without it**;
  - no producer account may hold the `impersonator` tag.
- Alternative mechanism: topic authorization that binds each account to its
  own routing-key suffix. Selection is an **Open question** (T1,
  operations).
- A **producer registry** (configuration) maps the broker identity to a
  `producerId` and to the `source.product` / `source.environment` values it
  may claim. Mismatches are rejected and alerted.
- Batches are namespaced by `producerId`. Read scoping, if adopted, uses
  `producerId`.
- Before production use, an integration test must show the broker refusing
  a forged `user_id`.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| Trust `source.product` | Rejected | A claim, not an identity |
| Signed messages (producer keys) | Possible later | Heavier key management |
| Keycloak tokens inside messages | Rejected | The service would validate expiring tokens long after publication, and tokens must never be persisted |

## Rationale

The broker already authenticates every connection. Validated user-ID turns
that authentication into a per-message identity at almost no cost, provided
the configuration rules hold.

## Consequences

- **Positive:** spoofed product claims are detectable; batches of different
  producers cannot merge; an `eventId` reused by another producer is a
  detectable conflict.
- **Negative:** per-producer broker accounts and a registry to maintain. The
  guarantee depends on broker configuration (the impersonator tag, and no
  federation with `trust-user-id`) and must be verified, not assumed.

## Security and operational implications

- An account with the `impersonator` tag, or a federation link with
  `trust-user-id`, defeats the guarantee. Federation is excluded from the
  MVP.
- Choosing topic authorization changes the topology: bindings would have to
  match per-producer routing-key suffixes
  ([messaging.md §7](../messaging.md#7-producer-identity-at-the-broker)).
- If login/logout events come from a Keycloak event listener (T2), that
  listener is a producer and needs its own account and registry entry.

## Dependencies

RabbitMQ broker account management (operations); the registry file format
(defined at implementation); the environment taxonomy (O4).

## Open questions

T1 (mechanism and account setup), O4 (environments), T2 (Keycloak as a
possible producer).

## Revision history

- Phase 1.5: created from findings F-11 and F-34 in the
  [Phase 1.5 report](../reviews/phase-1.5-resolution.md).
- 2026-12-06: restructured; operational implications made explicit.
