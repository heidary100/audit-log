# Proposal: Implement Audit Query API and Keycloak Authentication (M3)

## Why

M2 proves ingestion and persistence, but no authorized caller can read the
stored audit trail. M3 closes the other half of the vertical slice: an
authenticated, read-only query API for events and derived batch results. It
makes AC-01, AC-08 (read side), AC-09 and AC-11 demonstrable and prepares the
console, without claiming production readiness or resolving any open
organizational decision.

The canonical contracts already define the endpoints and envelope. This change
turns them into a testable OpenSpec behavior baseline and an implementation
plan. It makes one narrow, owner-authorized OpenAPI change: removes the
unsupported `actorIdentifier` query filter (C-14). The event schema, envelope
and response semantics are unchanged.

**Phase-map note.** `docs/development.md` maps batch semantics to Phase 6 and
hardening/metrics to Phase 7. M3 deliberately includes the read-only batch
derivation endpoint and query metrics because the owner scoped them here; it
does not add simulated/real authentication event capture or the remaining
Phase 6/7 work. `docs/development.md` is synchronized during implementation.

## What Changes

- Record the M3 development-only decisions in the decision register (C-11–C-15)
  while preserving O1/O2/O7/T5 as open production items.
- Require an explicit `NODE_ENV` at every runtime and operator/bootstrap entry
  point; unset or empty fails closed, so development-only OIDC, cursor-key,
  throttle, `CREATEDB` and broker-account relaxations cannot be selected
  implicitly. This closes the M1 Phase 5 follow-up.
- Add `GET /v1/events`: all supported filters combined with logical AND,
  without `actorIdentifier`, inclusive time bounds, `occurredAt.desc` (default)
  and `receivedAt.asc` orderings, limit 1–200 (default 50), and a versioned
  HMAC-SHA256-signed opaque cursor bound to its ordering and filters.
- Defer identifier search (C-14): remove the unsupported `actorIdentifier`
  filter from the v1 OpenAPI and query API. No raw, plaintext or keyed
  identifier lookup is exposed; a future T5-approved change must define HMAC
  storage, key management/rotation and the contract together.
- Sign cursors with HMAC-SHA256 using `AUDIT_CURSOR_HMAC_KEY` (at least 32
  cryptographically random bytes), a version/key identifier, constant-time
  verification, configurable TTL and active/previous-key rotation. No fallback
  key; the local secret is stored only in the ignored `.env`. Both documented
  sorting modes use the same semantics.
- Enforce the **incremental-traversal visibility horizon**: `receivedAt.asc`
  returns only rows at or below `now − INGEST_VISIBILITY_LAG_SECONDS`; the lag
  SHALL strictly exceed the enforced maximum ingestion transaction duration.
  The `transaction_timeout` configuration name/value and startup proof remain
  R-09 and are proposed, not decided.
- Add `GET /v1/events/{eventId}` returning the documented stored-event
  envelope (`receivedAt`, trusted `producerId`, `redactionApplied`,
  `redactedPaths`, canonical `event`) and never exposing the internal row id.
- Add `GET /v1/producers/{producerId}/batches/{batchId}`: request-time
  derivation from stored items plus attributed rejections, producer-scoped,
  with `IN_PROGRESS`/`INCOMPLETE`/`COMPLETE`/`INTEGRITY_ERROR`, the six
  integrity-issue codes and the documented status invariants. No summary row,
  counter or mutable table is added.
- Add Keycloak OpenID Connect bearer authentication for every `/v1` endpoint:
  issuer, audience, access-token type, JWKS signature, expiry/not-before
  validation; a configurable audit-read role (development placeholder
  `audit.read`); and distinct RFC 9457 `401` (missing/invalid/expired token) and
  `403` (authenticated, missing role) responses.
- Permit global `audit.read` access only with `NODE_ENV=development`,
  `AUDIT_READ_SCOPE=global`, `AUDIT_SYNTHETIC_DATA_ONLY=true`, and loopback
  database/issuer/explicit-JWKS/broker hosts. Production startup fails closed
  if global unrestricted access is configured or no product-level
  authorization is approved; no production authorization guarantee is claimed
  (C-11). The synthetic attestation is an operator assertion, not data
  inspection.
- Add a **development-only Keycloak realm, client and test users** in the
  project Compose environment, clearly labelled and excluded from any
  production claim. Realm, client and claim placement remain O7; all values
  are configuration, not invented organizational decisions. Production startup
  refuses development settings/defaults and placeholders (C-13).
- Add request validation and sanitized RFC 9457 errors for `400`, `401`,
  `403`, `404`, `405`, `429` and `5xx`, with `application/problem+json`,
  `WWW-Authenticate` on `401` and `Retry-After` on `429`. There is no `422`.
- Add configurable request throttling with a documented development default;
  production values remain T9. Add query metrics and safe logging (no tokens,
  bodies, payloads or secret values).
