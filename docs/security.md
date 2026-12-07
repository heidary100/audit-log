# Security Architecture and Redaction Policy

> **Document status:** Proposed — authoritative for trust boundaries,
> producer identity, redaction, database roles, the threat register and
> residual risks. Last revised 2026-12-07 (M3: identifier search deferred,
> development-only global access, production fail-closed and read-audit
> boundaries documented; no policy change to the open decisions).

Two trust boundaries are defined deliberately. Ingestion and the REST API
are authenticated by different mechanisms and must not be conflated. A
diagram of both boundaries is in the
[technical-team review §11](technical-team-review.md#11-security-and-privacy-architecture).

## 1. Trust boundaries

### Boundary 1 — Producers → RabbitMQ → ingestion

- Producers authenticate to the **broker** (credentials and/or mTLS; the
  mechanism is an **[OPEN]** operations decision).
- Keycloak JWT validation does **not** authenticate RabbitMQ producers.
- Every message body is **untrusted input**: it is validated, size- and
  depth-limited, and redacted, and its contents never grant a capability.
- `source.*` and `actor.*` are **claims recorded for audit**, never proof of
  identity and never authorization inputs.

### Boundary 2 — Consumers → REST API

- Callers present a Keycloak bearer token over TLS; issuer, audience,
  signature (JWKS) and expiry are verified on every request.
- Access requires an audit-read role (placeholder `audit.read`). Realm,
  client, role names and the claim the roles are read from
  (`realm_access` vs. `resource_access.<client>`) are **[OPEN]**.
- The API is read-only.
- Health endpoints are unauthenticated; `/metrics` is unauthenticated but
  must be reachable only from the monitoring network (operations).

## 2. Trusted producer identity

- The service records `producerId` for every stored event and rejection,
  derived **only** from a broker-enforced mechanism (validated `user_id`, or
  routing-key topic authorization — [messaging.md §7](messaging.md),
  [ADR-0012](adr/0012-trusted-producer-identity.md)).
- A message without a trusted identity is rejected
  (`MISSING_PRODUCER_IDENTITY`); an identity not in the producer registry is
  rejected (`UNKNOWN_PRODUCER`). A client-supplied `user_id` is trusted only
  because, and only where, the broker validates it: no producer account may
  hold the `impersonator` tag, and this is proven by an integration test.
- **Federation `trust-user-id` caveat:** the RabbitMQ federation plugin strips
  `user_id` from upstream messages by default; enabling `trust-user-id` on an
  upstream link causes the downstream broker to accept upstream `user_id`
  values without local re-validation, making the upstream broker an additional
  trust boundary. Federation is **not** part of the MVP and must not be
  enabled unless explicitly approved with an upstream trust review
  ([messaging.md §7](messaging.md)).
- The registry maps each `producerId` to the `source.product` and
  `source.environment` values it may claim; anything else is rejected
  (`PRODUCT_NOT_AUTHORIZED`) and alerted.
- Batches are namespaced by `producerId`.
- **Query authorization:** M3 permits global `audit.read` access only with
  `NODE_ENV=development`, local infrastructure and synthetic data; production
  startup fails closed until product-level authorization (O1) is approved.
  Any future scoping must use `producerId` (or a registry mapping from it),
  never the body's `source.product`.

## 3. Append-only storage and database roles

- `audit_app` has `INSERT`/`SELECT` only on `audit_events` and
  `ingestion_rejections` — no `UPDATE`, `DELETE` or DDL. There are no mutable
  derived tables.
- Migrations run as a separate `audit_migrator` role; removal from hot
  storage is done only by the future archival job as `audit_archiver`
  ([data-model.md §6](data-model.md)).
- Tamper evidence (hash chaining/signatures) is a deferred option.

## 4. Redaction policy

**Never persisted:** passwords and password hashes; tokens of any kind
(access, refresh, session, API keys, OTP codes); authorization headers,
cookies, credentials, private keys; raw stack traces; values a producer's own
policy classifies as secret.

**Producer side (primary):** producers strip sensitive fields before
publishing and keep `error.message` free of secrets and stack traces.

**Service side (final gate) — decisions:**

| Aspect | Decision |
|---|---|
| Scope | Free-form objects only: `change.before`, `change.after`, `change.attempted`, `metadata`. Fixed contract fields are constrained by the schema (unknown keys are rejected outright) |
| Matching | Object **keys**, recursively, case-insensitive, ignoring `_`, `-` and `.`; substring match for long terms (`password`, `passwd`, `secret`, `token`, `apikey`, `authorization`, `cookie`, `credential`, `privatekey`, `sessionid`, `refreshtoken`), exact match for short ones (`pwd`, `otp`, `pin`, `cvv`). Over-redaction is accepted as fail-safe. The final list is configuration, reviewed at implementation |
| Action | **Mask, do not remove:** the value (of any type) is replaced by the string `"[REDACTED]"`, keeping the key as evidence that the field existed or changed |
| Record | Every masked or replaced value's RFC 6901 pointer is stored in `redactedPaths` and returned in the API envelope (`redactionApplied`, `redactedPaths`); original values are never stored or logged |
| Oversize | Bodies over 64 KiB, nesting over the depth limit, and strings over schema limits (e.g. `error.message` > 1,000) are **rejected, never truncated** |
| Value scanning | **None.** Key-based redaction cannot detect a secret under an innocuous key or inside free text, and semantic scanning is not claimed. This residual risk is owned by producers' sanitization |
| Rejections | Parseable rejected payloads undergo mandatory recursive deny-list key masking across the entire parsed JSON structure before storage. R-01 masking recursively walks objects and arrays and masks every `actor.identifier` with `"[REDACTED]"` when that object's actor is `UNRESOLVED`, missing or invalid, including rejected AUTHENTICATION payloads. A payload labelled `USER`/`SERVICE` is treated as established and is not masked; that remains a documented R-01 residual. Unparseable, oversized, or too-deep payloads retain only safe metadata, byte size, and permitted SHA-256 hash — never arbitrary raw request bytes ([messaging.md §5.2](messaging.md)) |
| Logs | Application logs never contain message bodies, snapshot values or rejected payloads; only identifiers, reasons and paths |

### 4.1 Rejection-store resource protection and backpressure

Recording classified rejections in `ingestion_rejections` protects the broker
DLQ from storing unredacted payloads, but requires explicit resource-protection
controls so a misconfigured or malicious publisher cannot exhaust PostgreSQL
storage:

1. **No raw request bytes:** `ingestion_rejections` never stores arbitrary raw
   request bytes. Parseable JSON payloads undergo mandatory recursive
   deny-list key masking across the entire parsed JSON payload before the row
   is written; unparseable, oversized, or too-deep bodies store
   `redactedPayload = null` alongside safe classification metadata, byte size
   (`bodySize`), and the permitted SHA-256 digest (`bodySha256`).
2. **Configurable ingress and rejection-storage budgets:** the service
   enforces configurable per-message ingress limits (`MAX_EVENT_PAYLOAD_BYTES`,
   `MAX_EVENT_JSON_DEPTH`) before parsing completes, together with
   configurable rejection-storage budgets (maximum active rejection-store size
   / row count and rejection write-rate thresholds) and Prometheus alert
   thresholds (`audit_rejection_store_rows`,
   `audit_rejection_store_budget_ratio`, `audit_ingest_rejections_total`).
   Concrete numeric storage-budget and rate limits are explicit
   owner/operations configuration decisions (**[OPEN]** pending organizational
   load and capacity inputs, O6/T6/T9) — never invented as hardcoded business
   constants.
3. **No acknowledgement without durable persistence:** if `ingestion_rejections`
   cannot durably commit a rejection record — whether due to a PostgreSQL
   outage, disk/tablespace exhaustion, or reaching a configured hard
   rejection-storage budget — the consumer **must not acknowledge** the
   corresponding RabbitMQ message and **must not silently drop** it.
4. **Safe consumer pause and end-to-end backpressure:** when the rejection
   store cannot accept writes, the consumer enters the safe pause procedure
   (`basic.cancel` + `basic.nack(requeue=true)` without closing the channel;
   [messaging.md §6](messaging.md)), preserving messages in
   `audit.events.ingest`. As the quorum queue fills toward its configured
   `max-length` / `max-length-bytes` limit under `overflow = reject-publish`,
   RabbitMQ issues negative publisher confirms (`basic.nack`) to producers,
   which must treat negative confirms and returned unroutable messages
   (`basic.return`) as publish failures ([messaging.md §8](messaging.md)).
5. **Explicit retention:** `ingestion_rejections` rows have explicit retention
   anchored on `receivedAt` (90-day hot window, removed only by
   `audit_archiver` under the verified archival/retention lifecycle or an
   operations-approved rejection retention window; [data-model.md §3](data-model.md),
   [retention.md §2](retention.md)).
6. **Blast radius — [OPEN] (R-02).** The budget is global and there is one
   shared consumer. One faulty or malicious producer that floods invalid
   messages can therefore exhaust the budget and pause ingestion for
   **every** producer. Once the queue fills, `reject-publish` backpressure
   reaches every product. The design protects evidence (nothing is dropped)
   at the cost of availability. Whether that trade-off is acceptable, or
   whether budgets, rate limits or queues should be per producer, is an
   open decision
   ([decision register](decision-register.md#3-raised-by-the-2026-12-06-documentation-review-untriaged)).

## 5. Attempted identities of unresolved actors

Users regularly type a password into the username field, so
`actor.identifier` on an `UNRESOLVED` actor may be a credential. No
key-based or semantic filter can tell. For `UNRESOLVED` actors the service
stores **no plaintext** identifier: accepted events remove it and record
`/actor/identifier` in `redactedPaths`. Identifier search is **deferred
(T5)**: `actorIdentifier` is not a v1 query parameter and has been removed
from the canonical OpenAPI. No raw, plaintext or keyed identifier lookup is
exposed. A future T5-approved change must define HMAC storage, key
management/rotation, the rejection-store treatment (R-01) and the contract
together before any identifier filter is added.

**Future T5 design sketch — not implemented and not authorized by M3.** It is
retained only as input to the T5 decision:

- A future scheme could store
  `actorIdentifierHmac = HMAC-SHA-256(key, NFC(identifier))` and remove
  `identifier` from the canonical event, recording `/actor/identifier` in
  `redactedPaths`.
- A future identifier lookup would need the same HMAC and would remain exact
  match; it must not expose plaintext or enable enumeration. The key would
  come from operations-owned secret management
  (`ACTOR_IDENTIFIER_HMAC_KEY`); rotation policy is **[OPEN]** and would break
  old lookups unless old keys are retained.
- `USER`/`SERVICE` identifiers (identity established) are stored in plaintext
  as event data, but are **not** a search parameter in v1.
- **M2 mitigation — R-01 remains [OPEN]:** accepted events remove an
  `UNRESOLVED` identifier without HMAC (T5 is unsigned). Rejected parseable
  payloads recursively mask every nested/array object's `actor.identifier`
  with `"[REDACTED]"` when the actor is `UNRESOLVED`, or its type is
  missing/invalid so `USER`/`SERVICE` cannot be established. A payload
  labelled `USER`/`SERVICE` is treated as established and is **not** masked;
  that is a documented residual, not a claim that every typed password is
  detected. Whether the long-term treatment is masking, removal or HMAC
  remains to be decided with T5.

## 6. Dead-letter queue

The broker DLQ is a safety net that may hold raw, unredacted bodies
([messaging.md §5.3](messaging.md)): access restricted to operations, alert
on every arrival, drained through the normal classification path. TTL and
access policy are **[OPEN]**.

## 7. Secrets handling

- Real secrets come from environment variables or a secret manager; the
  repository never contains them. `.env` is git-ignored; `.env.example`
  holds names and safe placeholders only (`example.invalid`, `change_me`,
  empty values).
- No company-specific URLs, realm names or credentials in documentation.

## 8. Data protection

- `context.ipAddress`, `context.userAgent` and actor identifiers are personal
  data, kept for the hot window plus archival and deleted under the same
  policy. Backups also contain them until backups expire
  ([retention.md §5](retention.md)).
- Database access is restricted to the roles in §3.
- **[OPEN] organizational questions:**
  - legal retention and compliance holds (O3);
  - data-subject requests (O3);
  - whether reads of audit data must themselves be audited (O2). M3
    generates no read-audit events; operational logs are limited to method,
    route template, status and duration, and metrics to bounded
    resource/status/outcome, authentication-failure and rate-limit labels.
    Neither is an accountability audit trail; production accountability
    remains open.
  - Response hardening is implemented for `/v1`: `Cache-Control: no-store`,
    `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and no
    ETag. HSTS is emitted only with `ENABLE_HSTS=true` on a direct TLS
    request (`request.secure`). Because no trusted-proxy setting is approved,
    client forwarding headers are not trusted; a TLS-terminating proxy owns
    HSTS when it terminates TLS upstream.
- **Read scope:** M3 permits global `audit.read` access only with
  `NODE_ENV=development`, `AUDIT_SYNTHETIC_DATA_ONLY=true`, and loopback
  database, issuer, explicit JWKS (if configured) and broker hosts. Production
  startup fails closed until product-level authorization (O1) is approved; no
  production authorization guarantee is claimed. The synthetic-data
  attestation is an operator assertion, not a proof that local data is
  synthetic.

## 9. Threat register

| Threat | Mitigation |
|---|---|
| Sensitive data in snapshots/metadata | Key-based masking; producers sanitize; residual risk documented (§4) |
| Password typed into a username field | No plaintext for unresolved identifiers; accepted identifier removed; identifier search deferred (T5, §5) |
| Secrets parked in a DLQ | Service-side rejection store with redaction; broker DLQ restricted (§6) |
| Flooding / storage exhaustion via invalid messages (`ingestion_rejections`) | Ingress size/depth limits; configurable rejection-storage budgets and alert thresholds; never ack if rejection write fails (pause consumer, buffer in broker, backpressure via `reject-publish`); explicit retention (§4.1) |
| Duplicate delivery | Unique `eventId`; idempotent duplicates acknowledged |
| Conflicting reuse of an `eventId` (suppression/tampering attempt) | Content-hash + producer comparison; a real difference is a `CONFLICTING_EVENT_ID` rejection and alert. Under the owner-approved R-05 M2 semantics, deliveries differing only in masked or removed values hash identically and are idempotent duplicates; this residual is explicit and is not a general “never acknowledged” claim |
| Same UUID in different spellings bypassing dedupe | Canonical lowercase UUID pattern in the schema |
| Producer claiming another product | Broker-validated identity + registry authorization (§2) |
| Batch collision or injection across producers | `(producerId, batchId, sequence)` namespace and uniqueness |
| Oversized / deeply nested / poison messages | Limits before parsing; classification; delivery limit + restricted DLQ |
| Producer clock skew affecting retention | Retention anchored on `receivedAt` (database clock) |
| Unauthorized reads | Keycloak JWT + role on every request |
| Tampering after storage | Append-only roles; hash chaining deferred |
| Log injection | Length limits, structured logging, no payload logging |
| Credential exposure | Secrets only via env/secret manager |

## 10. Residual risks and known gaps

| Item | Status | Reference |
|---|---|---|
| Secrets under innocuous keys or in free text (`error.message`) are not detected; there is no value scanning | Accepted residual risk (Phase 1.5) | §4 |
| The broker safety-net DLQ may hold raw, unredacted bodies | Accepted residual risk; TTL and access **[OPEN]** (T6) | §6 |
| Rejected payloads can contain an unresolved actor's plaintext identifier | **Mitigated in M2** for `UNRESOLVED`/indeterminate actor types (masked); `USER`/`SERVICE`-labelled residual and long-term T5 decision remain **[OPEN]** (R-01, T5) | §5 |
| Rejection-store exhaustion pauses ingestion for all producers | **[OPEN]** (R-02) | §4.1 |
| Global read access is development-only (synthetic data); production fails closed until O1 is approved; reads are not audited | **[OPEN]** (O1, O2); **[BLOCKER]** for production | §1, §8 |
| `/metrics` is unauthenticated and relies on network restriction | Proposed; network policy is an operations task | §1 |
| Deleted personal data persists in backups until they expire | Accepted residual risk; backup policy **[OPEN]** (T7) | §8 |
| No tamper evidence; integrity rests on database privileges | Deferred | §3 |
| Identifier HMAC key management and rotation | **[OPEN]** (T5); **[BLOCKER]**; cursor HMAC rotation is C-15 | §5 |
| Production TLS termination and secret-manager integration | Deferred (MVP scope item 11) | §7 |
| Producer-identity guarantee not yet proven at the broker | **[OPEN]** (T1); **[BLOCKER]** | §2 |
