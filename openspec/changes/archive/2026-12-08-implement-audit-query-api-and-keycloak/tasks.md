# Tasks: Audit Query API and Keycloak Authentication (M3)

> **Status: proposed — do not implement yet.** Implementation is blocked until
> the repository owner and ChatGPT have reviewed and approved this change. Every
> task below is unchecked. No task authorizes staging, committing, pushing,
> branch changes, volume/database deletion, production actions, contract edits,
> or an ADR status change.
>
> **Scope guard.** Do not implement O1 production product scoping, O2 read
> auditing, T5 HMAC identifiers, T2 real Keycloak event capture, T3 archived
> search, T4 REST ingestion, production TLS/secret-manager/deployment, or any
> write/correction API. Do not edit `docs/schemas/event.v1.schema.json` or any
> ADR status. Do not edit `docs/schemas/openapi.v1.yaml` except the single
> owner-authorized C-14 removal of the `actorIdentifier` query parameter; no
> other endpoint, envelope or parameter changes. Keep every new first-party
> source file inside the 100% coverage input.

## 1. Dependencies, configuration and shared inputs

- [x] 1.1 Add `jose@6.3.0` as an exact runtime dependency (no caret/tilde),
  update the lockfile, and verify `pnpm install --frozen-lockfile`,
  `pnpm -C apps/api typecheck` and `pnpm -C apps/api build`; record the exact
  version, MIT license, lockfile integrity and available provenance evidence.
  Do not add a second JWT/JWKS library, `class-validator`, a rate-limit
  framework, or a bespoke crypto implementation.
- [x] 1.2 Extend `apps/api/src/config/env.validation.ts` with the M3 settings:
  Keycloak issuer/client/audience/role source/role name/optional JWKS
  URI/timeouts/cache/clock tolerance/allowed algorithms/token type;
  `AUDIT_READ_SCOPE` (closed enum, only `global` in M3);
  `AUDIT_SYNTHETIC_DATA_ONLY`; `AUDIT_CURSOR_HMAC_KEY`, active/previous key IDs,
  optional previous key and TTL; rate-limit window, count and key cap; batch
  staleness; visibility lag; `ENABLE_HSTS`; proposed
  `INGEST_TRANSACTION_TIMEOUT_MS=25000`. Decode canonical base64 and require at
  least 32 decoded key bytes for active and previous keys; reject malformed,
  non-canonical or ambiguous encodings; no fallback. Require a positive cursor
  TTL with a configured upper bound. Provide labelled development defaults,
  reject malformed values, require HTTPS outside development/test, reject
  dangerous algorithms, and keep the existing M2 production guards. Verify
  every accepted and rejected branch with unit tests, including missing, empty,
  wrong-type, 31/32-byte decoded boundaries, a 32-character base64 value
  (24 decoded bytes), non-canonical base64, TTL
  zero/negative/above-maximum, non-HTTPS and production-placeholder cases.
- [x] 1.3 Add a startup check that parses `INGEST_VISIBILITY_LAG_SECONDS` and
  `INGEST_TRANSACTION_TIMEOUT_MS`, requires lag to be a positive integer
  strictly greater than the transaction timeout, queries PostgreSQL
  `SHOW transaction_timeout`, and fails closed when it is missing, unparsable,
  `0`, or greater than the configured maximum. Apply the same bound to both the
  API and ingestion-consumer connections by deriving an idempotent
  `ALTER ROLE audit_app SET transaction_timeout = '<configured value>'` from
  `INGEST_TRANSACTION_TIMEOUT_MS` in the operator/bootstrap role setup (or an
  equivalent per-pool setting), and verify `SHOW` on both connections. Add
  unit tests for the parser/relationship (including equality, disabled and
  above-maximum cases) and for the new `role-bootstrap` SQL/template branch;
  integration tests alone do not satisfy the coverage gate. Keep R-09 open and
  document the values as proposed development defaults.