- Add `/v1` response hardening and a `/v1`/`/v1/*` catch-all: RFC 9457
  `401`/`404`/`405` with `Allow: GET`, `Cache-Control: no-store`, nosniff,
  `Referrer-Policy`, no ETag, and `ENABLE_HSTS`-gated host-wide HSTS for
  TLS-terminated deployments.
- Keep the read path read-only: the query path issues `SELECT` only, the M2
  application-role grants are unchanged (the same role still inserts on the
  ingestion path), no read-audit record is created (O2/C-12), and no archive
  search is added (T3 open).

## Capabilities

### New Capabilities

- `audit-event-query`: Supported-filter event search without
  `actorIdentifier` (T5 deferred), single-event detail, stored-event envelope,
  ordering, versioned HMAC-SHA256 cursor pagination with TTL/key rotation,
  visibility horizon, request validation, error responses, rate limiting and
  query observability.
- `audit-batch-result`: Producer-scoped, request-time batch derivation,
  completeness/staleness status, integrity issues, counts, timestamps, and
  non-disclosure of ingestion-rejection details.
- `audit-api-authentication`: Keycloak OIDC bearer authentication, configurable
  audit-read role authorization, development-only global access with
  production fail-closed safeguards, `401`/`403` separation, development-realm
  configuration, authorization-policy isolation for O1, and the no-read-audit
  posture for O2.

### Modified Capabilities

None. The six accepted M2 capabilities (ingestion, validation, redaction,
persistence, rejection store, producer identity) are unchanged. The query path
reuses their stored projections; it adds no ingestion, redaction or producer
identity behavior.

## Impact

- **Code:** `apps/api` gains a query module (controllers, DTO/parameter
  validation, cursor codec, event repository, batch derivation), an auth module
  (OIDC verifier, JWKS cache, guard, role-claim extraction, authorization
  policy), error filters, throttling and query metrics. The existing
  `AppModule`, environment schema and health/metrics wiring are extended.
- **Dependencies:** exact-pinned runtime dependency `jose@6.3.0` for JWT/JWKS
  verification (MIT; lockfile integrity and provenance re-verified at
  implementation; no bespoke JWT verification). No new framework, ORM or cache
  service. Parsing, cursors and throttling are first-party.
- **Infrastructure:** `infra/docker-compose.yml` gains a development-only
  Keycloak service on a loopback-only, non-conflicting port (proposed `8180`)
  with a checked-in realm import containing only synthetic development users
  and clients. No `other-*` container, port, database or volume is touched.
  PostgreSQL and RabbitMQ remain as specified by M2. An additive query index
  may be added if measured `EXPLAIN` plans justify it; no data-model behavior
  changes.
- **Configuration:** `.env.example` gains OIDC issuer/audience/client, token
  type, role claim mapping, role name, JWKS/cache/timeout, throttle
  (`QUERY_RATE_LIMIT_MAX_KEYS`), `AUDIT_READ_SCOPE`, HMAC cursor signing
  (`AUDIT_CURSOR_HMAC_KEY`, active/previous key IDs, TTL), `ENABLE_HSTS`,
  visibility-lag, transaction-timeout and batch-staleness settings.
  Development defaults are labelled; the local cursor secret is only in the
  ignored `.env`; production still fails closed where T1/O1/O7/T9 are
  unresolved.
- **Documentation:** during implementation/archive, synchronize
  `docs/development.md` (Keycloak version, dev realm, explicit `NODE_ENV`,
  cursor signing/TTL/rotation, production safeguards, commands, response-header
  notes), `docs/api.md` (implementation status, removal of
  `actorIdentifier`/future T5 lookup, HMAC cursor semantics, and the
  catch-all/405/`Allow`/response-header behavior as API extensions),
  `docs/security.md` (implemented authentication/authorization, token
  type/JWKS HTTPS, response headers, the §8 access-log narrowing, T5
  identifier deferral, and remaining O1/O2/O7 limitations),
  `docs/decision-register.md` (C-11–C-15) and `docs/README.md` status.
- **Contracts:** the event schema
  `docs/schemas/event.v1.schema.json` is **unchanged**. The canonical OpenAPI
  `docs/schemas/openapi.v1.yaml` receives exactly the owner-authorized C-14
  change: removal of the unsupported `actorIdentifier` query parameter. No
  endpoint, stored-event envelope or other response semantics change. The
  event's `actor.identifier` field remains; it is not searchable in v1. A
  future T5-approved change must add HMAC storage, key management/rotation and
  the query contract together.
