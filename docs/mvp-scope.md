# MVP Scope, Acceptance Criteria, and Deferred Features

Status: **[PROPOSED]** — Phase 1.5 revision with Phase 1.6 audit follow-ups
(2026-12-05). Defines the first runnable demo. Implementation starts only
after the developer approves the architecture baseline.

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
   HMAC for unresolved identifiers (subject to sign-off, see open questions).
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
| AC-09 | `GET /v1/events` returns `occurredAt DESC` by default with a working cursor; `order=receivedAt.asc` pages without gaps while events are being ingested concurrently. |
| AC-10 | With PostgreSQL stopped, published messages remain in the ingest queue, the consumer reports paused, the DLQ stays empty; after restart every published `eventId` is stored, none twice. |
| AC-11 | Unauthenticated requests get `401`; authenticated requests without the audit-read role get `403`; with it, `200`. |
| AC-12 | A simulated failed `LOGIN` with an `UNRESOLVED` actor is stored without a plaintext identifier and is findable via `actorIdentifier`; a simulated `LOGOUT` is stored and queryable. |
| AC-13 | Liveness and readiness respond correctly; readiness fails when PostgreSQL is unreachable and stays ready when only RabbitMQ is down. |
| AC-14 | `/metrics` exposes ingestion results, rejection reasons, pause state and batch gauges. |
| AC-15 | The demo runs with `docker compose up` on isolated infrastructure. |
| AC-16 | With the rejection-store budget forced to its configured limit (or the database unavailable for rejection writes), the consumer pauses without acknowledging, messages remain in the ingest queue, producers observe negative confirms/returns as publish failures, and no event or rejection is silently dropped. |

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

**Organizational (not decided by engineering):**

| # | Question |
|---|---|
| O1 | May product-level readers access only their own events? (Scoping would use `producerId`.) |
| O2 | Must reads of audit data themselves be audited? |
| O3 | Legal retention requirements and compliance/legal holds. |
| O4 | Supported environments; whether production and staging share a deployment or broker. |
| O5 | Must every producer implement a Transactional Outbox? |
| O6 | Maximum batch size and peak event throughput. |
| O7 | Keycloak realm, client, role names and role-claim placement. |
| O8 | Project license. |

**Operations / technical (owner named):**

| # | Question | Where |
|---|---|---|
| T1 | Producer identity mechanism (validated `user_id` vs. topic authorization) and broker account setup — operations | [messaging.md §7](messaging.md), ADR-0012 |
| T2 | Login/logout event source | [event-contract.md §9](event-contract.md) |
| T3 | Archive target; whether archived data is API-searchable | [retention.md](retention.md) |
| T4 | REST ingestion endpoint | [api.md §8](api.md) |
| T5 | Sign-off and key management for HMAC of unresolved identifiers — security/privacy | [security.md §5](security.md) |
| T6 | Broker queue capacity (`max-length`, `max-length-bytes`), DLQ TTL and access policy; rejection-storage budgets | [messaging.md](messaging.md), [security.md §4.1](security.md) |
| T7 | Backup retention policy — operations | [retention.md §5](retention.md) |
| T8 | Canonical schema `$id` and publication location — operations | [event-contract.md](event-contract.md) |
| T9 | Values: staleness window, visibility lag, retry backoff, ingress size/depth, rejection-storage budgets and alert thresholds | [data-model.md §7](data-model.md), [security.md §4.1](security.md) |
| T10 | Toolchain baseline (**proposed pending owner approval**): Node.js 24 LTS, pnpm 12.x (exact patch pinned), NestJS current stable, Prisma ORM 7.x, PostgreSQL 18.7, RabbitMQ 4.4.1; Keycloak remains open | [development.md §3](development.md) |
| T11 | Quantitative NFR targets (latency, availability) | [requirements.md](requirements.md) |
| T12 | Major-version deprecation window | [event-contract.md §7.4](event-contract.md) |
| T13 | Service/package naming ("centeralize" vs. "centralize") | README |