- [x] 1.4 Update `.env.example` with the development OIDC values
  (`http://127.0.0.1:8180/realms/audit-dev`, `audit-service`, role source
  `realm`, `audit.read`, token type `Bearer`, clock tolerance and JWKS cache
  defaults), `AUDIT_READ_SCOPE=global`, `AUDIT_CURSOR_HMAC_KEY=` (empty
  placeholder; at least 32 random bytes only in ignored `.env`),
  active/previous key IDs, `AUDIT_CURSOR_TTL_SECONDS`, throttle defaults,
  `ENABLE_HSTS=false`, `INGEST_VISIBILITY_LAG_SECONDS=30` and
  `INGEST_TRANSACTION_TIMEOUT_MS=25000` (strictly below the lag); label every
  development value, add no real secret, and keep production operations values
  absent. Put any Keycloak bootstrap/admin credential in the existing
  operator/test environment (which also gets an explicit `NODE_ENV`), not the
  runtime schema. Verify `docker compose -f infra/docker-compose.yml config`
  resolves and the runtime loader cannot read operator credentials.
- [x] 1.5 Add the HMAC cursor-key validation helper: canonical base64 decode
  `AUDIT_CURSOR_HMAC_KEY` and the optional previous key; require at least 32
  decoded bytes for both; reject malformed/non-canonical encodings; require
  distinct 1–64-character key IDs using `[A-Za-z0-9._-]` and distinct key
  material; fail startup if missing/short/invalid; no generated, hardcoded or
  fallback key.
  Validate active-only and active-plus-previous configurations; add unit tests
  for missing, short, invalid, 31/32-byte boundaries, 32-character base64,
  duplicate IDs/material, mismatched ID/key and no key material in logs.
  Document the local secret only in ignored `.env`; production key management
  remains operations-owned (C-15).
- [x] 1.6 Extract the strict RFC 3339 parsing/calendar validation currently in
  `apps/api/src/validation/timestamp.ts` into a shared function that returns the
  UTC microsecond representation and a `Date` only where needed. Preserve M2
  ingestion behavior and error classification exactly; add regression tests for
  leap days, offsets, fractional precision, out-of-range components and the
  existing occurredAt normalization.
- [x] 1.7 Require an explicit `NODE_ENV` in the runtime schema,
  `db-bootstrap.ts` and `broker/config.ts`; remove the development default in
  operator paths, default `DB_BOOTSTRAP_CREATEDB` to false, and add `NODE_ENV`
  to `.env.operator.example`. Replace the existing unset/empty-defaults-to-
  development schema/broker tests with unset/empty failure cases, and add
  tests for the development issuer, dev realm, missing/short cursor key and
  placeholder OIDC values. Verify no `CREATEDB`, development broker account or
  development configuration is produced from an unset mode. This closes the M1
  Phase 5 follow-up; keep `.env.example`'s explicit `NODE_ENV=development` and
  document the production requirement.
- [x] 1.8 Ensure the owner-approved C-11–C-15 entries in
  `docs/decision-register.md` are referenced by the implementation docs and
  tests; do not invent new IDs or close O1/O2/O7/T5. C-15 covers the M3 cursor
  signing decision; production key management remains operations-owned.

## 2. HTTP foundation, errors, throttling and observability

- [x] 2.1 Add RFC 9457 problem-details error classes and a filter scoped to
  `/v1`: `application/problem+json`, `type: about:blank`, standard title,
  status and sanitized detail; 400 for parser/cursor errors, 401 with
  `WWW-Authenticate` for authentication failures, 403 for authorization, 404
  for hot-storage misses, 405 with `Allow: GET` for unsupported methods, 429
  with integer `Retry-After`, 503 for unavailable database/JWKS, 500 for
  unexpected errors, and no 422. Add a prefix middleware/catch-all matching
  `/v1` and `/v1/*` that applies the guards/problem filter to unknown paths and
  unsupported methods, with 401-before-405 precedence. Verify every mapping,
  content type, header, sanitization,
  `/v1`/`/v1/`/`/v1/unknown`/`POST /v1/events` behavior (with and without a
  token) and the health/metrics bypass with unit tests and a Nest HTTP test.
- [x] 2.2 Add the first-party fixed-window request limiter for `/v1`, keyed by
  remote address, with lazy expiry pruning, a hard `QUERY_RATE_LIMIT_MAX_KEYS`
  cap with expired/oldest eviction, configured window/count, integer
  `Retry-After`, and no distributed/multi-replica claim. Verify within-limit,
  over-limit, window rollover, pruning, eviction at the key cap, header
  calculation and config failure with fake-clock unit tests.