- **ADRs:** all 12 remain **Proposed**; no status changes.
- **Out of scope:** console features (M4), end-to-end acceptance (M5),
  REST ingestion (T4), archived-data search (T3), production Keycloak realm or
  operations values (O7), production product-level read scoping (O1), read
  auditing (O2), HMAC identifier storage/search (T5), real Keycloak
  login/logout capture (T2), production rate-limit values (T9), production
  deployment/TLS/secret manager, and any write, correction or delete API. M4
  must remove the stale console `actorIdentifier` query parameter and add a
  contract check; M3 does not modify console source.

## Acceptance criteria for M3

M3 is complete when the query subset of the MVP criteria is proven against the
real implementation and development infrastructure:

- **AC-01:** a contract-valid event published through the M2 ingestion path is
  returned by `GET /v1/events/{eventId}` with `receivedAt` and `producerId`.
- **AC-08 (read side):** a 3-item batch with 2 items reports `IN_PROGRESS`,
  becomes `COMPLETE` with the correct overall outcome after the third, and a
  duplicate sequence reports `INTEGRITY_ERROR`.
- **AC-09:** the default ordering works with a signed cursor, and
  `receivedAt.asc` traversal has no permanent gap under the documented
  concurrent-transaction test; cursor TTL, tamper, expiry and active/previous
  key rotation are verified.
- **AC-11:** unauthenticated requests get `401`, authenticated requests without
  the audit-read role get `403`, and authorized requests get `200`.
- **AC-12 (revised):** simulated LOGIN/LOGOUT events can be stored and queried
  through existing fixtures, but **identifier search is deferred and
  `actorIdentifier` is not a v1 parameter**; unresolved plaintext is never
  stored or returned. A future T5-approved change is required before lookup is
  claimed.
- **Production safeguards:** production startup fails if global unrestricted
  audit access is configured, development Keycloak settings/defaults are used,
  or no approved product-level authorization exists. Development global access
  is restricted to synthetic local data; no production authorization guarantee
  is claimed.
- **AC-13/AC-14:** existing liveness/readiness behavior is unchanged and query
  metrics are exposed without sensitive data.
- **AC-15:** the development infrastructure stack (PostgreSQL, RabbitMQ and
  Keycloak) starts with the documented Compose command and the API runs as
  documented against it; full demo acceptance remains M5.

Production blockers T1, T5, O1, O2, O7, R-01, R-02, R-03, R-09, T6, T9, T11 and
the rest of the decision register remain open. M3 is development/synthetic
scope only.

## Open decisions and explicit non-claims

- **O1 (product read scoping):** C-11 permits global `audit.read` access only
  with `NODE_ENV=development`, `AUDIT_SYNTHETIC_DATA_ONLY=true`, and loopback
  database/issuer/explicit-JWKS/broker hosts. Production startup fails closed
  until product-level authorization is approved; no production authorization
  guarantee is claimed. The policy is isolated behind one boundary for a later
  O1 decision.
- **O2 (read auditing):** C-12 creates no read-audit events. Logs narrow to
  method, route template, status and duration; metrics use bounded
  resource/status/outcome, auth-failure and rate-limit labels only. Neither
  includes subject, filter values or result counts, and neither is an
  accountability audit trail. `docs/security.md` §8 is synchronized during
  implementation; any expansion is an O2 decision and O2 remains open.
- **O7 (Keycloak realm/client/roles):** C-13 uses a local development-only
  realm/client/role mapping. Production values are operations-owned and open;
  production startup refuses development settings/defaults and placeholders.
- **T5 (HMAC identifiers):** C-14 removes the unsupported `actorIdentifier`
  filter from v1. HMAC storage/sign-off/key management/rotation remain open;
  no raw, plaintext or keyed identifier lookup is exposed. A future
  T5-approved change must add storage, key management and the contract
  together. AC-12 identifier search is not claimed.
- **R-09 (transaction timeout):** the visibility-horizon startup check is
  implemented with a proposed configuration name and development value; the
  final name/value and PostgreSQL operational verification remain open.
- **T9 (numeric settings):** development defaults for throttling, cursor TTL,
  lag and staleness are labelled as development-only; production values remain
  open.
- **T3/T4/T2:** no archived-data search, no REST ingestion and no real
  Keycloak event capture are added.
- **Cursor signing (C-15):** versioned HMAC-SHA256 cursors, at least 32 random
  key bytes in `AUDIT_CURSOR_HMAC_KEY`, no fallback, local secret only in the
  ignored `.env`, configurable TTL and active/previous-key acceptance until
  expiry. Production key management/secret-manager infrastructure is
  operations-owned and out of M3 scope.
- **Database role split:** M3 keeps the M2 `audit_app` INSERT/SELECT role for
  ingestion. The query path issues SELECT only, but no SELECT-only reader role
  is added; the owner must accept or schedule that defense-in-depth split.
- **Guarantees:** at-least-once delivery and at-most-one stored row per
  `eventId` remain the M2 wording; no exactly-once, post-commit durability or
  producer-level fault-isolation claim is added.
