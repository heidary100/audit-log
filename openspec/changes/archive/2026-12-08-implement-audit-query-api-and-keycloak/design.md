# Design: Audit Query API and Keycloak Authentication (M3)

## Context

See `proposal.md` for motivation and
`openspec/changes/implement-audit-query-api-and-keycloak/specs/` for the
required behavior. This document records only the constraints and technical
choices needed to build it.

**Current state (verified 2026-12-07).** M2 is accepted and committed for the
development/synthetic scope. The API is a NestJS 12 ESM modular monolith with a
100% global/per-file Vitest coverage gate. `AppModule` currently imports only
`ConfigModule`, `PrismaModule` and `HealthModule`; there is no query controller,
Keycloak guard, JWT dependency, parameter parser, cursor codec or batch
derivation. Prisma already models `audit_events` and `ingestion_rejections`,
including the trusted `producerId`, `receivedAt`, event projections,
`redactedPaths`, `actorIdentifier`, batch columns and the indexes needed by
most filters. The canonical event schema `docs/schemas/event.v1.schema.json` is
unchanged. The canonical OpenAPI `docs/schemas/openapi.v1.yaml` receives one
narrow, owner-authorized change: removal of the unsupported `actorIdentifier`
query filter (C-14); no other endpoint, envelope or response semantics change.

**Authoritative inputs.** `docs/api.md` and the canonical OpenAPI file
(endpoints, parameters, envelope, errors, compatibility);
`docs/data-model.md` §4 (batch derivation) and §5 (read model);
`docs/security.md` (trust boundaries, Keycloak, O1/O2, residual risks);
`docs/development.md` §4.1 (visibility-horizon test);
`docs/decision-register.md` (O1, O2, O7, R-09, T3, T4, T5, T9);
`docs/mvp-scope.md` (AC-01, AC-08, AC-09, AC-11, AC-12, AC-13, AC-14);
`docs/reviews/m1-foundation-acceptance-2026-12-06.md` (the explicit-`NODE_ENV`
follow-up closed by this change). Where the prose and the canonical contracts
disagree, the contracts win.

**Constraints.** No HMAC identifier storage (T5 unsigned). No product-level
read scoping (O1 open) and no read-audit record (O2 open). No real Keycloak
realm/client/role values (O7 open); the development realm is clearly labelled.
No archived-data search (T3), no REST ingestion (T4), no production
TLS/secret-manager/deployment, no ADR status change. At-least-once delivery and
at-most-one stored row per `eventId` remain the M2 wording; no exactly-once,
post-commit durability or producer-level fault-isolation claim is added.

**Environment facts.** Compose provides PostgreSQL 18.7 on `127.0.0.1:5433`
and RabbitMQ 4.4.1 on `127.0.0.1:5672`/`15672`. The API listens on
`127.0.0.1:3100`. Port `8180` is free and is proposed for the development
Keycloak. The `other-*` containers and ports 5432/6379/3000/3002/5173 remain
outside this project.

## Goals / Non-Goals

**Goals**

- Add the three documented read endpoints with the contract-defined parameter
  set (without `actorIdentifier`; C-14), ordering, versioned HMAC-SHA256
  cursor pagination, visibility horizon, batch semantics and problem details.
- Authenticate and authorize every `/v1` request with a real Keycloak OIDC
  bearer-token flow, while keeping the development realm clearly disposable.
- Make the O1/O2/O7 decision boundaries explicit and isolated rather than
  silently resolving them.
- Prove the mandatory M3 cases with unit, property-based, contract and live
  integration tests, keeping 100% statements/lines/functions/branches globally
  and per file.

**Non-Goals**

- Production identity, TLS termination, secret-manager integration, real
  Keycloak realm values, product-level read scoping, read auditing, archived
  search, REST ingestion, console UI, and real Keycloak event capture.
- New stored summaries, counters, mutable tables or changes to the canonical
  contracts.
- A distributed rate limiter or multi-replica cursor/key-coordination claim;
  M3 is a single-process development slice. Console source changes are M4
  work; M4 must remove the stale `actorIdentifier` query parameter.

## Decisions

### 1. Module and route layout

**Decision.** Add four first-party areas under `apps/api/src`:

- `query/`: controllers, query-parameter parser, cursor codec, event
  repository, batch repository, batch derivation, query metrics.
- `auth/`: OIDC discovery/JWKS client, token verifier, bearer guard, role
  guard, principal extraction, audit-read access policy.
- `http/`: problem-details filter, request throttling guard and shared HTTP
  helpers.
- Extend `config/env.validation.ts`, `app.module.ts`, `metrics/` and
  `.env.example`.

Controllers declare full paths (`@Controller('v1/events')`,
`@Controller('v1/producers')`) so `/health/*` and `/metrics` remain
unversioned, as the contract requires. Controllers stay thin: parse, call one
service, serialize. All behavior is in covered first-party modules.

**Alternative considered.** Putting query/auth into the existing ingestion
modules was rejected: it would mix trust boundaries and make the coverage and
security review boundary unclear.

### 2. Strict query-parameter parsing

**Decision.** Implement a pure parser for each endpoint rather than adding a
validation framework. It validates and normalizes every declared parameter,
rejects unknown parameters, repeated parameters and empty values, and returns a
typed query object or a 400 error. Time values use the M2 strict RFC 3339
parser (extracted into a shared function if needed) and are normalized to UTC
microseconds; UUIDs use the canonical lowercase pattern from the event schema;
enums and text limits come from the canonical schema/OpenAPI definitions.
`producerId` uses the OpenAPI pattern.

The parser is built from a fixed table of filter definitions. Enum values,
patterns and maximum lengths are read from the already-loaded canonical event
schema or asserted against the OpenAPI source by a contract test, so the code
is not an independently editable contract copy.