- [x] 2.3 Extend the existing Prometheus registry with bounded-label query
  metrics (resource/status/outcome request count, duration histogram,
  authentication failure reason, rate-limited count) and initialize bounded
  series for a complete first scrape. Verify labels never include token,
  subject, `producerId`, `eventId`, cursor or filter values; verify exposition
  through the existing `/metrics` test.
- [x] 2.4 Add safe query logging through the existing logger abstraction:
  method, route template, status and duration only; no bearer token, query
  string value, event body, redacted value, batch payload or SQL. Verify with
  captured-log tests that sensitive fixtures never appear.
- [x] 2.5 Establish the route-path convention before concrete controllers:
  `/v1` controllers use explicit `v1/...` paths and no global prefix changes
  `/health/live`, `/health/ready` or `/metrics`. Do not register nonexistent
  controllers here; concrete registration happens in 5.3/6.3. Verify the
  convention, the `/v1` and `/v1/*` catch-all behavior and operational-path
  regression with focused route tests.
- [x] 2.6 Add `/v1` response hardening: `Cache-Control: no-store`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, disabled
  ETag, and `ENABLE_HSTS`-gated host-wide HSTS only for TLS-terminated
  deployments (never on development HTTP). Use a reviewed first-party
  middleware or exact-pinned helmet; add HTTP header tests for enabled/disabled
  HSTS, including `ENABLE_HSTS=true` over HTTP emitting no HSTS, and confirm
  `/health`/`/metrics` status, body and authentication behavior is unchanged
  (HSTS intentionally applies host-wide on HTTPS). Document that production TLS
  deployments set `ENABLE_HSTS=true` or record proxy-owned HSTS.

## 3. Keycloak authentication and authorization

- [x] 3.1 Implement the OIDC discovery/JWKS client behind a first-party
  interface: explicit `KEYCLOAK_JWKS_URI` or issuer discovery, lazy cached
  retrieval, bounded timeout, cache max age and cooldown, issuer consistency
  check, HTTPS enforcement for the issuer/explicit JWKS/discovered `jwks_uri`
  outside development/test, non-HTTPS redirect rejection, and fail-closed error
  classification. Unit-test success, malformed discovery/JWKS, timeout,
  unreachable endpoint, issuer mismatch, insecure explicit/discovered JWKS,
  cache reuse/refresh and the configured cache/tolerance boundaries with a
  local HTTP fixture; do not require Keycloak for unit tests.
- [x] 3.2 Implement bearer extraction and token verification with
  `jose@6.3.0`: exactly one `Bearer` credential (case-insensitive scheme),
  issuer, audience, allowed asymmetric algorithms (default `RS256`; never
  `none`/HMAC), JWKS signature, `exp`, `nbf`, configured clock tolerance, the
  configured access-token type marker (Keycloak payload `typ` by default;
  verify the exact location against a real dev-realm token) and a non-empty
  string `sub`. Reject ID/non-access tokens. Map every verification failure to
  401 with a generic detail; map JWKS/discovery unavailability to 503. Unit-test
  missing, malformed, duplicated, expired, not-yet-valid, wrong issuer, wrong
  audience, wrong key, disallowed algorithm, ID token, missing or non-string
  `sub` and JWKS failure cases.
- [x] 3.3 Implement role extraction from the configured source
  (`realm_access.roles` or `resource_access.<clientId>.roles`) and role name.
  Treat missing/malformed/non-array claims as no role, never a crash. Unit-test
  both placements, extra roles, missing client, non-string entries, empty role
  name and the development `audit.read` value.
- [x] 3.4 Add the authentication guard and role guard in the documented order:
  throttle, bearer authentication (401), role authorization (403). Attach only
  `{ subject, roles }` to the request; never echo or log the token/claims.
  Verify guard ordering, 401-before-400/404/403, 403-before-resource lookup,
  the 429-before-401 behavior when the pre-authentication throttle rejects an
  abusive request, below-limit 401 behavior, authorized pass-through,
  health/metrics exclusion and repeated-invocation safety with unit and Nest
  HTTP tests.
