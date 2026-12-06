# Requirements and Assumptions

Status: **[PROPOSED]** — Phase 1.5 revision (2026-12-05).

Source tags used throughout: **[BRIEF]** (from the project brief /
architect baseline), **[INFERRED]** (derived, needs confirmation),
**[PROPOSED]** (working proposal), **[DECIDED]** (approved decision),
**[OPEN]** (unresolved). The original brief text is not in the repository;
[BRIEF] tags were assigned in Phase 1 and are reproduced, not re-verified.

## 1. Assumptions

| # | Assumption | Source | Notes |
|---|---|---|---|
| A1 | The service ingests **administrative audit events only**; non-administrative activity is out of scope. | [BRIEF] | Filtering strategy: producers are responsible; the service records what it receives. |
| A2 | Sustained load is approximately **1,000–2,000 requests/hour** on average. | [BRIEF] | This is a request rate, not an event rate: one bulk request emits one event per item. Peak rate and maximum batch size are **[OPEN]** organizational inputs. |
| A3 | Producers are **internal products** that publish events to RabbitMQ; internal products also **consume** stored events through the REST API. | [BRIEF] | External (third-party) access is not assumed. |
| A4 | **At-least-once** delivery; each `eventId` is stored at most once. Exactly-once is not claimed. | [BRIEF] | See ADR-0003 and docs/messaging.md. Loss before the broker (producer crash between business commit and publish) is outside the guarantee; Transactional Outbox recommended, mandate **[OPEN]**. |
| A5 | Audit records are **append-only**; no update/delete operations exist for stored events. | [BRIEF] | Retention deletion is an operations function, not an API function. |
| A6 | Hot retention is **three months**, followed by archival. | [BRIEF] | Anchor: server `receivedAt` (Phase 1.5, developer-directed). Archive target, legal retention and holds are open (docs/retention.md). |
| A7 | Keycloak authenticates **users of the REST API**. It does **not** automatically authenticate RabbitMQ producers. | [BRIEF] | Two separate trust boundaries; see docs/security.md. |
| A8 | Login/logout events are required, but their capture mechanism (Keycloak event listener, producer-side reporting, or Events API polling) is **unresolved**. | [BRIEF] / [OPEN] | The demo **simulates** authentication events. |
| A9 | No Redis, Kafka, or additional message brokers in the initial version. | [BRIEF] | ADR-0011. |
| A10 | The service runs on its own dedicated database and isolated local infrastructure; it never shares the database of another product. | [BRIEF] | Local ports must avoid existing containers. |
| A11 | Event payloads may contain personal data (e.g., IP addresses); compliance requirements beyond redaction are **not yet specified**. | [INFERRED] | Flagged for the developer. |
| A13 | `source.product` in a message is a producer claim. The trusted producer identity is established by the broker and recorded by the service. | [PROPOSED] | docs/security.md §2, ADR-0012. Mechanism **[OPEN]** (operations). |
| A12 | Quantitative latency/availability targets below are **proposals** until the developer confirms them. | [PROPOSED] | See NFR section. |

## 2. Functional requirements

| # | Requirement | Source |
|---|---|---|
| FR-01 | The service ingests audit events asynchronously via RabbitMQ. | [BRIEF] |
| FR-02 | Each event records exactly one outcome: `SUCCESS` or `FAILURE`. | [BRIEF] |
| FR-03 | Entity events support `CREATE`, `UPDATE`, and `DELETE` actions. | [BRIEF] |
| FR-04 | Authentication events support `LOGIN` and `LOGOUT` actions and have **no entity**. | [BRIEF] |
| FR-05 | Events must support an **unresolved actor** (e.g., failed login attempts) and a **missing entity**. | [BRIEF] — interpreted (Phase 1.5): unresolved actor = `actor.type UNRESOLVED` with null `id`; missing entity = `entity: null` for authentication events and `entity.id: null` for entity events whose target has no identifier. Entity events always describe the entity type. |
| FR-06 | Every event identifies its **source product** and **environment**. | [BRIEF] |
| FR-07 | Entity events may carry **before/after snapshots**, and failures may carry **attempted changes**. | [BRIEF] |
| FR-08 | Failure events may carry **sanitized error details** (code + message). Raw stack traces are never stored. | [BRIEF] |
| FR-09 | Bulk operations produce **one event per affected entity**, all sharing a **batch ID**. | [BRIEF] — refined (Phase 1.5): one event per item **including failed items**; each carries a UUID `batchId`, `sequence` and the declared `total`. |
| FR-10 | An accurate, retrievable **batch result** reports partial success: totals per outcome, overall outcome, and whether the batch is complete. | [BRIEF] — reworded (Phase 1.5): Phase 1 wrote "batch summary record"; no evidence that a persisted row is itself required (the brief is not in the repository). Implemented as a query-time derivation; a batch with fewer items than declared is never reported as successful. |
| FR-11 | Events carry **request and correlation context** (request ID, correlation ID, optional trace ID, IP, user agent). | [BRIEF] |
| FR-12 | Events are **versioned** (`schemaVersion`) and identified by a globally unique **event ID**. Unsupported versions are rejected (fail closed). | [BRIEF] |
| FR-13 | The REST API provides read-only querying of stored events and derived batch results. | [BRIEF] |
| FR-14 | The REST API authenticates callers with Keycloak and authorizes by role. | [BRIEF] |
| FR-15 | The service exposes health (liveness/readiness) and metrics endpoints for Grafana integration. | [BRIEF] |
| FR-16 | Stored records can be filtered by occurred/received time range, category, action, outcome, producer, claimed source, actor (incl. attempted identity), entity, batch, request ID, and correlation ID. | [PROPOSED] |
| FR-17 | The service never persists secrets, passwords, tokens, or raw stack traces; redaction is enforced at ingestion. | [BRIEF] |
| FR-18 | The service stores each event ID at most once. A redelivery with identical content is acknowledged as a duplicate; reuse of an event ID with different content is recorded and alerted as an integrity incident. | [BRIEF] — refined (Phase 1.5) |
| FR-19 | The service records the trusted producer identity for every stored event and rejects messages whose claimed product is not authorized for that identity. | [PROPOSED] |
| FR-20 | Rejected messages are recorded without retaining unredacted secrets: masked payload when parseable, hash and metadata otherwise. | [PROPOSED] |
| FR-21 | Consumers can traverse events incrementally in server-receipt order without missing late-arriving events. | [PROPOSED] |