**Alternative considered.** `class-validator`/`class-transformer` would add two
dependencies and decorator-based branch complexity for a small, fixed query
surface. Ajv against a hand-written query schema would create a second schema
to maintain. The pure parser is smaller, fully testable and keeps the canonical
files authoritative.

### 3. SQL and keyset pagination

**Decision.** Use parameterized SQL through Prisma `$queryRaw`/`Prisma.sql` for
the list and batch aggregate queries, and Prisma typed access for the
single-event lookup.

Reasons:

- PostgreSQL `timestamptz` has microsecond precision; JavaScript `Date` has
  millisecond precision. A `Date`-based cursor would skip or duplicate events
  that share a millisecond but differ in microseconds. The SQL returns exact
  timestamp text and accepts exact timestamp text for comparisons.
- Keyset pagination needs tuple comparison:
  `(occurred_at, id) < ($timestamp, $id)` for `occurredAt.desc` and
  `(received_at, id) > ($timestamp, $id)` for `receivedAt.asc`. Prisma's
  cursor API cannot express a composite cursor with the required direction
  changes.
- The visibility horizon can use the database clock directly:
  `received_at <= now() - ($lag * interval '1 second')`, matching the
  database-assigned `receivedAt` and avoiding application/database clock skew.

All user values are bound parameters. Column names and `ORDER BY` direction
come from a fixed enum/map, never from request text. The list query selects
only the response/cursor fields; the internal `id` is used for ordering but is
never returned as a response property or placed in the cursor.

The repository fetches `limit + 1` rows. It returns at most `limit` envelopes;
if a further row exists, `nextCursor` carries the last returned row's exact
sort timestamp and public `eventId` anchor. On the next request, the anchor
`eventId` is resolved server-side to the internal ordering id; if the anchor
row no longer exists, the cursor is invalid and returns 400. If no further row
exists, `nextCursor` is null. A malformed cursor, an HMAC/tag verification
failure, an unsupported version, expiry or a filter/order fingerprint mismatch
yields 400 before the query.

**Index review.** Existing M2 indexes cover the default and incremental
ordering, `producerId`, `sourceProduct`, `actorId`, `entityType`/`entityId`,
`action`, `outcome`, `requestId`, `correlationId`, and
`(producerId, batchId)` for batch derivation. The M2 `actorIdentifier` indexes
remain in the schema but are not exposed as a v1 query filter (T5 deferred). `batchId` alone (documented as
"across producers unless `producerId` is also given") has no supporting index.
The implementation SHALL run `EXPLAIN (ANALYZE, BUFFERS)` for representative
filters and add only the minimum additive index(es) justified by the plans
(most likely `(batchId, occurredAt DESC, id DESC)`), with a Prisma schema entry,
a raw/Prisma migration, migration integration validation, and a
`docs/data-model.md` sync. No data model behavior changes.

**Alternative considered.** Prisma `findMany` with `Date` bounds is simpler but
does not preserve microsecond filter/cursor semantics. Offset pagination was
rejected because concurrent ingestion can shift offsets. A stored cursor table
was rejected because it adds state and cleanup without a requirement.

### 4. Opaque, HMAC-signed cursor

**Decision.** Encode the cursor as a versioned JSON payload with a
base64url-encoded body and a detached HMAC-SHA256 signature. The payload
contains: version, active key identifier, ordering, filter fingerprint, exact
sort timestamp, public `eventId` anchor, issue time and expiry. It does not
contain the internal storage row id, event bodies, secrets or personal data
beyond the public event anchor and sort values. Clients treat the cursor as
opaque.

The HMAC is computed over a canonical serialization of the payload and
verified in constant time. The filter fingerprint is HMAC-SHA256 keyed with
the cursor key identified by the cursor's key identifier (so a leaked cursor
cannot be used for offline confirmation of low-entropy filter values), not an
unkeyed hash. Signing and fingerprint use distinct domain prefixes
(`audit-cursor-signature:v1`, `audit-cursor-filter:v1`) with the same
configured key to prevent cross-protocol reuse. A fresh active key is configured
through `AUDIT_CURSOR_HMAC_KEY` as canonical base64 decoding to at least 32
bytes of cryptographically random key material; the optional previous key
meets the same decoded-length rule. Non-canonical/ambiguous encodings are
rejected.
There is no hardcoded, generated or fallback key. The local development secret
is stored only in the git-ignored `.env`. Missing, short or invalid key
material fails startup. Active/previous key identifiers are 1–64 characters
from `[A-Za-z0-9._-]` and must be distinct, as must the key material; a
generated cursor at the maximum key-id length SHALL remain within the
contract's 512-character cursor limit.

`AUDIT_CURSOR_TTL_SECONDS` controls expiry and SHALL be a positive integer
with a configured upper bound (T9). Zero or negative values fail startup. New
cursors use the active key
identifier. During rotation, `AUDIT_CURSOR_PREVIOUS_HMAC_KEY` and
`AUDIT_CURSOR_PREVIOUS_KEY_ID` may be configured; cursors signed by the
previous key are accepted only until their own expiry. After the previous key
is removed, those cursors are invalid. Both `occurredAt.desc` and
`receivedAt.asc` use the same version, signature, expiry, binding and rotation
semantics. Invalid, expired, tampered, unknown-key or filter/order-mismatched
cursors return a generic 400.

The filter fingerprint is a keyed HMAC-SHA256 over a canonical serialization
of the normalized filters plus ordering, using the cursor key identified by the
key id, so reuse with a different query is rejected and a leaked cursor cannot
be used to confirm low-entropy filter values offline. If O1 later introduces
producer scoping, the policy's scope fingerprint must also be bound into the
cursor (or outstanding cursors invalidated) so a cursor cannot cross scopes;
the current development-only global posture has no scope to bind.

