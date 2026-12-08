# M4 Console Acceptance Evidence (2026-12-08)

Status: **accepted by the owner and ChatGPT for development/synthetic-data
scope on 2026-12-08; D-M4-01 restored and satisfied; real Keycloak expiry
evidence added; fresh QA/security reviews complete.** The change is archived at
`openspec/changes/archive/2026-12-08-implement-admin-audit-console/` and its
five capabilities are synced. This record makes no production-readiness claim. Nothing was staged, committed or pushed for
this evidence run; the working tree remains on
`master` at `656f2d9` with changes unstaged.

## 1. Scope and coverage-policy decision

M4 implements the approved read-only console against the unchanged M3 API:
explorer, event detail, derived batch result, Keycloak OIDC integration,
responsive/accessible shell, headers/privacy controls, and real-stack E2E
evidence. The canonical contracts (`docs/schemas/event.v1.schema.json`,
`docs/schemas/openapi.v1.yaml`) and all backend source are unchanged.

D-M4-01 remains authoritative: **100% statements, branches, functions and
lines globally and per first-party production source file**, with full-source
inclusion. The unauthorized D-M4-22 revision was withdrawn during acceptance
remediation. The **backend 100% gate is unchanged**. No coverage-ignore
directives or arbitrary exclusions were added.

## 2. Verification commands and results

| Command | Result |
|---|---|
| `pnpm -C apps/console test` | **47 files, 494 tests passed** |
| `pnpm -C apps/console test:coverage` | **100% statements (1745/1745), branches (1331/1331), functions (400/400), lines (1601/1601)**; 57 files fully covered; global and per-file gate passed |
| `pnpm -C apps/console exec tsc --noEmit -p tsconfig.json` and `-p tsconfig.e2e.json` | passed |
| `pnpm -C apps/console lint` | passed (ESLint + console guard script) |
| `pnpm -C apps/console build` | production-target build passed |
| `pnpm -C apps/console test:e2e` | **66 passed, 0 skipped** against the real isolated stack, including real Keycloak session revocation |
| `pnpm -C apps/console test:e2e:prerequisites` | **7 passed** (API liveness/readiness, Keycloak issuer/redirect/logout, consumer metrics, console root, realm client) |
| `pnpm -C apps/console test:e2e:throttle` | **verified**: statuses `[401, 401, 429]`, `Retry-After: 60`, problem status `429`, health remains `200` |
| `pnpm contract` | **3 files, 31 tests passed** |
| `pnpm typecheck` | backend, console and contracts passed |
| `pnpm lint` | backend, console and contracts passed |
| `pnpm -C apps/api build` | passed |
| `pnpm -C apps/api test:coverage` | **1227 passed, 76 skipped** (unit configuration); **100%** statements (2273/2273), branches (1409/1409), functions (474/474), lines (2220/2220); 88 files fully covered |
| `pnpm -C apps/api test:integration` | **17 files, 77 tests passed, 0 skipped** |
| `DO_NOT_TRACK=1 pnpm exec openspec validate --all --strict` | valid (14 specs) |
| `pnpm -C apps/console exec vitest run src/api/contract.test.ts` | **8 tests passed** (console/OpenAPI parity) |
| `git status --short docs/schemas apps/api/src packages/contracts` | empty (no backend/contract diff) |
| `pnpm -C apps/console build` then `grep -RInaE "amqplib\|amqp://\|postgresql://\|audit_dev_password\|audit_producer_dev_password\|audit-reader-dev-password\|pg\.Pool" apps/console/dist` | no matches; source import scan also finds no harness/backend modules |

### Console coverage detail

Full-source inclusion is `src/**/*.{ts,tsx}` minus tests, setup and `*.d.ts`.
Every first-party file is at **100%** for statements, branches, functions and
lines; 57 files are fully covered. The only exclusions are the approved
test/setup/type-declaration patterns. Per-file results are recorded in
`docs/reviews/m4-console-coverage-2026-12-08.md`; all 57 files are at 100%.

## 3. Browser E2E evidence (66 tests)

- **Authentication (18 tests):** real Keycloak login, refresh, logout
  (form POST), 403, silent SSO, cross-tab, reused/tampered state, callback
  hardening, loopback aliases, storage/suppression behavior.
- **Fixture repeatability:** every spec now uses `createFixtureRun()` with no
  hard-coded seed, so each run gets unique event/batch/trace IDs; the
  `batch-partial` fixture is freshly created and observed inside its
  `IN_PROGRESS` window. The harness still accepts `E2E_RUN_ID` for deliberate
  reproducibility.