## 3. Non-functional requirements

All quantitative targets are **[PROPOSED]** and need developer confirmation.

| # | Requirement | Source |
|---|---|---|
| NFR-01 | Sustained ingestion at the A2 request rate, multiplied by the (open) average batch size, without degradation. | [BRIEF] — corrected (Phase 1.5): Phase 1 wrote "events/hour". |
| NFR-02 | Durability: accepted events survive service/broker/database restarts (persistent messages, durable queues, committed transactions). | [BRIEF] |
| NFR-03 | At-least-once delivery; each `eventId` stored at most once; duplicates acknowledged, never double-stored. A database outage pauses consumption rather than dead-lettering the backlog. | [BRIEF] |
| NFR-04 | Query API latency: p95 < 500 ms for filtered queries over the 90-day hot window under average load. | [PROPOSED] |
| NFR-05 | Availability: the ingestion path degrades gracefully (queues buffer events) if the query API is under load. | [PROPOSED] |
| NFR-06 | Append-only enforcement via database privileges: the application role has no `UPDATE`/`DELETE`/DDL; migrations use a separate role. | [BRIEF] |
| NFR-07 | Payload limits: maximum body 64 KiB and maximum nesting depth (proposed 32); oversized values are rejected, never truncated. | [PROPOSED] |
| NFR-08 | Security: TLS for REST and broker connections; Keycloak JWT validation (issuer, audience, signature, expiry). | [BRIEF] |
| NFR-09 | Observability: structured logs, ingest/query metrics, health checks, Grafana-compatible metrics exposition. | [BRIEF] |
| NFR-10 | Retention: 90-day hot window anchored on `receivedAt`; archival verified before any deletion; archiving is idempotent; backups are separate from archives. | [BRIEF] |
| NFR-11 | Testability: unit, integration, and contract tests for the event schema and query API. | [PROPOSED] |
| NFR-12 | Operability: containerized local environment with isolated database and broker; no dependency on other products' infrastructure. | [BRIEF] |

## 4. Glossary

| Term | Definition |
|---|---|
| **Actor** | The identity that performed (or attempted) an operation. May be a user, a service account, or **unresolved** (identity unknown, e.g., failed login). |
| **Entity** | The business object an operation targeted (e.g., user, role, product, order). Authentication events have no entity. |
| **Event** | One immutable audit record describing a single operation by one actor on one entity (or one authentication attempt). |
| **Outcome** | The result of the operation: `SUCCESS` or `FAILURE`. Partial success exists only at the **batch** level. |
| **Batch** | A bulk operation. One event per affected entity, all sharing a `batchId`. |
| **Batch result** | Derived at query time from a batch's stored items: status (`IN_PROGRESS`/`INCOMPLETE`/`COMPLETE`/`INTEGRITY_ERROR`), counts, and — only when complete — overall outcome (`SUCCESS`/`PARTIAL`/`FAILURE`). |
| **Producer identity (`producerId`)** | The service's identifier for the publisher, resolved from the broker-authenticated identity; distinct from the claimed `source.product`. |
| **Producer** | An internal product that publishes audit events to RabbitMQ. |
| **Consumer (API)** | An internal product or authorized user that reads events via REST. |
| **Hot retention** | The period (90 days from `receivedAt`) during which events are kept in PostgreSQL and queryable. |
| **Archival** | Moving events out of hot storage into colder, cheaper storage after verification. |
| **At-least-once** | Delivery guarantee: every message is delivered at least once; duplicates are possible and must be tolerated. Combined with the unique `eventId`, each event is stored at most once. |
| **Idempotent persistence** | Storing the same event twice has no additional effect; enforced by the unique event ID. |
| **Append-only** | Records can be inserted and read but never updated or deleted through application interfaces. |
| **Redaction** | Masking values under sensitive keys with `"[REDACTED]"` before persistence, recording their JSON Pointer paths. |
| **Schema version** | The `schemaVersion` field plus the canonical JSON Schema that defines how to interpret an event payload. |
