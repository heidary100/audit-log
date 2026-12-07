# MVP Scope, Acceptance Criteria, and Deferred Features

> **Document status:** Proposed — authoritative for MVP scope, acceptance
> criteria and deferred features. Last revised 2026-12-07 (M3: AC-09 cursor
> signing/rotation, AC-12 identifier-search deferral and production-safeguard
> acceptance added; no scope expansion).

This document defines the first runnable demo. The owner authorized the M1
foundation scope, and implementation started on 2026-12-06. **The MVP is a
demonstration slice, not a production release.** The production blockers in
the [decision register](decision-register.md) remain open after it.

## 1. Goal

> producer → RabbitMQ → ingestion (identify → limit → validate → authorize →
> redact → dedupe/persist) → PostgreSQL → Keycloak-authenticated REST query →
> metrics endpoint.

## 2. In scope

1. NestJS modular monolith scaffold (Phase 2).
2. Isolated local infrastructure via Docker Compose: own PostgreSQL and
   RabbitMQ (quorum queue; RabbitMQ 4.4.1 proposed, ≥ 4.3 required); no
   other project's containers; non-conflicting ports; single-node development
   quorum group size `1` only ([development.md §2.1](development.md)).
3. Prisma schema for `audit_events` and `ingestion_rejections`; separate
   migrator and application roles; initial migration.
4. RabbitMQ ingestion of v1 events, single and batch items.
5. Trusted producer identity in development: broker accounts per test
   producer, validated `user_id`, a static producer registry.
6. Validation against `event.v1.schema.json` plus semantic and
   authorization rules; rejections recorded only after mandatory recursive
   deny-list masking (parseable) or as metadata + permitted SHA-256 hash
   (unparseable/oversized/too-deep), never as raw request bytes.
7. At-least-once handling: unique `eventId`, content-hash conflict
   detection, unique `(producerId, batchId, sequence)`, ack after commit.
8. Dependency-outage and rejection-store exhaustion handling: circuit-breaker
   pause, safe requeue, messages preserved in the broker, and end-to-end
   publisher backpressure — no dead-lettering of the backlog and no silent
   drops ([security.md §4.1](security.md), [messaging.md §5.2, §6](messaging.md)).
9. Redaction: mandatory recursive deny-list key masking with `redactedPaths`;
   no plaintext unresolved identifiers; identifier search is deferred (T5).
10. Read-only REST API: event list (both orderings, visibility horizon),
    single event (envelope), derived batch result.
11. Keycloak JWT authentication and role check (operations-provided realm, or
    a development-only realm clearly labelled as such).
12. Health endpoints and Prometheus metrics, including rejection reasons,
    pause state, rejection-store volume/budget and incomplete/integrity-error
    batch gauges.
13. **Simulated** `LOGIN`/`LOGOUT` events from a test producer — explicitly
    not real Keycloak event capture.
14. Tests: unit (validation, redaction, classification, batch derivation),
    integration (ingest → store → query, broker behaviour, backpressure), and
    contract tests (the Phase 1.5 schema/OpenAPI suite moved into CI).
15. Bounded rejection storage with explicit retention and configurable
    ingress/storage budgets ([security.md §4.1](security.md),
    [data-model.md §3.1](data-model.md)).

## 3. Acceptance criteria

