# Architecture Overview and System Context

Status: **[PROPOSED]** — architect working baseline, Phase 1.5 revision
(2026-12-05); developer review pending. Nothing here is implemented.

## 1. Architecture style

A **NestJS modular monolith** (ADR-0001): one deployable owning ingestion,
persistence, query and observability modules; cross-module access through
exported services; no microservice split.

## 2. System context

```text
  Internal products                         ┌──────────────────────┐
  (event producers)                         │       Keycloak       │
        │ publish (AMQP): confirms,         │ authn/z for the REST │
        │ mandatory, validated user_id      │ API only             │
        ▼                                   └──────────┬───────────┘
┌────────────────┐                                     │ JWT validation
│   RabbitMQ     │      ┌──────────────────────────────┴─────────────┐
│ quorum queue   │─────▶│         Admin Audit Logging Service        │
│ (+ safety-net  │      │         (NestJS modular monolith)          │
│  DLQ)          │      │  ├─ ingestion consumer (AMQP)              │
└────────────────┘      │  │   identity → limits → validate →        │
                        │  │   authorize → redact → hash → persist   │
                        │  ├─ REST query API (read-only)             │
                        │  └─ health / metrics                       │
                        └───────────┬────────────────┬───────────────┘
                                    │ SQL            │ REST (read)
                         ┌──────────▼─────────┐      ▼
                         │    PostgreSQL      │   Internal products
                         │ audit_events       │   (query consumers)
                         │ ingestion_rejections│
                         │ hot: 90 d by       │
                         │ receivedAt         │
                         └──────────┬─────────┘
                                    │ verified archival (future)
                         ┌──────────▼─────────┐       ┌──────────┐
                         │ Archive (target    │       │ Grafana  │◀── scrape /metrics
                         │ UNDECIDED)         │       └──────────┘    + RabbitMQ exporter
                         └────────────────────┘
```

## 3. Components

| Component | Responsibility |
|---|---|
| **Producers** | Emit versioned JSON events, one per operation or batch item (success and failure); publish with confirms, `mandatory`, `user_id`; reuse `eventId` on retry; outbox recommended ([messaging.md §8](messaging.md)) |
| **RabbitMQ** | Durable buffering in a quorum queue; at-least-once delivery; delivery-limit safety net to a restricted DLQ; validates `user_id` against the connection user |
| **Ingestion consumer** | Classifies every delivery as accepted / duplicate / rejected / dependency-outage / transient ([messaging.md §5](messaging.md)); acknowledges only after the event or rejection row commits; pauses on database outages |
| **Producer registry** | Configuration mapping broker identities to `producerId` and allowed `source.product`/`environment` |
| **Persistence** | Prisma; append-only inserts into `audit_events` and `ingestion_rejections`; uniqueness enforced by PostgreSQL |
| **Query API** | Read-only REST; Keycloak; stored-event envelope; derived batch results; two orderings |
| **PostgreSQL** | System of record for the hot window |
| **Metrics** | Prometheus exposition consumed by Grafana; broker metrics from RabbitMQ's own exporter |
| **Archive** | Future; verified before hot deletion; not a backup |

## 4. Ingestion data flow

1. A producer builds an event conforming to `event.v1.schema.json` and
   publishes it (persistent, confirms, `mandatory`, `user_id`, routing key
   `audit.event.v1`).
2. RabbitMQ validates `user_id` against the authenticated connection user and
   routes the message to `audit.events.ingest`.
3. The consumer:
   1. resolves the trusted `producerId` from `user_id` via the registry
      (reject if absent/unknown);
   2. enforces the body size limit, then parses with a depth limit;
   3. checks `schemaVersion` is supported (fail closed), validates the
      schema, applies semantic rules (`sequence < total`);
   4. checks `source.product`/`environment` are allowed for `producerId`;
   5. normalizes timestamps to UTC, masks sensitive keys, replaces
      unresolved identifiers with their HMAC, computes `contentHash`;
   6. inserts with `ON CONFLICT (eventId) DO NOTHING`; identical
      redeliveries are duplicates, different content is a conflict;
      duplicate batch positions are rejections;
   7. acknowledges **after** the commit of the event or rejection row.
4. Classified rejections are stored (redacted or hash-only) and
   acknowledged — not retried, not dead-lettered with raw bodies.
5. On a database outage the consumer pauses consumption and returns
   in-flight messages without consuming their delivery budget; messages stay
   buffered in RabbitMQ.

Guarantee: **at-least-once delivery; each `eventId` is stored at most once.**
Exactly-once is not claimed.

## 5. Query data flow

1. The consumer obtains a Keycloak access token and calls the API over TLS.
2. The API validates the token and the audit-read role.
3. Filters and cursor become an indexed SQL query; results are returned as
   stored-event envelopes. Batch results are aggregated on request.
4. Queries never modify data.

## 6. Unresolved integrations

| Item | Status |
|---|---|
| Login/logout event source | **[OPEN]** — demo simulates these events |
| Producer identity mechanism and broker accounts | **[OPEN]** — operations |
| Archive target and retrieval | **[OPEN]** |
| REST ingestion endpoint | **[OPEN]** |

## 7. Explicitly excluded (initial version)

Redis and Kafka (ADR-0011); partitioning; real Keycloak event capture;
update/delete interfaces; stored batch summaries.