Production key management and secret-manager integration are operations-owned
and out of M3 scope; no production secret-management infrastructure is
specified or invented.

**Alternative considered.** AES-GCM encryption was rejected by the owner in
favour of HMAC-SHA256 signing. The signed cursor is not confidential, but it
contains only the public anchor/timestamps/filter fingerprint and no internal
row id, secrets or event body. A plain unsigned cursor would allow page-boundary
tampering; the HMAC detects it.

### 5. Visibility horizon and transaction timeout

**Decision.** For `receivedAt.asc`, the SQL applies
`received_at <= now() - (INGEST_VISIBILITY_LAG_SECONDS * interval '1 second')`.
Startup validates that the lag is a positive integer and strictly exceeds
`INGEST_TRANSACTION_TIMEOUT_MS` (proposed name; R-09 remains open), and queries
`SHOW transaction_timeout` to verify that PostgreSQL enforces a duration no
greater than the configured maximum. If `transaction_timeout` is `0` (disabled)
or the relationship fails, startup fails closed. The proposed development pair
is a 25-second maximum (`INGEST_TRANSACTION_TIMEOUT_MS=25000`) with the existing
30-second lag, so the strict greater-than relation holds; both are development
defaults, not owner/operations decisions. The operator/bootstrap role setup SHALL derive the `audit_app` role setting
from `INGEST_TRANSACTION_TIMEOUT_MS` (for example 25000 -> `'25s'`) and
re-apply it when the configured value changes (or use an equivalent per-pool
connection setting), so both the API and the ingestion consumer inherit the
bound. Startup verifies the role/session value is non-zero and no greater than
the configured maximum on both runtime connections. A configured increase
without re-running bootstrap leaves a stricter bound (safe); a decrease is
detected at startup.

The required concurrency integration test is the documented
`docs/development.md` §4.1 sequence: open a transaction, insert an event, hold
it while a later event commits, advance a `receivedAt.asc` reader, commit
within the timeout, and prove the reader cannot permanently miss the event and
receives it once after the horizon passes. The same `transaction_timeout`
session setting and startup validation SHALL apply to the ingestion consumer's
PostgreSQL pool, not only the API pool; without the consumer-side bound, the
query horizon guarantee is not met.

**Alternative considered.** An application-clock horizon is simpler but can
violate the guarantee under app/DB clock skew. A statement timeout is not
sufficient; the contract requires PostgreSQL `transaction_timeout` semantics
(PostgreSQL 17+).

### 6. Single-event lookup and envelope

**Decision.** Validate the path UUID as canonical lowercase, query
`audit_events` by the unique `event_id`, and map the stored row to the
envelope: exact `receivedAt` text, trusted `producerId`, `redactionApplied`
derived as `redactedPaths.length > 0`, the stored `redactedPaths` array and the
stored canonical `event` JSON. The internal `id` is never selected for the
response, and no database column names appear. Missing rows yield 404; no
archive lookup is attempted (T3 open).

**Alternative considered.** Returning the raw row would expose internal ids and
couple the API to the schema; explicit mapping is required.

### 7. Batch derivation

**Decision.** Derive the result from two indexed aggregate queries:

1. Stored items for `(producerId, batchId)`:
   observed count, success/failure counts, distinct declared totals,
   distinct `(sourceProduct, sourceEnvironment)` variants, duplicate stored
   sequences, stored out-of-range sequences, min/max `occurredAt` and
   `receivedAt`, and a database-evaluated
   `newest_received_at >= now() - stale_window` boolean.
2. Attributed rejections for the same pair, grouped by `reason`, with counts.

A pure `deriveBatchResult` function then applies `docs/data-model.md` §4:

- Both empty -> 404.
- `declaredTotal` = the single distinct total, else null.
- Issues, in fixed order: `INCONSISTENT_DECLARED_TOTAL` (count = distinct
  totals), `INCONSISTENT_SOURCE` (count = distinct source pairs),
  `OBSERVED_EXCEEDS_DECLARED` (only when one declared total exists and observed
  exceeds it; count = excess), `DUPLICATE_SEQUENCE` (rejection count plus
  defensively detected stored duplicates), `SEQUENCE_OUT_OF_RANGE` (rejection
  count plus defensively detected stored out-of-range rows), `REJECTED_ITEMS`
  (other attributed rejection count).
- Any issue -> `INTEGRITY_ERROR`, `overallOutcome` null.
- Else observed = declared -> COMPLETE; SUCCESS (no failures), FAILURE (no
  successes), PARTIAL otherwise; `missingCount` 0.
- Else observed < declared -> IN_PROGRESS if the database boolean says the
  newest item is within the stale window, else INCOMPLETE; `overallOutcome`
  null; `missingCount` = declared - observed.
- `observedCount` counts stored items only; `succeededCount + failedCount =
  observedCount`; `missingCount` is null when declared is null or exceeded;
  first/last timestamps come only from stored items and are null when none.
- Only rejections with a valid parsed `batchId` and matching trusted
  `producerId` participate. Every attributed rejection is classified:
  `DUPLICATE_BATCH_SEQUENCE` -> `DUPLICATE_SEQUENCE`,
  `BATCH_SEQUENCE_OUT_OF_RANGE` -> `SEQUENCE_OUT_OF_RANGE`, and every other or
  unrecognized reason -> `REJECTED_ITEMS`. No attributed rejection is ignored.
- Path `producerId`/`batchId` validation is the same canonical strictness as
  event queries. `BatchIntegrityIssue.detail` is never populated in M3.