- [x] 3.5 Add the `AuditReadAccessPolicy` seam implementing C-11:
  `AUDIT_READ_SCOPE=global` is permitted only with `NODE_ENV=development`,
  `AUDIT_SYNTHETIC_DATA_ONLY=true`, and loopback database, issuer, explicit
  JWKS (if configured) and broker hosts; production fails closed until
  product-level authorization is approved. The synthetic attestation is an
  operator assertion, not data inspection.
  `source.product` is never an authorization input and `producerId` is never
  inferred from it. Unit-test the policy and record in code comments/docs that
  a future O1 decision replaces this policy only. Do not implement production
  producer scoping or a Keycloak producer claim.
- [x] 3.6 Add the OIDC/authorization configuration startup guards:
  missing/malformed issuer, audience, client, role source/name/token type,
  non-HTTPS issuer/explicit JWKS outside development/test, unsupported
  algorithm, production placeholder values, production `AUDIT_READ_SCOPE`
  (any value while O1 is open), a non-global/unknown scope, missing
  `AUDIT_SYNTHETIC_DATA_ONLY` or non-loopback database/issuer/JWKS/broker hosts
  under global development access, and development-realm selection must fail
  closed. Enumerate the production denylist (loopback/example.invalid/
  change_me/local-dev hosts, `audit-dev` realm, development client/role values;
  M3 unconditionally denies those values and a future O7-approved change may
  update the guard) and require explicit production values for
  security-relevant numeric settings (cursor TTL, clock tolerance, JWKS
  cache/timeout, throttle, visibility lag, transaction timeout, batch
  staleness). Unit-test each branch through exported pure guards or an injected
  no-op T1 guard, asserting the exact M3 reason; a generic production failure
  is not sufficient. Document that the M2 T1 production guard still blocks
  production startup independently.
- [x] 3.7 Add the development-only Keycloak service to
  `infra/docker-compose.yml`: exact-pinned image tag/digest (no `latest`),
  loopback-only `127.0.0.1:8180`, `audit-net`, no `other-*` interaction, a
  healthcheck, `start-dev`, and a checked-in `audit-dev` realm import with an
  `audit-service` client, audience mapper, realm role `audit.read`, synthetic
  users `audit-reader` (role) and `audit-no-role` (no role), and clearly fake
  development passwords. Verify the stack starts, discovery/JWKS are reachable,
  a token carries the issuer/audience/role, the realm is labelled
  development-only, no real credential or organization value is committed, and
  record the access-token marker/location observed from the dev realm so
  `KEYCLOAK_TOKEN_TYPE` and the verifier are aligned.
- [x] 3.8 Add real Keycloak smoke/integration tests for AC-11: no token -> 401,
  valid token without role -> 403, valid token with role -> 200 for event and
  batch queries. Skip only when the development Keycloak is absent; make
  "container started" an explicit M3 acceptance prerequisite so a skip cannot
  silently substitute for the acceptance evidence. Verify the `401` has
  `WWW-Authenticate` and the `403` does not reveal resource existence.

## 4. Query parsing and cursor

- [x] 4.1 Implement the strict list-events parameter parser for `order`,
  `from`/`to`, `receivedFrom`/`receivedTo`, `category`, `action`, `outcome`,
  `producerId`, `sourceProduct`, `sourceEnvironment`, `actorType`, `actorId`,
  `entityType`, `entityId`, `batchId`, `requestId`, `correlationId`, `limit`
  and `cursor`. Reject unknown, repeated and empty parameters, including
  `actorIdentifier` as unknown; normalize timestamps to UTC microseconds;
  enforce canonical enums, lowercase UUIDs, producer pattern and lengths;
  default `order` to `occurredAt.desc` and `limit` to 50 with 1–200 bounds.
  Unit-test every parameter, boundary, invalid value and accepted default; add
  a contract test that the parser's enums/patterns/limits match the canonical
  OpenAPI/event schema without editing them.
- [x] 4.2 Implement the detail `eventId` and batch `producerId`/`batchId` path
  parsers with the same canonical rules. Unit-test valid, uppercase/URN UUIDs,
  malformed values, overlong text and empty segments.
