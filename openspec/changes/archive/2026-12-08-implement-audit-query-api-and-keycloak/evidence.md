# M3 Implementation Evidence (development/synthetic scope)

> **Status:** acceptance evidence for the archived M3 change. M3 was accepted by
> the repository owner and ChatGPT on 2026-12-08 for the approved
> development/synthetic-data scope. It is **not production-ready**. Decisions
> O1/O2/O7, T1/T5/T9 and R-09 remain open. Independent QA and security reviews
> are complete (tasks 8.6/8.7); the dedicated local commit remains unpushed.

## Scope implemented

- `GET /v1/events`, `GET /v1/events/{eventId}` — strict parser, HMAC-SHA256
  cursor, typed parameterized SQL, visibility horizon.
- `GET /v1/producers/{producerId}/batches/{batchId}` — request-time derivation
  from stored items + attributed rejections, no stored summary.
- Query and batch SQL use Prisma tagged `Prisma.sql` + `$queryRaw`; no
  `$queryRawUnsafe` remains in `apps/api/src`.
- Keycloak OIDC discovery/JWKS verification, 401/403/role guards, RFC 9457
  errors, `/v1` catch-all with 401-before-405, response headers, bounded query
  metrics/logging, configured fixed-window throttling.
- Development-only Keycloak realm/client/synthetic users; production M3 guards
  fail closed while O1 is open.

## Commands and results (2026-12-08)

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | PASS |
| `pnpm typecheck` (workspace) | PASS |
| `pnpm -C apps/api typecheck` | PASS |
| `pnpm -C apps/api build` | PASS |
| `pnpm test` (workspace) | PASS: API 1227 passed / 76 skipped; contracts 31; console 33 |
| `pnpm -C apps/api test:coverage` | PASS: **statements 100% (2273/2273), branches 100% (1409/1409), functions 100% (474/474), lines 100% (2220/2220)**; 88 files fully covered, no ignores/exclusions/threshold changes |
| `pnpm -C apps/api test:integration` | PASS: **77 tests, 17 files, 0 skipped** |
| `pnpm contract` | PASS: Redocly bundle/lint valid; 3 contract files, 31 tests (warnings only) |
| `pnpm lint` | PASS |
| `DO_NOT_TRACK=1 pnpm exec openspec validate --all --strict` | PASS: 7/7 |
| `docker compose -f infra/docker-compose.yml config --quiet` | PASS |
| `git diff 738b957 -- docs/schemas/openapi.v1.yaml docs/schemas/event.v1.schema.json` | empty: canonical schemas unchanged since the approved specification commit |
| `git diff --check` | PASS |

### Live development smoke (task 8.1)

- Compose: `audit-postgres`, `audit-rabbitmq`, `audit-keycloak` healthy.
- `pnpm -C apps/api db:bootstrap` / `db:migrate` / `db:status` applied; `audit_app`
  `transaction_timeout = 25s`.
- `pnpm -C apps/api broker:bootstrap` completed (accounts/topology verified).
- API started with the documented environment: `/health/live` 200,
  `/health/ready` 200, `/v1/events` no token 401, reader token events 200,
  reader token batch 200.
- Ingestion consumer started with raised rejection budget and exposed its
  metrics endpoint; no message was dropped during the smoke.

### Post-review QA/security fix slice (2026-12-08)

- Query list/detail/batch map known pg/Prisma connection, privilege, storage and
  `25P04` failures to sanitized RFC 9457 `503`; unexpected errors remain 500.
  Unit and HTTP tests cover all three endpoints.
- `scripts/consumer.ts` verifies the live `SHOW transaction_timeout` on its own
  pool (lag > maximum, non-zero, <= maximum) before start. A real consumer-pool
  integration test verifies the inherited `25s` value. A real DB plus adapter
  spy test proves an ingestion transaction exceeding `transaction_timeout` is
  not acked, is requeued, and leaves no partial row.
- AC-12 revised is proven through the real broker/consumer: a schema-valid
  failed LOGIN with an UNRESOLVED identifier is stored without the identifier
  (with `/actor/identifier` recorded) and a LOGOUT is queryable. The failed
  LOGIN is also asserted through the real `/v1/events/{eventId}` reader-token
  HTTP path; the real broker/storage assertion remains authoritative.
- `jose.jwtVerify` now requires `exp`; a validly signed token without `exp`
  returns 401.
- Additive migration `20261208010000_add_batch_null_check` enforces complete,
  non-negative, in-range batch fields when `batchId` is present; the pure
  defensive no-declared-total case is now `INTEGRITY_ERROR`.
- R-01 masking recursively walks objects and arrays and masks every nested
  `actor.identifier` for UNRESOLVED/indeterminate actors.
- 401/403/429 guard rejections also increment the bounded
  `audit_query_requests_total` series.
- Migration safety scans every `prisma/migrations/**/*.sql`; cursor issuance
  enforces the 512-character limit; exact horizon/staleness boundaries are
  integration tested; Keycloak tests skip only when the container is absent.
- HSTS remains `ENABLE_HSTS` + direct `request.secure`; ETag suppression is now
  scoped to the `/v1` response instead of disabling Express ETag app-wide.