**Alternative considered.** Loading every batch row into memory is simpler but
has unbounded memory under O6/T9 (maximum batch size open). A stored summary is
forbidden by the contract and would drift. The aggregate keeps one indexed read
per table and a pure, property-tested derivation.

### 8. Keycloak OIDC verification

**Decision.** Use the exact-pinned runtime dependency `jose@6.3.0` (MIT;
version/licence/provenance verified before install) rather than a bespoke JWT
parser or the NestJS Passport stack. Verify on every request:

- bearer token from `Authorization: Bearer <token>` (scheme case-insensitive,
  exactly one token);
- issuer, audience, allowed algorithm(s) (default `RS256`, never `none`/HMAC),
  JWKS signature, `exp`, `nbf` with a small configured clock tolerance;
- the configured access-token type marker (Keycloak payload `typ` claim by
  default; development value `Bearer`; exact location/marker verified against a
  real development-realm token and configurable under O7) and a non-empty
  string `sub`; ID tokens and other non-access tokens are rejected. The
  supported marker allowlist is explicit (`Bearer`; future values require
  review); `ID` or an unknown marker fails startup.

JWKS comes from an explicit `KEYCLOAK_JWKS_URI` when configured, otherwise from
the issuer's OpenID discovery document. Outside development/test, the issuer,
the explicit JWKS URI and the discovered `jwks_uri` SHALL all use HTTPS;
redirects to a non-HTTPS URL SHALL be rejected. An explicit insecure JWKS URI
fails startup; a discovered insecure JWKS URI fails closed before use. The
discovery/JWKS client is lazy and cached: `jose`'s remote JWK set provides
cache, cooldown and timeout controls. A JWKS/discovery retrieval or parse
failure produces a 5xx problem response; it never falls back to anonymous or
authorized. No token or claim set is logged. The verifier is behind a small
first-party interface so the guard can be unit-tested without network I/O; real
JWKS verification is covered by integration tests against a local key/JWKS
fixture and by the development Keycloak smoke test.

**Alternative considered.** Passport + `passport-jwt` + `jwks-rsa` adds layers
and configuration for the same behavior. A Keycloak-specific adapter couples
the API to one provider version and still needs claim mapping. Bespoke crypto is
prohibited by the repository security rules.

### 9. Authentication and authorization guards

**Decision.** Apply guards in this order on `/v1`:

1. request throttle (by remote address; see §11);
2. bearer authentication (401 on any failure);
3. audit-read role authorization (403 when authenticated but not authorized).

Guards run before Nest pipes/controllers, so authentication and authorization
precede resource lookup and query parsing. This satisfies the
"no existence probing" requirement. A valid token yields a private principal
`{ subject, roles }` attached to the request; neither the token nor the full
claim set is returned or logged.

Role extraction is configuration-driven: `KEYCLOAK_ROLE_SOURCE` selects
`realm_access.roles` or `resource_access.<KEYCLOAK_CLIENT_ID>.roles`;
`KEYCLOAK_AUDIT_READ_ROLE` defaults to the development placeholder `audit.read`.
Malformed/missing role arrays are treated as no role (403, not a crash).

`AUDIT_READ_SCOPE` controls the authorization scope. M3 supports only
`global`, and only with `NODE_ENV=development`, `AUDIT_SYNTHETIC_DATA_ONLY=true`
and loopback database, issuer, explicit JWKS (if configured) and broker hosts
(`127.0.0.1`, `::1`, `localhost`). Production startup rejects `global` and
fails closed until a product-level authorization model is approved. The
loopback and attestation checks are technical guards; the service cannot verify
that locally stored data is actually synthetic, so
`AUDIT_SYNTHETIC_DATA_ONLY=true` remains an explicit operator/deployment
assertion, recorded as an accepted residual. No production unrestricted-read
guarantee is claimed. `AuditReadAccessPolicy` isolates this decision; a future
O1 change replaces the policy, not the controllers.

**Alternative considered.** Controller-level checks were rejected because they
are easy to forget and put authorization after validation. A single global
guard with explicit exclusions for `/health/*` and `/metrics` keeps the
invariant testable.

### 10. O1, O2 and O7 policy boundaries

**O1 — product-level read scoping (open, production blocker; C-11).**

- *Alternative A (selected for M3 development only):* global `audit.read`
  access with `NODE_ENV=development`, local infrastructure and synthetic data.
  Production startup rejects `AUDIT_READ_SCOPE=global` and fails closed until
  product-level authorization is approved. The policy seam isolates the future
  change.
- *Alternative B:* a Keycloak claim listing allowed `producerId` values
  (operations-owned claim design) checked against the trusted producer
  registry. Requires O1 semantics, claim validation and operations work.
- *Alternative C:* product-scoped roles or a server-side registry mapping from
  Keycloak subject/role to producers. More configuration and lifecycle work.
- *Recommendation:* C-11 is the owner-approved M3 development decision; O1
  remains a production blocker. Do not use `source.product` for scoping in any
  alternative.

**O2 — read auditing (open, production blocker; C-12).**

- *Alternative A (selected for M3):* no read-audit records; operational
  logs/metrics only, explicitly not an accountability trail.
- *Alternative B:* append read-access records to a separate append-only table
  or audit stream, with retention/privacy design and additional write
  privileges (not the current `SELECT`-only read path).
- *Alternative C:* forward access logs to an operations-owned SIEM.
- *Recommendation:* A for M3; O2 remains open and must not be represented as
  satisfied.

**O7 — Keycloak realm/client/role configuration (open; C-13).**

- *Alternative A (recommended):* fully configurable issuer/audience/client,
  role source, role name and optional JWKS URI; a checked-in development realm
  with synthetic users; production values operations-owned and fail-closed.