- **Explorer (5):** combined filters/chips/order note, default ordering,
  `receivedAt.asc`, cursor Next/Back/Forward, reload restoration, new-tab
  first page, empty, 5xx/network, invalid cursor, bounded 429 with/without
  `Retry-After`.
- **Detail (7):** redacted event, authentication event, malformed ID without
  a request, 404, deep link, 5xx/network recovery, bounded 429, axe, keyboard
  activation, and no payload secrets in DOM/console logs.
- **Batch (9):** event→batch link, manual/keyboard lookup, COMPLETE/PARTIAL,
  IN_PROGRESS, INTEGRITY_ERROR, not found, 5xx/network, bounded 429, axe.
- **Privacy (4):** path-only login return; no tokens in storage or URLs;
  filters/order/limit are intentionally shareable in the document URL but
  never in application storage, cookies or logs; cursor only in the history
  entry's `history.state` and the `/v1/events` API query; no
  cursor/filter/payload values in logs or third-party telemetry; bare
  post-logout return.
- **Accessibility (5):** axe matrix (explorer, filter panel, detail, batch,
  sign-in, bypass shell; light/dark; desktop/narrow) with **zero
  serious/critical violations**; manual checklist in
  `docs/reviews/m4-accessibility-checklist-2026-12-08.md`.
- **API integration (6) and headers (2):** document/silent-check header scoping and no-store;
  non-document assets untouched.
- **Prerequisites/throttle/rate-limit fixtures (7+2):** real health, realm and
  throttle evidence plus deterministic UI 429 fixtures.

## 3.1 Real Keycloak expired-session evidence (2026-12-08 remediation)

`apps/console/e2e/expiry.spec.ts` passed against the isolated development
stack:

1. Real Keycloak login as the synthetic `audit-reader`; the explorer table and
   an active authenticated API request are confirmed.
2. Real Admin API check: the user has active sessions (`> 0`), then
   `POST /admin/realms/audit-dev/users/{id}/logout` revokes them; the
   post-revocation session count is `0`.
3. Page clock advances 310 s so the real proactive refresh fires; the real
   Keycloak token endpoint rejects the revoked refresh token with HTTP >= 400.
4. The console clears protected data and local tokens, shows the
   signed-out/sign-in recovery state, and no JWT-looking material remains in
   storage or JS-readable cookies.
5. A direct unauthenticated `/v1/events` request returns **401**.
6. Late `popstate` and `pageshow(persisted)` events do not restore audit data
   or an authenticated session.

The E2E sets the app-owned silent-SSO suppression flag after login so the
recovery UI remains observable instead of following the automatic Keycloak
redirect. The unsuppressed `beginLogin` branch is covered by the fake-Keycloak
unit tests. The revoking admin helper loads `.env.operator`/`.env` so an
operator's Compose bootstrap credentials are used, and it never logs tokens.

The helper is test-runner-only, touches only the synthetic development user,
and never logs admin/access/refresh tokens. No realm, volume or unrelated
service was modified. This replaces the previous "controlled 401 only"
residual.

## 4. Backend regression evidence

M2/M3 acceptance records remain authoritative:
`docs/reviews/m2-final-acceptance-review-2026-12-07.md`,
`docs/reviews/m3-final-acceptance-2026-12-08.md`. This M4 run re-executed the
backend unit coverage and integration suites without source changes. The
relevant regression suites include:

- at-least-once delivery and `eventId`-at-most-once storage
  (`persistence/event-repository.spec.ts`, integration vertical slice);
- ack-after-commit and pause-with-requeue
  (`ingestion/consumer.spec.ts`, `test/integration/broker.integration.spec.ts`,
  `consumer-timeout.integration.spec.ts`);
- rejection-store exhaustion/backpressure and bounded storage
  (`persistence/rejection-repository.spec.ts`,
  `test/integration/rejection.integration.spec.ts`);
- forged `user_id` refusal and producer authentication
  (`ingestion/message-processor.spec.ts`, `producer-registry.spec.ts`);
- dependency outages never dead-lettering the backlog (consumer/broker
  integration suites);
- R-01 authentication masking and redaction
  (`redaction/redact.spec.ts`, `redaction.property.spec.ts`,
  `test/integration/keycloak-events.integration.spec.ts`);
- visibility horizon (`test/integration/visibility.integration.spec.ts`,
  `query.integration.spec.ts`, including exact-horizon and in-flight rows).

No claim of producer-level fault isolation (R-02), post-commit durability
(R-03) or exactly-once delivery is made. HMAC identifier storage (T5) remains
unimplemented.

## 5. M4 acceptance traceability (read-side only)

