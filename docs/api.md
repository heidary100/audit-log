# REST API Design

> **Document status:** Proposed — explains the query API. Last revised
> 2026-12-07 (M3 specification: `actorIdentifier` removed, HMAC cursor
> semantics and development-only access documented; no other contract change).

The canonical contract is
[`schemas/openapi.v1.yaml`](schemas/openapi.v1.yaml) (OpenAPI 3.1, JSON
Schema 2020-12 dialect). It references
[`schemas/event.v1.schema.json`](schemas/event.v1.schema.json) for the event
and for every filter that corresponds to an event field. Where this
document and the OpenAPI file disagree, the OpenAPI file is correct.

## 0. Implementation status (M2/M3/M4 development scope; M4 read-side accepted)

`GET /v1/events`, `GET /v1/events/{eventId}` and
`GET /v1/producers/{producerId}/batches/{batchId}` are implemented for the
development/synthetic scope with Keycloak bearer authentication. Response
hardening (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer`, no ETag) and the `/v1` catch-all/405
`Allow: GET` behavior are API implementation extensions, not new canonical
OpenAPI definitions. ETag suppression is scoped to the `/v1` response and does
not disable ETags for `/health` or `/metrics`. HSTS is emitted only when `ENABLE_HSTS=true` and the
request is directly TLS (`request.secure`); no trusted-proxy configuration is
approved, so an upstream TLS-terminating proxy must own HSTS. The M3 API is
accepted for development/synthetic scope
([acceptance record](reviews/m3-final-acceptance-2026-12-08.md)). The M4
read-only console consumes these endpoints unchanged and was accepted by the
owner and ChatGPT for development/synthetic-data scope on 2026-12-08
([final acceptance record](reviews/m4-final-acceptance-2026-12-08.md)). This is
**not** production readiness; O1/O2/O7/T5/T9/R-09 remain
open, R-02/R-03 remain unresolved, and no ADR is approved.

## 1. Scope

- The **read path** for internal products and authorized users. Ingestion
  is RabbitMQ-only; a REST ingestion endpoint is **[OPEN]**.
- Read-only. Versioned under `/v1`; operational endpoints are unversioned.
- Authentication: Keycloak bearer token (OIDC). Authorization: audit-read
  role (placeholder `audit.read`; real names and claim placement **[OPEN]**).
- Whether a caller may read only its own product's events is an **[OPEN]
  organizational decision**; if adopted, scoping uses the trusted
  `producerId`, never the body's `source.product`.

## 2. Endpoints

| Method & path | Purpose | Auth |
|---|---|---|
| `GET /v1/events` | Query stored events (filters, ordering, cursor) | Keycloak |
| `GET /v1/events/{eventId}` | One stored event | Keycloak |
| `GET /v1/producers/{producerId}/batches/{batchId}` | Derived batch result | Keycloak |
| `GET /health/live` | Liveness: process responsive; no dependency checks | none |
| `GET /health/ready` | Readiness: PostgreSQL reachable | none |
| `GET /metrics` | Prometheus exposition | none — monitoring network only |

The server URL carries no version (`https://audit.example.invalid`), so the
health and metrics paths are exactly as listed.

**Readiness** deliberately ignores the broker: a broker outage must not take
the read API out of service. Consumer and broker state are exposed as
metrics (`audit_ingest_paused`, …).

## 3. Stored-event envelope

```json
{
  "receivedAt": "2026-12-05T10:05:33.902Z",
  "producerId": "admin-console",
  "redactionApplied": true,
  "redactedPaths": ["/change/after/apiKey"],
  "event": { "…": "the canonical event (event.v1.schema.json)" }
}
```

- Server-owned metadata stays **outside** `event`.
- `event` is the service's validated, UTC-normalized, redacted
  representation — **not** a byte-for-byte copy of the original payload.
- `redactedPaths` are RFC 6901 JSON Pointers relative to `event`
  (unambiguous for keys containing dots); `redactionApplied` is true exactly
  when the list is non-empty.
- The internal storage id is not exposed; `eventId` is the public
  identifier.

## 4. `GET /v1/events`

| Parameter | Meaning |
|---|---|
| `order` | `occurredAt.desc` (default) or `receivedAt.asc` |
| `from`, `to` | Inclusive bounds on `event.occurredAt` |
| `receivedFrom`, `receivedTo` | Inclusive bounds on `receivedAt` |
| `category`, `action`, `outcome` | Event enums |
| `producerId` | Trusted producer identity |
| `sourceProduct`, `sourceEnvironment` | Claimed source (filter only) |
| `actorType`, `actorId` | Actor filters |
| `entityType`, `entityId` | Entity filters |
| `batchId` | All stored items of a batch (across producers unless `producerId` is also given) |
| `requestId`, `correlationId` | Trace-back |
| `limit` | 1–200, default 50 |
| `cursor` | Versioned HMAC-signed opaque token; bound to the ordering and filters it was issued for and subject to a configured TTL |

Identifier search is **not part of v1**: the unsupported `actorIdentifier`
query filter has been removed. Raw, plaintext and keyed identifier lookup
requires a future T5-approved change (HMAC storage, key management, rotation
and contract together). `actorType`/`actorId` remain supported.

**Ordering and completeness:**

- `occurredAt.desc` — for search and display. Because `occurredAt` is
  producer time, an event that arrives late can be inserted "behind" a
  consumer that is paging; **do not use it for incremental traversal**.
- `receivedAt.asc` — for incremental traversal ("everything since my last
  cursor"). Ties are broken by the internal unique id. Results include only
  rows with `receivedAt ≤ now − INGEST_VISIBILITY_LAG_SECONDS`; the lag must
  strictly exceed the enforced maximum ingestion transaction duration, so no
  row can later commit with a `receivedAt` behind an already-returned cursor
  position. The maximum transaction duration is enforced with PostgreSQL
  `transaction_timeout` (**PostgreSQL 17 or newer required**), not merely a
  statement timeout. The trade-off is that the newest events become visible in
  this ordering after the lag ([development.md §4.1](development.md)).

Response: `{ "items": [StoredEvent…], "nextCursor": "…" | null }`.

**Cursor semantics:**

- The cursor is opaque to clients and versioned. It carries an active key
  identifier, the ordering, a keyed fingerprint of the normalized filters, the
  exact sort timestamp, the public `eventId` anchor, issue time and expiry.
- The payload is signed with HMAC-SHA256 using
  `AUDIT_CURSOR_HMAC_KEY` (canonical base64 decoding to at least 32 bytes of
  cryptographically random key material). There is no hardcoded or fallback
  key; the local development secret is stored only in the ignored `.env`.
- Signature verification is constant-time. Cursors are accepted with the
  active key and, during rotation, the previous key until their expiry. New
  cursors always use the active key. Key identifiers are 1–64 characters from
  `[A-Za-z0-9._-]`; generated cursors stay within the 512-character contract
  limit.
- `AUDIT_CURSOR_TTL_SECONDS` configures expiry. A malformed, tampered,
  expired, unknown-key or filter/order-mismatched cursor returns `400`; the
  client restarts the query. Both orderings use the same semantics.
- The cursor does not contain the internal storage row id; the public
  `eventId` anchor is resolved server-side for the keyset comparison.

## 5. `GET /v1/producers/{producerId}/batches/{batchId}`

Derived at request time from stored items and attributed ingestion
rejections — no stored summary ([data-model.md §4](data-model.md)). Status
`IN_PROGRESS` / `INCOMPLETE` / `COMPLETE` / `INTEGRITY_ERROR`;
`overallOutcome` (`SUCCESS` / `PARTIAL` / `FAILURE`) is non-null **only** for
`COMPLETE`. Batches of different producers are never merged. `404` when the
batch has neither items nor attributed rejections in hot storage.

A rejection whose `batchId` could not be recovered (e.g. an unparseable body)
is not attributed to any batch and does not by itself make a batch
`INTEGRITY_ERROR`; the affected batch may remain `INCOMPLETE`
([data-model.md §4](data-model.md), [event-contract.md §6](event-contract.md)).

## 6. Errors

RFC 9457 problem details, media type `application/problem+json`:

```json
{ "type": "about:blank", "title": "Bad Request", "status": 400, "detail": "sanitized explanation" }
```

| Status | When |
|---|---|
| 400 | Invalid parameter, malformed UUID, malformed/expired/tampered cursor, or cursor reused with other ordering/filters |
| 401 | Missing/invalid/expired token (`WWW-Authenticate` header) |
| 403 | Authenticated but lacking the audit-read role |
| 404 | Resource not in hot storage |
| 429 | Rate limited (`Retry-After`); limits set during implementation |
| 5xx (`default`) | Unexpected error or unavailable dependency |

There is no `422`: all request validation failures on these GET endpoints
are `400`.

## 7. Compatibility rules for clients

Responses may gain properties and enumerations may gain values in
backward-compatible releases; clients must ignore unknown properties and
tolerate unknown enum values.

## 8. Open questions

Tracked in the [decision register](decision-register.md):

1. T4: REST ingestion endpoint (`POST /v1/events`) for producers without
   broker access.
2. T3: search over archived data.
3. O1, O2: product-level read scoping and auditing of reads
   (organizational).
4. O7: Keycloak realm, client, role names and claim placement.
5. Rate-limit values (T9).
6. R-09: configuration name and value for PostgreSQL `transaction_timeout`,
   and a startup check that `INGEST_VISIBILITY_LAG_SECONDS` exceeds it (§4).
7. T5: identifier search. `actorIdentifier` is intentionally absent from v1
   while HMAC identifier storage and key management are unsigned. A future
   T5-approved change must define the HMAC scheme, rotation and contract
   before any identifier filter is added.