- *Alternative B:* hardcode a development realm/client/role. Rejected: it
  cannot represent the production decision and would be a silent O7 answer.
- *Alternative C:* defer the query API until operations supplies a realm.
  Rejected for the MVP because it blocks AC-11 and the query slice.
- *Recommendation:* A; O7 remains open for production.

### 11. Request throttling

**Decision.** Add a first-party in-memory fixed-window limiter keyed by the
remote address for `/v1`, applied before authentication. It returns 429 with an
integer `Retry-After` when the configured window/request count is exceeded.
Expired windows are pruned lazily; the map is hard-bounded by
`QUERY_RATE_LIMIT_MAX_KEYS` (proposed 10,000), evicting expired then oldest
entries so the limiter cannot become an unbounded memory sink. The key cap is
a design-only resource invariant; the externally observable behavior is
429/`Retry-After`. Eviction protects memory but means the limiter is not a hard
security boundary: an attacker able to generate many addresses can displace
windows. This is accepted as a development-only residual, not a
distributed/edge protection claim. Development defaults (for example 120
requests per 60 seconds) are explicit placeholders; production values remain
T9. The limiter has no distributed or multi-replica guarantee and is documented
as such. It keys on the direct peer address; trusted-proxy (`X-Forwarded-For`)
handling is not added in M3. A proxied deployment must configure trusted
proxies explicitly and re-review the limit.

**Alternative considered.** A Redis-backed or `express-rate-limit` limiter adds
infrastructure/dependency without a requirement. Per-subject throttling after
authentication was rejected because it does not protect the token/JWKS path
from unauthenticated floods.

### 12. Error mapping and sanitization

**Decision.** Add a `/v1` problem-details exception filter.
`application/problem+json` bodies contain `type: "about:blank"`, a standard
`title`, the HTTP `status` and a short sanitized `detail`; no query values,
tokens, claims, SQL, stack traces or stored content. Mapping:

- parser/validation failures, malformed cursor, cursor/query mismatch -> 400;
- missing/malformed/expired/invalid token -> 401 with
  `WWW-Authenticate: Bearer`;
- valid token without the role -> 403;
- unknown event/batch in hot storage -> 404;
- limit exceeded -> 429 with `Retry-After`;
- unavailable database/JWKS or unexpected failure -> 503/500 respectively.

There is no 422. Health/metrics keep their existing behavior and are not routed
through the `/v1` filter. A prefix middleware/catch-all matching `/v1` and
`/v1/*` applies the same guards and problem filter to unknown paths and
unsupported methods. Authentication runs before method handling: an
unauthenticated unknown path or unsupported method returns 401; an
authenticated unknown path returns 404; an authenticated unsupported method on
a known path returns 405 with `Allow: GET`. All are problem details. No Nest
default JSON envelope is used for `/v1`.

`/v1` responses SHALL include `Cache-Control: no-store`,
`X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; ETag
SHALL be disabled for `/v1`. HSTS emission SHALL be controlled by
`ENABLE_HSTS` (default false in development/test); it SHALL be enabled only
for a TLS-terminated deployment (or a trusted TLS-terminating proxy) and never
on development HTTP. When enabled, HSTS is host-wide on all HTTPS responses. A
production TLS-terminated deployment SHALL set `ENABLE_HSTS=true` or explicitly
document that the TLS-terminating proxy owns HSTS.

**Alternative considered.** Nest's default exception shape does not match RFC
9457 and can expose messages; a global filter with explicit status mapping is
required.

### 13. Query observability and safe logging

**Decision.** Extend the existing Prometheus registry with bounded-label query
metrics: request count by resource/status/outcome (success/error), duration
histogram, authentication failure reason and rate-limited count. No `eventId`,
`producerId`, subject, cursor or filter value is a metric label. Logs record
method, route template, status and duration through the existing safe logger;
no bearer token, query string values, event body, redacted value or batch
payload. M3 logs no subject, filter values or result counts because O2 is open;
this deliberately narrows the earlier `docs/security.md` §8 proposal (caller
subject, filters, result count), and task 7.2 updates that paragraph. Any
expansion is an O2 decision. Query metrics are added only after the response is
known.

**Alternative considered.** Logging full query strings or per-event IDs would
aid debugging but violates the security constraints and creates unbounded
labels.

### 14. Development Keycloak realm

**Decision.** Add `audit-keycloak` to `infra/docker-compose.yml`:

- loopback-only `127.0.0.1:8180` mapping, on the project `audit-net` network;
- exact-pinned Keycloak image tag/digest (no `latest`), verified at
  implementation; `start-dev` only;
- a checked-in realm import containing the `audit-dev` realm, an
  `audit-service` client with an audience mapper, realm role `audit.read`, and
  synthetic users `audit-reader` (role) and `audit-no-role` (no role) with
  clearly fake development passwords; no real personal data or organization
  values;
- healthcheck and documented startup command; no volume deletion and no
  persistent production data;
- issuer `http://127.0.0.1:8180/realms/audit-dev` in the development
  `.env.example`, clearly labelled as development-only.

The realm is a test fixture under C-13, not an O7 decision. Production realm,
client, role names and claim placement remain operations-owned and open.
Integration tests that require Keycloak skip when it is absent; the M3
acceptance run starts it and proves AC-11. Unit tests use a local generated
key/JWKS fixture and do not require Keycloak.

**Alternative considered.** A mock-only auth test would not prove the
Keycloak flow; a production realm would invent O7. A development realm plus
local JWKS unit tests covers both.

### 15. Configuration and startup guards

**Decision.** Extend the existing typed environment schema with:

| Variable | Purpose / proposed development default |
|---|---|
| `KEYCLOAK_ISSUER_URL` | Dev: `http://127.0.0.1:8180/realms/audit-dev`; production operations-owned |
| `KEYCLOAK_CLIENT_ID` | Dev: `audit-service` |
| `KEYCLOAK_AUDIENCE` | Dev: `audit-service` |
| `KEYCLOAK_ROLE_SOURCE` | `realm` or `client` (dev: `realm`) |
| `KEYCLOAK_AUDIT_READ_ROLE` | Dev: `audit.read` |
| `KEYCLOAK_TOKEN_TYPE` | Expected access-token marker; allowed `Bearer`; `ID`/unknown rejected; dev `Bearer` |
| `KEYCLOAK_JWKS_URI` | Optional explicit JWKS; otherwise discovery; HTTPS outside development/test |
| `KEYCLOAK_HTTP_TIMEOUT_MS` | Proposed 5,000 |
| `KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS` | Proposed 300 |
| `KEYCLOAK_CLOCK_TOLERANCE_SECONDS` | Proposed 10 |
| `KEYCLOAK_ALLOWED_ALGORITHMS` | Default `RS256`; no `none`/HMAC |
| `AUDIT_READ_SCOPE` | Closed enum; M3 supports only `global`, dev-only with synthetic attestation and loopback hosts; production rejects it |
| `AUDIT_SYNTHETIC_DATA_ONLY` | Must be explicitly `true` when `AUDIT_READ_SCOPE=global`; operator/deployment assertion recorded as a residual |
| `AUDIT_CURSOR_HMAC_KEY` | Active HMAC-SHA256 key; at least 32 cryptographically random bytes; required; no fallback |
| `AUDIT_CURSOR_ACTIVE_KEY_ID` | Key identifier embedded in newly issued cursors; 1–64 characters `[A-Za-z0-9._-]` |
| `AUDIT_CURSOR_PREVIOUS_HMAC_KEY` | Optional previous key accepted only until outstanding cursors expire |
| `AUDIT_CURSOR_PREVIOUS_KEY_ID` | Optional previous key identifier; 1–64 characters `[A-Za-z0-9._-]` |
| `AUDIT_CURSOR_TTL_SECONDS` | Positive integer with configured upper bound; proposed dev default 900; T9 |
| `QUERY_RATE_LIMIT_WINDOW_SECONDS` | Proposed dev default 60 |
| `QUERY_RATE_LIMIT_MAX_REQUESTS` | Proposed dev default 120 |
| `QUERY_RATE_LIMIT_MAX_KEYS` | Proposed hard cap 10,000 in-memory windows |
| `ENABLE_HSTS` | Explicit HSTS switch; dev false; true only for TLS-terminated/proxied deployments |
| `BATCH_STALE_AFTER_SECONDS` | Existing dev default 3,600; T9 |
| `INGEST_VISIBILITY_LAG_SECONDS` | Existing dev default 30; R-09/T9 |
| `INGEST_TRANSACTION_TIMEOUT_MS` | Proposed dev default 25,000; applied to `audit_app` so both API and consumer pools inherit it; R-09 |

**Production guard details.** `AUDIT_READ_SCOPE` is a closed enum in M3
containing only `global`; while O1 is open, production startup always fails
closed regardless of the configured scope (and the M2 T1 guard also blocks it).
The production guard independently denies development/placeholder values:
loopback or `example.invalid` hosts, `change_me`/`local-dev` values,
`audit-dev` realm, and the development client/role values (`audit-service`,
`audit.read`). M3 unconditionally denies those development values in
production; a future O7-approved change may update the guard and tests. The M3
security-relevant numeric settings (cursor TTL, clock tolerance, JWKS
cache/timeout, throttle window/count/key cap, visibility lag, transaction
timeout, batch staleness) require explicit production values; development
defaults are not inherited. T9 remains open. Tests exercise the pure guards or
an injected no-op T1 guard and assert the exact M3 refusal reason, so a generic
production failure cannot mask a missing guard.

Startup fails closed on missing/malformed values, an unset or empty
`NODE_ENV`, non-HTTPS issuer/JWKS outside development/test, unsupported role
source/algorithm/token type, missing or short `AUDIT_CURSOR_HMAC_KEY`, a lag
not strictly greater than the transaction timeout, a database
`transaction_timeout` of 0 or greater than the configured maximum, and (in
production) `AUDIT_READ_SCOPE=global`, placeholder O7 values or the
development realm. Development/test relaxations apply only when `NODE_ENV` is
explicitly `development` or `test`; an unset value is never treated as
development. Development global read access is restricted to local
infrastructure and synthetic data: `AUDIT_READ_SCOPE=global` requires
`AUDIT_SYNTHETIC_DATA_ONLY=true` plus loopback database, issuer, explicit JWKS (when configured) and broker hosts, or
startup fails. The attestation is an operator assertion; the service cannot
prove the local data is synthetic. The same explicit-mode rule applies to
`db-bootstrap`, `broker-bootstrap` and the broker config loader: no `CREATEDB`,
development broker account or development configuration is produced from an
unset mode, and `DB_BOOTSTRAP_CREATEDB` defaults to false. This closes the M1
review follow-up
(`docs/reviews/m1-foundation-acceptance-2026-12-06.md`). The `audit_app` role
setting is applied by the operator/bootstrap role setup and verified on both
API and ingestion connections. Production still fails closed on the M2 T1
broker-identity and O1 authorization guards; M3 does not make the service
production-ready.

The proposed 10-second clock tolerance and 300-second JWKS cache are deliberate
revocation windows, not permissive defaults: an expired token is accepted for
at most the tolerance, and a rotated key can remain trusted for at most the
cache age plus cooldown. Both are configurable and remain O7/operations
decisions; boundary and cache-refresh tests are required.