- [x] 4.3 Implement the cursor codec: versioned payload with key identifier
  (1–64 characters `[A-Za-z0-9._-]`), ordering, keyed filter fingerprint,
  exact sort timestamp, public `eventId` anchor, issue time and expiry;
  base64url body plus detached HMAC-SHA256 signature. Use `AUDIT_CURSOR_HMAC_KEY`, constant-time
  verification, configurable TTL and active/previous-key acceptance until
  expiry. Signing and filter fingerprint use distinct domain prefixes to avoid
  cross-protocol reuse. Strict decoding and generic 400 on tamper, expiry,
  unknown key, malformed or filter/order mismatch. Unit-test round-trip, tamper,
  truncation, wrong key, unknown/previous key, unsupported version, invalid
  base64/JSON, filter/order mismatch, TTL boundary, internal-id non-disclosure
  and both ordering modes; verify the largest key ID plus maximal filters keeps
  `nextCursor` ≤512 characters; property-test round-trip and binding
  invariants.
- [x] 4.4 Implement canonical, HMAC-keyed filter fingerprinting (keyed with the
  cursor key identified by the cursor key id) over normalized filters and
  ordering, stable across key order and equivalent absent/empty forms, and bind
  it to the cursor. Signing and fingerprint use distinct domain prefixes.
  Unit-test stability, difference on every filter/order change and idempotence;
  property-test distinct normalized queries produce distinct fingerprints
  (with a documented hash-collision caveat) and that an unkeyed/leaked cursor
  does not confirm filter values offline.
- [x] 4.5 Implement the cursor-issuance/consumption service: issue only when a
  further row exists, null on the last page, add issue/expiry times, resolve the
  public `eventId` anchor server-side, keep the encoded cursor ≤512 characters,
  and never expose encoded payload as structured data in logs or errors.
  Unit-test first page, middle page, last page, expired cursor, rotated key,
  maximum key ID/filter length and invalid cursor.

## 5. Event query path

- [x] 5.1 Implement the parameterized list repository with `Prisma.sql`
  fragments: all supported filters combined with AND (no `actorIdentifier`),
  inclusive time bounds, both keyset orderings, `limit + 1`, exact timestamp
  text, database-clock visibility horizon only for `receivedAt.asc`, `batchId`
  spanning producers unless `producerId` is also supplied, and no internal id
  in the response projection. Resolve the cursor's public `eventId` anchor to
  the internal ordering id; a missing anchor yields 400. Unit-test every
  condition branch, both directions, horizon inclusion/exclusion, empty result,
  limit+1 and exact-timestamp mapping; verify no user value is
  string-interpolated.
- [x] 5.2 Implement the single-event repository by canonical `eventId` and the
  envelope mapper: exact `receivedAt` text, trusted `producerId`,
  `redactionApplied = redactedPaths.length > 0`, stored paths and canonical
  event; never select/return the internal id. Unit-test present, absent,
  malformed path, redacted/unredacted and internal-id exclusion.
- [x] 5.3 Implement the event list/detail controllers and query service:
  parse, authorize/policy, query, map, serialize; return 404 for hot-storage
  misses and never attempt archive search. Unit-test controller/service
  behavior and add Nest HTTP tests for 200/400/401/403/404, including
  `actorIdentifier` as a rejected unknown parameter.
- [x] 5.4 Run `EXPLAIN (ANALYZE, BUFFERS)` for representative filters,
  especially `batchId` without `producerId`; add the minimum additive index
  justified by the plans (likely `(batchId, occurredAt DESC, id DESC)`) with a
  Prisma schema entry, an additive migration, migration integration validation
  and `docs/data-model.md` sync. Do not add speculative indexes; record the
  plans and the decision in M3 evidence.
- [x] 5.5 Implement the required concurrent-transaction pagination test from
  `docs/development.md` §4.1 against live PostgreSQL: open a transaction,
  insert an event, hold it, commit a later event, advance a `receivedAt.asc`
  reader, commit within `transaction_timeout`, and prove the reader cannot
  permanently miss the held event and receives it exactly once after the
  horizon. Also verify a transaction held past the timeout is aborted and can
  never commit behind an advanced cursor. Re-run the M2 pause/requeue and
  ack-after-commit tests with the `audit_app` timeout applied: an ingestion
  transaction exceeding the bound is aborted, the consumer does not
  acknowledge, no partial event/rejection row commits, and the message remains
  available for redelivery.
