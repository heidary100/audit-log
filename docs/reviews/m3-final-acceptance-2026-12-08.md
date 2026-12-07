# M3 Final Acceptance Record (2026-12-08)

- **Change:** `implement-audit-query-api-and-keycloak` (M3)
- **Branch:** `master`
- **Specification baseline:** `738b95794005bd96dbcbfddf5113bd3b85811ca4`
  (`docs(AUDIT-REF): specify query API and Keycloak integration`)
- **Status:** **Accepted by the repository owner and ChatGPT on 2026-12-08 for
  the approved development/synthetic-data scope only.** All 50 implementation
  tasks are complete and the change is archived. This record is **not** a
  production-readiness statement; the production blockers and open decisions in
  §7 remain open.
- **Commit:** the dedicated local commit is
  `feat(AUDIT-REF): implement audit query API and Keycloak integration`
  (hash recorded in the final milestone report). No push was performed.

## 1. Owner acceptance

The repository owner and ChatGPT formally accepted M3 after:

- the approved specification in
  `openspec/changes/archive/2026-12-08-implement-audit-query-api-and-keycloak/`;
- all 50 implementation tasks checked with recorded evidence;
- independent QA and security reviews returning **READY FOR M3 ACCEPTANCE**;
- the final regression, coverage, contract, lint, build and OpenSpec gates
  passing; and
- the security and scope checks in §6 passing.

Acceptance covers only the M3 development/synthetic-data deliverables described
in §2. It does not approve any ADR, production authorization model, production
Keycloak configuration, HMAC identifier storage, producer fault isolation or a
post-commit durability guarantee.

## 2. Implementation scope

- `GET /v1/events` and `GET /v1/events/{eventId}`:
  - strict query parser with AND-combined filters;
  - `occurredAt.desc` and `receivedAt.asc` orderings with deterministic
    tie-breakers;
  - HMAC-SHA256 signed, filter-bound keyset cursors with active/previous key
    rotation, TTL and a 512-character maximum;
  - database `now()` visibility horizon and exact microsecond boundaries;
  - typed parameterized SQL only (`Prisma.sql` + `$queryRaw`), with no
    `$queryRawUnsafe` in first-party source;
  - stored-event envelope with redaction metadata and no internal row ID.
- `GET /v1/producers/{producerId}/batches/{batchId}`:
  - request-time derivation from stored items and attributed rejections;
  - producer-scoped identity, declared-total consistency, six integrity codes,
    fixed issue order, and `COMPLETE` / `IN_PROGRESS` / `INCOMPLETE` /
    `INTEGRITY_ERROR` rules;
  - counts, timestamps and outcomes derived without a stored summary.
- Keycloak OpenID Connect authentication:
  - issuer, audience, signature, asymmetric algorithm, `typ`, `sub` and required
    `exp` validation;
  - JWKS discovery/refresh, key rotation, timeout, redirect refusal, HTTPS
    enforcement outside development/test and fail-closed 503 on outage;
  - bearer and `audit.read` role guards, throttle-before-auth ordering,
    `WWW-Authenticate` on 401 and no existence leakage on 403.
- HTTP and operations:
  - RFC 9457 problem details, `/v1` catch-all with authentication before 405,
    bounded query metrics/logging, fixed-window throttling and no token/event/
    cursor/HMAC secret logging;
  - `Cache-Control: no-store`, nosniff, no-referrer, `/v1`-scoped ETag
    suppression and `ENABLE_HSTS`-gated HSTS only for direct TLS.
- Persistence and configuration:
  - additive `(batchId, occurredAt DESC, id DESC)` index and batch-field
    completeness constraint;
  - live `transaction_timeout` verification on both the API and ingestion
    consumer pools;
  - explicit `NODE_ENV`, canonical cursor-key validation, development-only
    `audit-dev` Keycloak realm and production fail-closed guards while O1 is
    open.
- Contracts, documentation and evidence:
  - canonical OpenAPI/event schemas unchanged since the approved specification
    commit;
  - no `actorIdentifier` query parameter;
  - `packages/contracts` response-schema and cross-contract tests;
  - M3 evidence, mutation review and operations documentation.