**Alternative considered.** Hardcoded constants would make the development
environment easy but would silently answer O7/T9/R-09. All numeric values are
labelled development placeholders.

### 16. Contract conformance and dependencies

**Decision.** The canonical event schema is unchanged. The canonical OpenAPI
gets one narrow, owner-authorized change: the unsupported `actorIdentifier`
query filter is removed from `/v1/events`; no other endpoint, stored-event
envelope or response semantics change. The API code and tests reference the
canonical files; do not create a duplicate editable contract.

Add contract tests that:

- validate representative event-page, stored-event and batch-result responses
  against the canonical OpenAPI schemas;
- assert the query/path parameter enums, patterns and limits used by the parser
  match the unbundled `docs/schemas/openapi.v1.yaml` and event schema;
- assert `actorIdentifier` is absent from the v1 query contract and that every
  remaining parameter reference resolves;
- keep the existing Redocly lint/bundle suite passing.

Runtime dependency: `jose@6.3.0` (exact, MIT; verify lockfile integrity,
provenance and maintenance before install). The HMAC cursor uses Node's
built-in `crypto`; no new crypto dependency. Throttling and parsing are
first-party. No new framework, ORM, database or cache service.

**Contract change (C-14).** Identifier search is deferred under T5.
`actorIdentifier` is removed from the v1 OpenAPI and query API; raw, plaintext
and keyed identifier lookup are not exposed. The event's `actor.identifier`
field remains part of the event schema for established actors, but is not a
search parameter. HMAC storage, key management/rotation and the query contract
must be added together in a future T5-approved change. This is an intentional,
owner-approved contract change, not a silent deviation.

**Alternative considered.** Generating request-validator code from OpenAPI
would reduce duplication but adds a generator/build step and a second
authoritative artifact. The manual parser plus contract tests is smaller and
keeps the canonical YAML as the source.

### 17. Testing and coverage strategy

**Decision.** Keep the existing Vitest `@vitest/coverage-v8` gate at 100%
statements/lines/functions/branches globally and per file, with no new ignores
or exclusions. Every new first-party source file is imported by at least one
test. Test layers:

- **Unit:** parser (every parameter, enum, boundary, unknown/repeated/empty
  value, `actorIdentifier` rejected), HMAC cursor codec (round-trip, tamper,
  wrong/expired key id, version, TTL, rotation, malformed, filter/order
  mismatch), exact SQL condition builders, single-event mapping, batch
  derivation, OIDC verifier error mapping, role extraction, guards, policy,
  throttle windows/Retry-After, problem filter, metrics and env validation;
  production-guard unit tests for global access and development Keycloak
  defaults.
- **Property-based:** cursor round-trip/binding; batch derivation invariants
  (counts partition observed, outcome only on COMPLETE, integrity implies
  INTEGRITY_ERROR, missing count rules); filter normalization idempotence.
- **Integration (live PostgreSQL):** insert fixtures through the real tables;
  filter intersection, both orderings, keyset walk, microsecond boundary
  insertion, visibility horizon, concurrent-transaction §4.1 test, detail
  lookup, batch derivation with attributed/unattributable rejections,
  `EXPLAIN` checks for key queries, and 404s. Migration validation if an index
  migration is added. Cursor tests cover active/previous-key rotation, TTL,
  tamper, expired and both ordering modes.
- **Auth integration:** local generated RSA key/JWKS HTTP fixture for
  signature/issuer/audience/expiry/JWKS-timeout cases; real development
  Keycloak smoke test for token issuance, `401`, `403` and `200` (AC-11). The
  Keycloak test skips when the container is absent; the acceptance run starts
  it. Production-guard tests assert startup refusal for
  `AUDIT_READ_SCOPE=global`, development Keycloak values/defaults and
  placeholder OIDC settings.
- **Contract:** response-schema validation and parameter-source checks; keep
  `pnpm contract` green with the existing Redocly config.
- **Mutation review:** manually flip critical predicates (role check, filter
  fingerprint, visibility boundary, batch status/integrity/count rules) and
  confirm a test fails; record the review. Add a mutation-testing tool only if
  the owner approves the extra dev dependency.

**Alternative considered.** Lowering coverage or excluding auth/cursor files
was rejected. Mock-only auth tests were rejected; at least one real JWKS and one
real Keycloak path is required.

### 18. Documentation synchronization

**Decision.** During implementation/archive, update:

- `docs/development.md`: Keycloak development version/port/realm/commands;
  explicit `NODE_ENV`; query/auth test commands; R-09 proposed configuration
  names/values; response-header/HSTS notes; `AUDIT_CURSOR_HMAC_KEY`, TTL and
  rotation; development-only global access and production safeguards.
- `docs/api.md`: implementation status; the removal of `actorIdentifier` and
  future T5-approved identifier lookup; versioned HMAC-SHA256 cursor with TTL
  and key rotation; the `/v1` catch-all/405/`Allow: GET` and response-header
  behavior as API extensions not represented in the canonical OpenAPI.
- `docs/security.md`: implemented authentication/authorization, OIDC token
  type/JWKS HTTPS, response headers, the §8 access-log narrowing, dev realm
  boundary, O1/O2/O7 residual limitations, T5 identifier deferral and
  rate-limit/cursor-key notes.
- `docs/decision-register.md`: C-11–C-15 are the owner-approved M3
  development-only decisions; O1/O2/O7/T5 remain open production items.
- `docs/README.md`: milestone/status text.
- `infra/README.md`: Keycloak development startup and synthetic users.
- `docs/data-model.md` only if the index review adds an index.