- [x] 5.6 Add live integration tests for filter intersection, inclusive
  microsecond bounds, both orderings, tie-breakers, keyset walks, visibility
  horizon, detail lookup, redaction metadata, 404 and `actorIdentifier` ->
  400. Verify the response envelope against the canonical OpenAPI schema and
  confirm no internal id or removed value appears. Assert `audit_events` and
  `ingestion_rejections` row counts are unchanged after reads and that
  `audit_app` still lacks `UPDATE`/`DELETE`/`TRUNCATE`/DDL privileges. Assert
  the query repository does not read `actorIdentifierHmac`, and no unresolved
  identifier lookup is exposed.

## 6. Batch result path

- [x] 6.1 Implement the parameterized batch aggregate repository: item counts,
  success/failure counts, distinct declared totals, distinct source pairs,
  defensively detected duplicate/out-of-range sequences, min/max occurred and
  received timestamps, database-evaluated stale-window boolean, and attributed
  rejection counts grouped by reason for the exact `(producerId, batchId)`.
  Unit-test empty/items-only/rejections-only/both, null producer attribution,
  duplicate/out-of-range/other/unrecognized reasons (unrecognized maps to
  `REJECTED_ITEMS` and is never ignored) and exact timestamp mapping; verify
  parameterization.
- [x] 6.2 Implement the pure `deriveBatchResult` function per
  `docs/data-model.md` §4: 404 on both empty; single declared total or null;
  fixed-order integrity issues with positive counts; INTEGRITY_ERROR and null
  outcome on any issue; COMPLETE/SUCCESS/FAILURE/PARTIAL; IN_PROGRESS vs
  INCOMPLETE using the database stale boolean; counts/timestamps and
  missingCount rules. Unit-test every documented example and boundary;
  property-test counts partitioning, outcome-only-on-COMPLETE, integrity
  implication and missing-count rules.
- [x] 6.3 Implement the batch controller/service and canonical response
  mapping: 200/400/401/403/404, no rejection payload/hash/broker identity/
  internal id, stable issue order and optional `detail` omitted. Unit-test and
  add Nest HTTP tests; validate the response against the canonical
  `BatchResult` schema.
- [x] 6.4 Add live integration tests for producer isolation, same `batchId`
  across producers, incomplete -> complete transitions, duplicate/out-of-range/
  other attributed rejections, unattributable rejections, only-rejection
  batches, null timestamps and 404. Assert batch reads leave audit-event and
  rejection row counts unchanged.
- [x] 6.5 Apply the `AuditReadAccessPolicy` to the batch path and test the
  full development-only global guard: `NODE_ENV=development` +
  `AUDIT_READ_SCOPE=global` + `AUDIT_SYNTHETIC_DATA_ONLY=true` + loopback
  database/issuer/JWKS/broker hosts can query local synthetic producers;
  `source.product` is not consulted; production startup fails closed; no
  producer scoping is claimed.

## 7. Contract, documentation and review preparation

- [x] 7.1 Extend `packages/contracts` tests to validate representative
  `EventPage`, `StoredEvent` and `BatchResult` responses against the canonical
  OpenAPI schemas, and to assert the source-based parameter references/enums/
  patterns used by the parser. Assert `actorIdentifier` is absent and the exact
  remaining parameter set/references resolve. This does not mechanically prove
  the pre-M3 C-14 diff; record the manual
  `git diff 738b957 -- docs/schemas/...` (empty) in the evidence record. Do not
  add or edit a duplicate contract. Verify `pnpm contract` passes with the
  existing Redocly config and bundle.
- [x] 7.2 Synchronize documentation without changing decision statuses:
  `docs/development.md` (Keycloak dev version/port/realm/commands, explicit
  `NODE_ENV`, M3 test commands, proposed R-09 settings, cursor
  signing/TTL/rotation, production safeguards, response-header/HSTS and
  phase-map notes), `docs/api.md` (implementation status, `actorIdentifier`
  removal/T5 deferral, HMAC cursor semantics, `/v1` catch-all/405/`Allow: GET`
  and response-header behavior documented as API extensions not represented in
  the canonical OpenAPI), `docs/security.md` (implemented auth, OIDC token
  type/JWKS HTTPS, response headers, dev realm, T5 identifier deferral,
  O1/O2/O7 residuals, and the §8 access-log narrowing),
  `docs/decision-register.md` (C-11–C-15), `docs/README.md` and
  `infra/README.md`. Leave the event schema and all ADR statuses untouched;
  the only canonical OpenAPI change is the C-14 removal.