| Criterion | M4 read-side demonstration | Status |
|---|---|---|
| AC-01 | A published fixture appears at `GET /v1/events/{eventId}`; the console detail view renders its envelope without an internal row ID | Demonstrated |
| AC-06 | The redacted entity fixture shows `redactionApplied`, all `redactedPaths` and `[REDACTED]` values; originals never appear in DOM/logs | Demonstrated |
| AC-08 | Derived batch fixtures show `IN_PROGRESS`, `COMPLETE` (SUCCESS/PARTIAL/FAILURE) and `INTEGRITY_ERROR` with the expected counts/issues | Demonstrated (read side) |
| AC-09 | Explorer defaults to `occurredAt.desc`, traverses signed cursors in `history.state`, supports `receivedAt.asc`, and recovers from invalid cursors; concurrent-ingestion gap evidence remains the M2/M3 integration suite | Demonstrated (UI/API read side) |
| AC-11 | Real Keycloak login, 401, 403 and authorized 200 flows are exercised; unauthorized requests never render as event data | Demonstrated |
| AC-12 | A simulated failed `LOGIN` is queryable/detail-rendered as an authentication event; the accepted `UNRESOLVED` identifier is removed (`Not recorded`) and `/actor/identifier` is listed as a redacted path; identifier search is absent | Demonstrated |

This table does **not** claim AC-01–AC-16 completion, production readiness,
or M5 acceptance. Criteria requiring production/operations evidence remain
outside M4.

## 6. Known defects, residuals and limitations

- **Adapter transaction storage (D-M4-16 Option A):** same-origin/cross-tab,
  not tab-isolated; localStorage/cookie fallback residual; storage-full and
  shared-storage behavior cannot be safely forced in the shared dev realm.
- **Stateless access-token window:** the API verifies signed JWTs without
  introspection, so a Keycloak session revocation is enforced at the console's
  next refresh; an already-issued access token remains cryptographically valid
  server-side until its short expiry. The console clears it and stops sending
  it, but immediate server-side revocation is not claimed.
- **Logout edge:** if `sessionStorage` is unavailable or the ID token is
  missing, local tokens are cleared and a notice is shown, but the Keycloak
  end-session request is not submitted; the SSO session may remain. On a shared
  browser the user must sign out at the identity provider.
- **Silent-check asset coverage:** the shipped `public/silent-check-sso.js`
  is outside the `src`-scoped TypeScript coverage gate; it is verified by
  unit substring assertions plus the real silent-SSO browser E2E.
- **Chromium provenance:** the browser binary was installed from the
  npmmirror mirror because the official Playwright CDN returned HTTP 403; no
  independent binary hash is recorded. E2E-only; never shipped.
- **Legacy development rows:** 1,205 observed old ad-hoc load-test rows lack
  `source` in the stored JSON. The explorer/detail render explicit fallbacks
  rather than crashing; no data or volume was deleted, and ingestion still
  validates canonical fixtures.
- **Development bypass instance:** the second Vite server on port 5175 exists
  only in the Playwright configuration for the bypass-labelled axe scan; the
  production runtime configuration rejects the flag (the build guard only
  enforces the production build target).
- **Production gateway:** CSP/HSTS/no-store/access-log policy is unit-tested
  and documented; deployment and target-environment verification are
  operations-owned (O7).
- **Open organizational decisions:** O1, O2, O7, T1, T5, T9, R-09 remain
  open; R-02/R-03 unresolved; all 12 ADRs remain Proposed.

## 7. Git state

- Branch: `master`
- HEAD: `656f2d9` (M4 specification baseline)
- Working tree: dirty with M4 implementation, tests, E2E and documentation
- Staged: nothing
- Committed/pushed: nothing
- No branch/worktree/tag/stash/reset/rebase operations were performed
- No volume or database was deleted; the `other-*` containers were not touched

## 8. Close-out status

1. Fresh independent read-only QA and security reviews against the remediated
   implementation: **complete**. QA verdict READY; security verdict READY with
   all F1-F6 conditions closed. Both reviewers had shell execution denied; the
   orchestrator re-ran the executable gates. Findings and dispositions are in
   `docs/reviews/m4-review-findings-2026-12-08.md`.
2. Owner/ChatGPT acceptance: **complete** for development/synthetic-data scope
   on 2026-12-08; see
   `docs/reviews/m4-final-acceptance-2026-12-08.md`.
3. OpenSpec archive and capability sync: **complete** at
   `openspec/changes/archive/2026-12-08-implement-admin-audit-console/` with
   five synchronized main specs.
4. Staging, commit and push remain **not authorized**; no Git history
   operation occurred.