The canonical event schema is not edited. The canonical OpenAPI is edited only
to remove `actorIdentifier` (C-14); no other endpoint, envelope or response
semantics change. ADR statuses are not edited. The 405/`Allow` and
response-header behavior are API extensions documented in `docs/api.md`, not
new OpenAPI response definitions.

## Risks / Trade-offs

- **O1 development-only global exposure** — In local development, any
  `audit.read` holder can read all synthetic products. Mitigation: C-11 limits
  it to `NODE_ENV=development` + synthetic data; production startup fails
  closed; `AuditReadAccessPolicy` isolates the future O1 change. No production
  authorization guarantee is claimed.
- **O2 no read audit** — Access to sensitive records is not accountable beyond
  operational logs. Mitigation: C-12 generates no read-audit events; logs and
  metrics are bounded and explicitly not an audit trail; production blocker.
- **O7 development realm** — A dev realm can drift or be mistaken for
  production. Mitigation: C-13, labelled realm, configurable values, production
  fail-closed guard, no real credentials.
- **T5 identifier search deferred** — Identifier lookup is unavailable in v1.
  Mitigation: C-14 removes `actorIdentifier` from the OpenAPI/query API; no
  plaintext or HMAC lookup is exposed; a future T5-approved change must add
  storage, key rotation and contract together.
- **R-09 configuration gap** — The transaction-timeout name/value/startup
  check are proposed, not decided. Mitigation: startup `SHOW` check, documented
  proposed defaults, §4.1 integration test, R-09 remains open.
- **Cursor signing key lifecycle** — A missing/short key fails startup; there
  is no fallback. Local development stores the key only in ignored `.env`.
  Rotation accepts the previous key until outstanding cursors expire.
  Production key management and multi-replica sharing are operations-owned and
  out of M3 scope; C-15 records the M3 decision. No production secret-manager
  infrastructure is specified.
- **HMAC cursor is not confidential** — It is opaque by convention, not
  encrypted; it contains only the public event anchor, sort values, filter
  fingerprint, key id and expiry. It contains no internal row id, event body
  or secret.
- **JWKS outage** — Authentication fails closed, so `/v1` returns 5xx while
  readiness may remain green (readiness deliberately checks PostgreSQL only).
  Mitigation: bounded timeouts, metrics/logs, documented dependency; no
  anonymous fallback.
- **No token revocation/introspection** — A valid unexpired token remains
  accepted until expiry. Mitigation: short token lifetimes are an
  O7/operations Keycloak configuration responsibility; M3 does not claim
  immediate revocation.
- **Rate limiter is in-memory** — No distributed/multi-replica enforcement.
  Mitigation: documented T9 development limitation; the key-cap eviction is a
  memory safeguard, not a hard security boundary, and no edge/distributed
  guarantee is claimed.
- **Rate limiter sees the direct peer** — Behind a proxy the key may be the
  proxy address. Mitigation: documented development limitation; a proxied
  deployment must configure trusted proxies and re-review the limit.
- **Shared append/read database role** — `audit_app` has `INSERT`/`SELECT` for
  ingestion. The query path issues `SELECT` only, but a compromised API process
  could still insert forged rows. A separate `SELECT`-only reader role would
  require an M2 data-model/spec change; M3 does not add it. The owner must
  accept this defense-in-depth gap or schedule the role split.
- **O2 operational log fields** — M3 intentionally logs only method, route
  template, status and duration; it does not log subject, filters or result
  counts. Expanding access-log fields is an O2 decision and is not claimed.
- **Batch aggregate under O6** — Very large batches can be expensive.
  Mitigation: indexed aggregate, `EXPLAIN` review, no rows loaded into memory;
  O6/T9 remain open.
- **Raw SQL safety** — Parameterized `Prisma.sql` fragments plus fixed
  column/order maps; integration and review verify no interpolation.
- **Test-only Keycloak** — Container may be unavailable in CI. Mitigation:
  local JWKS tests always run; Keycloak smoke test is an explicit acceptance
  prerequisite, not a silent skip in the M3 evidence.

## Migration Plan

1. Apply the `audit_app` `transaction_timeout` role setting through the
   operator/bootstrap role setup (no data migration), and verify both API and
   ingestion connections report the bounded value.
2. No other data migration is planned. If the index review justifies an
   additive index, create a normal Prisma/raw migration, apply it as
   `audit_migrator`, verify grants/constraints and query plans, and record it
   in the M3 evidence.
3. Add `jose@6.3.0` and lockfile integrity; run install/typecheck/build.
4. Add the development Keycloak service and realm import; start it and verify
   discovery/JWKS/token issuance before enabling the guards.
5. Deploy/configure in order: env/config including `AUDIT_READ_SCOPE`,
   `AUDIT_CURSOR_HMAC_KEY`/TTL and the optional previous key, Keycloak realm,
   API with `/v1` routes. Because production remains blocked, this is a
   development rollout only.
6. Rollback: stop the API and Keycloak development service; no data is mutated
   by reads. Revert the change. Changing the active cursor key invalidates
   outstanding cursors unless the previous key remains configured until they
   expire.

## Open Questions

- Exact Keycloak image tag/digest and `jose` provenance evidence are verified at
  implementation; they do not change the specified behavior.
- Whether the index review adds `(batchId, occurredAt, id)` or another additive
  index is deferred to measured `EXPLAIN` evidence.
- Final production rate-limit and `transaction_timeout` values remain
  T9/R-09. C-15 records the M3 cursor-signing/rotation decision; production
  key management, secret-manager integration and multi-replica sharing remain
  operations-owned and out of M3 scope.
- If the owner decides O1 production scoping, O2 or O7 production values
  before implementation, the corresponding policy/config tasks are updated
  before coding; no alternative is silently adopted. C-11–C-13 are
  development-only decisions and do not close those production items.