| # | Criterion |
|---|---|
| AC-01 | A conformant v1 event published to `audit.events` appears at `GET /v1/events/{eventId}` as an envelope with `receivedAt` and `producerId` set. |
| AC-02 | Publishing the same event twice (same `eventId`, same content) stores one row; the duplicate is acknowledged and counted. |
| AC-03 | Re-publishing an existing `eventId` with different content stores nothing new, records a `CONFLICTING_EVENT_ID` rejection and increments the alerting metric. |
| AC-04 | Malformed JSON, an oversized body, a schema violation and an unsupported `schemaVersion` each produce a rejection row with the right reason and are acknowledged; no raw body is stored, unparseable items retain only metadata + hash, and nothing reaches the broker DLQ. |
| AC-05 | A rejected parseable payload containing `password`/`token` keys is stored with those values masked. |
| AC-06 | An accepted event with sensitive keys in `change` or `metadata` is stored with `"[REDACTED]"` values and matching `redactedPaths`. |
| AC-07 | A message without `user_id`, or with a `source.product` not allowed for its producer, is rejected (`MISSING_PRODUCER_IDENTITY` / `PRODUCT_NOT_AUTHORIZED`). A publish with a forged `user_id` is refused by the broker. |
| AC-08 | A 3-item batch with 2 items delivered reports `IN_PROGRESS` (never `SUCCESS`); after the third, `COMPLETE` with the correct overall outcome; a duplicate sequence yields `INTEGRITY_ERROR`. |
| AC-09 | `GET /v1/events` returns `occurredAt DESC` by default with a working versioned HMAC-signed cursor; cursor TTL, tamper, expiry and active/previous-key rotation behave as specified; `order=receivedAt.asc` pages without gaps while events are being ingested concurrently. |
| AC-10 | With PostgreSQL stopped, published messages remain in the ingest queue, the consumer reports paused, the DLQ stays empty; after restart every published `eventId` is stored, none twice. |
| AC-11 | Unauthenticated requests get `401`; authenticated requests without the audit-read role get `403`; with it, `200`. |
| AC-12 | A simulated failed `LOGIN` with an `UNRESOLVED` actor is stored without a plaintext identifier; identifier search is deferred and not part of v1 (a future T5-approved change is required). A simulated `LOGOUT` is stored and queryable. |
| AC-13 | Liveness and readiness respond correctly; readiness fails when PostgreSQL is unreachable and stays ready when only RabbitMQ is down. |
| AC-14 | `/metrics` exposes ingestion results, rejection reasons, pause state and batch gauges. |
| AC-15 | The demo runs with `docker compose up` on isolated infrastructure. |
| AC-16 | With the rejection-store budget forced to its configured limit (or the database unavailable for rejection writes), the consumer pauses without acknowledging, messages remain in the ingest queue, producers observe negative confirms/returns as publish failures, and no event or rejection is silently dropped. |

**M3 production safeguards (owner-authorized C-11/C-13).** In addition to
AC-01–AC-16, M3 acceptance requires production startup to fail if global
unrestricted audit access is configured, development Keycloak
settings/defaults/placeholders are used, or no approved product-level
authorization exists. Development global access requires
`AUDIT_SYNTHETIC_DATA_ONLY=true` and loopback database/issuer/explicit-JWKS/
broker hosts; the attestation is an operator assertion, not data inspection.
Production also requires explicit security-relevant numeric values. No
production authorization guarantee is claimed. These are specified in the M3
change proposal and authentication scenarios.

## 4. Deferred

1. Real Keycloak event capture.
2. Archival pipeline, partitioning, deletion jobs.
3. REST ingestion endpoint.
4. Grafana dashboards and alert provisioning (metrics are in scope).
5. Tamper evidence / hash chaining.
6. Legal hold and compliance tooling.
7. Rejection/DLQ reprocessing tool.
8. Advanced search, saved queries, export endpoints.
9. Producer SDK and outbox library.
10. Load testing and capacity tuning.
11. Production deployment, TLS termination, secret-manager integration.

## 5. Open questions

The open questions previously listed here (organizational O1–O8 and
operations/technical T1–T13) are maintained in the
**[decision register](decision-register.md)**, which adds impact, the
affected component and the milestone for each. The identifiers are
unchanged.

Items that affect the MVP directly:

- **T10:** toolchain approval gates Phase 2.
- **T13:** naming, before scaffolding.
- **T1:** a development identity mechanism is needed by Phase 4.
- **T5:** HMAC identifier storage/search is deferred; `actorIdentifier` is
  absent from v1 until a future T5-approved change.
- **T9:** development values for numeric settings.
- **O7:** a development realm suffices until Phase 5.