- [x] 7.3 If task 5.4 adds an index, update `docs/data-model.md` with the exact
  index and verify the migration is applied as `audit_migrator`; otherwise
  record that no schema/migration change was needed.
- [x] 7.4 Prepare the M3 evidence record with commands, test counts, coverage,
  contract/OpenAPI results, Keycloak smoke evidence, AC mapping, known defects,
  residual risks and Git status. Do not stage/commit.
- [x] 7.5 Record the M4 follow-up: remove the stale `actorIdentifier` parameter
  from `apps/console/src/api/types.ts`/client and add a console/API contract
  check against the OpenAPI parameter set. No console source is modified in M3;
  the follow-up is recorded in the proposal/design/evidence.

## 8. End-to-end verification, acceptance and independent review

- [x] 8.1 Start PostgreSQL, RabbitMQ and the development Keycloak with the
  documented Compose command; with the operator environment, run the documented
  bootstrap and migration commands (`pnpm -C apps/api db:bootstrap`,
  `pnpm -C apps/api db:migrate`, `pnpm -C apps/api broker:bootstrap`, including
  the derived `transaction_timeout` role setting) before API/consumer startup.
  Start the API and ingestion consumer with the documented commands after
  bootstrap. Verify the realm import, discovery, JWKS, synthetic tokens and
  RabbitMQ health. Run the AC-11 smoke tests with the container present, not
  skipped, and below the rate limit so the expected 401/403/200 outcomes are
  observable.
- [x] 8.2 With the stack and operator bootstrap/migration from 8.1 applied, run
  `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`,
  `pnpm -C apps/api test:coverage`, `pnpm -C apps/api test:integration`,
  `pnpm contract`, `pnpm lint` and `pnpm -C apps/api build`. Record exact
  pass/fail/skip counts and confirm 100% statements/lines/functions/branches
  globally and per file with every new source file covered and no
  coverage-ignore directives.
- [x] 8.3 Verify the M3 acceptance mapping: AC-01 (ingest -> detail envelope),
  AC-08 read side (2/3 -> IN_PROGRESS, 3/3 -> COMPLETE, duplicate ->
  INTEGRITY_ERROR), AC-09 (default signed cursor, TTL/tamper/rotation and
  concurrent `receivedAt.asc`), AC-11 (401/403/200 below the rate limit, plus
  explicit 429 precedence), AC-12 revised (ingest and query a simulated
  LOGIN/LOGOUT fixture, assert no unresolved plaintext is stored or returned,
  assert `actorIdentifier` is rejected/absent and identifier search is not
  claimed), AC-13 (readiness unchanged), AC-14 (query metrics). Verify
  production startup refuses any M3 scope while O1 is open, development
  Keycloak settings/defaults/placeholders, missing synthetic attestation or
  non-loopback hosts under global development access, and missing explicit
  security numeric settings. Exercise the M3 guards in isolation (pure guards
  or injected no-op T1 guard) and assert the exact M3 refusal, not merely any
  production failure. Confirm local synthetic evidence (local Compose DB/
  Keycloak plus synthetic fixtures) and no production authorization guarantee.
  Record that M3 is not production-ready.
- [x] 8.4 Perform the mutation review for critical predicates (role check,
  `AUDIT_READ_SCOPE` production refusal, synthetic/loopback guard,
  filter fingerprint/order binding, visibility boundary, lag/timeout strict
  greater-than including equality, HMAC cursor signature/key id/TTL/rotation,
  batch status/integrity/count rules) and record that a test fails for each
  deliberate mutation; do not merge a mutation into the implementation.
- [x] 8.5 Run `DO_NOT_TRACK=1 pnpm exec openspec validate --all --strict`,
  confirm the six M2 main specs remain valid, all 12 ADRs remain Proposed, the
  event schema is unchanged, and the only canonical OpenAPI change is the
  `actorIdentifier` removal (C-14).
- [x] 8.6 Request independent read-only reviews from `qa-reviewer` and
  `security-reviewer` with the exact model and loaded skill IDs; resolve or
  explicitly document every finding. Do not claim milestone acceptance before
  both reviews and owner/ChatGPT approval.
- [x] 8.7 Check tasks as they are completed during implementation; before final
  owner acceptance/archival, every checkbox and the evidence record are
  complete. Do not stage, commit, push or change branches without explicit
  owner approval, and do not implement during the specification phase.