- Task 7.1 wording now matches the actual assertions: the contract tests prove
  `actorIdentifier` absence and the exact remaining parameter set/references;
  they do not mechanically prove the pre-M3 C-14 diff. The manual
  `git diff 738b957 -- docs/schemas/...` is empty and recorded above.

### Keycloak / AC-11

Real development realm `audit-dev` (Keycloak 26.4.7, exact image digest):
token payload observed `typ=Bearer`, `iss=http://127.0.0.1:8180/realms/audit-dev`,
`aud=audit-service`, role `audit.read` in `realm_access.roles`.

Real-controller integration (`keycloak-events.integration.spec.ts`):

- event + batch, no token → 401 (`WWW-Authenticate: Bearer`)
- event + batch, valid no-role token → 403, no resource/existence leakage
- event list/detail + batch, reader token → 200
- `actorIdentifier` → 400; unknown event → 404

Task 3.8 is checked only because both real event and real batch controllers
now satisfy the 401/403/200 wording. No stub handler supplies acceptance
evidence.

### Query/cursor evidence

- Cursor round-trip, both orderings, active/previous-key rotation, tamper,
  unknown key, unsupported version, malformed payloads, TTL boundary,
  filter/order binding, no internal row id and ≤512 characters are unit and
  property tested.
- Filter fingerprint is keyed HMAC-SHA256 with distinct signing/filter domains.
- Real `receivedAt.asc` concurrent-transaction test: a held transaction commits
  inside the 25 s timeout; the first poll returns no rows, and after the 30 s
  horizon the event is returned exactly once. A transaction held past a session
  `transaction_timeout` is terminated and cannot commit.

### EXPLAIN / index evidence

`EXPLAIN (ANALYZE, BUFFERS)` for `batchId` without `producerId` initially used
the partial `(producerId, batchId, batchSequence)` index plus a sort. The
additive index migration
`20261207193000_add_batch_query_index` was applied and the plan now uses
`Index Scan using "audit_events_batchId_occurredAt_id_idx"` with no sort.
No other index was added. Other filters on the small local table use sequential
scans (expected at that size).

### Mutation review (task 8.4)

Each deliberate mutation was applied, the targeted test was run, the test
failed as intended, and the mutation was reverted:

| Critical predicate | Result |
|---|---|
| role guard requires `AUDIT_READ_SCOPE=global` | test failed as intended |
| production guard unconditional O1 refusal | test failed as intended |
| loopback policy check | test failed as intended |
| filter fingerprint binds ordering | test failed as intended |
| lag strictly greater than transaction timeout | test failed as intended |
| cursor expiry boundary | test failed as intended |
| batch COMPLETE only when observed equals declared | test failed as intended |
| inconsistent declared totals predicate | test failed as intended |

No mutation remains in the implementation.

## Independent re-review outcomes (2026-12-08)

- **QA re-review:** READY FOR M3 ACCEPTANCE — `opencode-go/deepseek-v4.1-flash`.
- **Security re-review:** READY FOR M3 ACCEPTANCE — `opencode-go/deepseek-v4.1-flash`.
- Tasks 8.6 (independent reviews) and 8.7 (final closure) are complete.

Remaining Low observations from the reviewed slice were resolved or explicitly
documented in this evidence record: transient SQLSTATE test synchronization,
consumer startup pool cleanup, JWKS 503 metrics, real `25P04` assertion and
rejection-row absence, non-vacuous ETag comparison, AC-12 HTTP assertion in the
real Keycloak detail path, task 7.1/evidence wording, R-09 documentation
consistency, and migration/state verification. The orchestrator independently
re-ran workspace `pnpm typecheck`/`pnpm test` (API 1227 passed / 76 skipped;
contracts 31; console 33), API typecheck/build/coverage/integration, `pnpm
contract`, `pnpm lint`, OpenSpec strict validation, `db:status`, Compose config
and `git diff --check` on the final tree; all passed with the counts above. A
live PostgreSQL probe confirmed the `transaction_timeout` termination SQLSTATE
is `25P04`. M3 was accepted for its approved development/synthetic-data scope
on 2026-12-08 and this change is archived; it remains **not production-ready**
and its dedicated commit is not pushed.

## Known limitations / residuals

- M3 is development/synthetic only. Production remains blocked by O1/O2/O7,
  T1/T5/T9 and R-09.
- `OBSERVED_EXCEEDS_DECLARED` is unit/property tested but not producible through
  live ingestion because the database check constraint and unique batch-position
  index make it defensive-only.
- No trusted-proxy setting exists; HSTS is emitted only for direct TLS
  (`request.secure`). A TLS-terminating proxy must own HSTS upstream; client
  `X-Forwarded-Proto` headers are not trusted.
- No token revocation/introspection, no distributed rate limiting, no archived
  search, no HMAC identifier storage, no `actorIdentifier` query.
- Task 7.5 (console `actorIdentifier` cleanup) is recorded as M4 work; no
  console source was modified in M3.
- Tasks 8.6 (independent QA/security review) and 8.7 (final closure) are
  complete. M3 acceptance is recorded in
  `docs/reviews/m3-final-acceptance-2026-12-08.md`; the dedicated Jira-linked
  commit remains local and unpushed.
- Working tree remains uncommitted/unstaged; no commit/push/branch change was
  performed.