## 3. Independent reviews

### QA

- **Model:** `opencode-go/deepseek-v4.1-flash`
- **Skills reported:** `spec-workflow`, `audit-service-backend`, `openspec`
- **Initial verdict:** CHANGES REQUIRED for three Medium findings (database
  unavailability returned 500 instead of 503, missing consumer-side
  `transaction_timeout` proof, incomplete AC-12 LOGIN/LOGOUT evidence) and
  several Low findings.
- **Final re-review verdict:** **READY FOR M3 ACCEPTANCE** after the fixes.
- **Evidence limitation:** QA shell access was largely permission-denied; it
  statically inspected the code, tests and configuration, and the orchestrator
  reproduced the dynamic gates. No unverified reviewer claim is recorded here.

### Security

- **Model:** `opencode-go/deepseek-v4.1-flash`
- **Skills reported:** `audit-service-backend`, `openspec`; `spec-workflow`
  permission load was denied and the file was read directly.
- **Initial verdict:** CHANGES REQUIRED for the consumer timeout verification
  and the missing task 5.5 no-ack/redelivery proof, plus Low findings.
- **Final re-review verdict:** **READY FOR M3 ACCEPTANCE** after the fixes.
- **Evidence limitation:** security shell access was permission-denied; it
  performed a static inspection and relied on the orchestrator's reproduced
  evidence. It did not approve production readiness.

Both reviewers confirmed the development/synthetic security posture only. All
findings were resolved or explicitly documented in the archived evidence.

## 4. Closed review findings

- Database dependency failures on event list/detail and batch now return a
  sanitized RFC 9457 503; unexpected errors remain 500.
- The ingestion consumer verifies the live `SHOW transaction_timeout` on its own
  pool before starting, and startup failures close the pool.
- A real-DB consumer test proves the `transaction_timeout` termination is
  SQLSTATE `25P04`, the consumer does not ack, requeues with `requeue=true`,
  commits no event/rejection row, and the message remains available.
- AC-12 is proven through the real broker/consumer for a schema-valid failed
  LOGIN with an `UNRESOLVED` identifier and a LOGOUT; the identifier is removed
  from storage and from the real `/v1/events/{eventId}` reader-token response.
- `exp` is a required JWT claim; a validly signed token without it returns 401.
- The batch-field migration enforces complete, non-negative, in-range sequence
  and total values when `batchId` is present; the defensive derivation fallback
  is a schema-valid `INTEGRITY_ERROR`.
- R-01 rejection masking recursively covers arrays and nested actor objects
  while preserving established `USER`/`SERVICE` identifiers.
- 401/403/429/503 guard rejections increment bounded query request metrics.
- Migration safety scans every migration, cursor issuance enforces the
  512-character limit, and exact staleness/horizon boundaries are tested.
- Keycloak tests skip only when the container is unreachable; reachable
  token-issuance failures fail the test.
- ETag suppression is scoped to `/v1`; health/metrics behavior is unchanged.
- Task 7.1 and R-09 documentation wording was aligned with the verified
  evidence.

## 5. Verification evidence

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Pass |
| `pnpm typecheck` (workspace) | Pass |
| `pnpm test` (workspace) | API 1227 passed / 76 integration suites skipped; contracts 31; console 33 |
| `pnpm -C apps/api typecheck` / `build` | Pass |
| `pnpm -C apps/api test:coverage` | **100% statements 2273/2273, branches 1409/1409, functions 474/474, lines 2220/2220**; 88 files fully covered; no ignores/exclusions/threshold changes |
| `pnpm -C apps/api test:integration` | **77/77 tests, 17 files, 0 skipped** |
| `pnpm contract` | 31/31 tests; Redocly valid (warnings only) |
| `pnpm lint` | Pass |
| `pnpm -C apps/api build` | Pass |
| Console build | Pass |
| `DO_NOT_TRACK=1 pnpm exec openspec validate --all --strict` | **9/9 specs** after sync/archive |
| `pnpm -C apps/api db:status` | 3 migrations, up to date |
| `docker compose -f infra/docker-compose.yml config --quiet` | Pass |
| `git diff 738b957 -- docs/schemas/openapi.v1.yaml docs/schemas/event.v1.schema.json` | Empty |
| `git diff --check` | Pass |

Live evidence retained from the M3 implementation:

- real Keycloak `audit-dev` realm: event and batch 401 without token, 403
  without role, 200 with `audit.read`; no resource leakage;
- real PostgreSQL visibility/concurrency test and `transaction_timeout`
  termination;
- `EXPLAIN` confirmation of the additive batch index;
- no `actorIdentifier` query, no HMAC identifier storage, no plaintext
  unresolved identifier in accepted events, and no raw event payloads in logs.

The 76 skipped workspace tests are the integration suites skipped by design;
the dedicated integration run had zero skips.

## 6. Security and scope checks

- Production configuration still fails closed while O1 is open; development
  values, the `audit-dev` realm and placeholder OIDC values are refused in
  production.
- No `actorIdentifier` query filter exists; the event-schema field remains
  non-searchable.
- `AUDIT_CURSOR_HMAC_KEY` is supplied locally and is absent/empty in the
  committed examples; no cursor secret is committed.
- Tokens, claims, event payloads, cursor values and HMAC material are not
  logged.
- M3 makes no production-readiness, exactly-once, producer-fault-isolation or
  post-commit durability claim.
- No M4 console functionality was started; the stale console
  `actorIdentifier` parameter remains the recorded M4 follow-up (task 7.5).

## 7. Remaining production blockers and open decisions

- **O1** production read scoping and authorization model.
- **O2** read-audit events for query access.
- **O7** production Keycloak realm/client/roles/claim placement.
- **T1** production producer identity mechanism.
- **T5** identifier HMAC storage/search (not implemented; no sign-off).
- **T9** production numeric values for cursor TTL, throttle, lag, staleness and
  related settings.
- **R-09** final owner/operations configuration name and value for
  `transaction_timeout`; M3 proposes `INGEST_TRANSACTION_TIMEOUT_MS = 25000 ms`
  as a development default and verifies the live value.
- Shared `audit_app` INSERT/SELECT role; no SELECT-only reader split.
- No token revocation/introspection, distributed rate limiting, trusted-proxy
  support or production secret-manager design.
- HSTS must be owned by a TLS-terminating proxy unless the API is directly
  TLS-terminated; `X-Forwarded-Proto` is not trusted.
- No archived search and no HMAC/identifier search.
- `OBSERVED_EXCEEDS_DECLARED` remains defensive-only because existing database
  constraints make it unreachable through live ingestion.
- `apps/api/scripts` is excluded from coverage under the owner-approved C-07
  boundary; the consumer startup path is covered by integration/static
  evidence.
- All 12 ADRs remain **Proposed**. M3 acceptance does not approve any ADR.

## 8. OpenSpec archival and repository state

- Archived change:
  `openspec/changes/archive/2026-12-08-implement-audit-query-api-and-keycloak/`.
- Main specs synchronized:
  `openspec/specs/audit-api-authentication/spec.md`,
  `openspec/specs/audit-batch-result/spec.md`,
  `openspec/specs/audit-event-query/spec.md`.
- Preserved: specification commit `738b957...` and the archived M2 change
  `openspec/changes/archive/2026-12-07-implement-audit-event-ingestion/`.
- No active OpenSpec changes remain; all nine specs pass strict validation.
- Before close-out, the working tree was on `master`
  at `738b957...`, with 49 modified and 93 untracked M3 files, nothing staged
  and no push performed. The close-out adds the archived change, the three main
  specs and this acceptance record; the dedicated local commit follows and
  remains unpushed.

## 9. Acceptance conclusion

M3 is accepted for its approved development/synthetic-data scope and is ready
for the dedicated local implementation commit. It is **not** production-ready
and must not be represented as such. M4 must not start until the owner and
ChatGPT review the M3 commit.
