# M4 Final Acceptance Record (2026-12-08)

- **Issue:** AUDIT-REF
- **Change:** `implement-admin-audit-console` (M4)
- **Branch:** `master`
- **Baseline HEAD:** `656f2d9ba983354e9cc9984f079c6f81db191c35`
- **Status:** **Accepted by the repository owner and ChatGPT for the M4
  development/synthetic-data scope on 2026-12-08.** This is not a production
  readiness approval and approves no ADR.
- **Archived change:**
  `openspec/changes/archive/2026-12-08-implement-admin-audit-console/`
- **Synchronized capabilities:** `openspec/specs/audit-console-authentication/`,
  `audit-console-event-explorer/`, `audit-console-event-detail/`,
  `audit-console-batch-result/`, `audit-console-experience/`

## 1. Acceptance and scope

The owner and ChatGPT formally accepted M4 for the isolated
development/synthetic-data scope after the acceptance remediation:

- All **82/82** approved M4 tasks are complete and retained in the archived
  `tasks.md`.
- The accepted change, including `proposal.md`, `design.md`, `tasks.md`,
  `.openspec.yaml` and all five capability delta specs, is archived unchanged
  in content.
- The five approved capabilities were synchronized into the main
  `openspec/specs/` tree using the OpenSpec sync workflow. M1–M3 capabilities
  were preserved.
- No implementation behavior, canonical contract, ADR status or approved
  D-M4-01–21 decision was changed by archiving or syncing.

Implementation scope delivered:

- read-only event explorer with contract-derived filters, URL state,
  history-state cursor pagination, Back/Forward/reload behavior and complete
  list states;
- event detail with envelope/classification separation, safe inert JSON,
  redaction presentation, actor/entity/error/change/context/metadata/batch
  sections, and invalid/404/401/403/429/5xx states;
- derived batch result with shareable `/batches/:producerId/:batchId` route,
  lookup form, all four statuses, counts/invariants, integrity issues,
  timestamps and event→batch linking;
- real Keycloak OIDC login/logout, exact redirects, silent check, session
  recovery, and the development-only bypass boundary;
- responsive accessible shell, light/dark themes, semantic tables/forms,
  headers/privacy controls, and the production-gateway policy reference.

## 2. Coverage — D-M4-01

The owner rejected the earlier unauthorized D-M4-22 revision. **D-M4-01 is
restored and satisfied:** 100% statements, branches, functions and lines
globally and per first-party production source file under `src`.

| Metric | Result |
|---|---:|
| Statements | **100% (1745/1745)** |
| Branches | **100% (1331/1331)** |
| Functions | **100% (400/400)** |
| Lines | **100% (1601/1601)** |
| Instrumented files fully covered | **57/57** |
| Console test files / tests | **47 / 494** |

Full-source inclusion is `src/**/*.{ts,tsx}` with only the approved
exclusions: `*.test.*`, `*.spec.*`, `src/test/setup.ts`,
`src/test/auth-fakes.ts`, and `*.d.ts`. There are no coverage-ignore
directives or lowered thresholds. Per-file results are recorded in
`docs/reviews/m4-console-coverage-2026-12-08.md`.

**Explicit exception:** the shipped first-party
`apps/console/public/silent-check-sso.js` is outside the `src` TypeScript
coverage gate. It is tested separately by unit substring assertions and the
real same-origin silent-SSO browser E2E; it is not claimed as covered by the
57-file instrumentation.

## 3. Real Keycloak revocation/expiry evidence

`apps/console/e2e/expiry.spec.ts` passed against the isolated development
stack as part of the **66/66, 0-skipped** Playwright suite:

1. Real Keycloak login as the synthetic `audit-reader`; an authenticated
   `/v1/events` request and the explorer table are observed.
2. Real Admin API check: active user sessions `> 0`.
3. Real session revocation via
   `POST /admin/realms/audit-dev/users/{id}/logout`; post-revocation session
   count `0`.
4. The page clock advances 310 s; the real proactive refresh sends
   `grant_type=refresh_token`; Keycloak rejects the revoked refresh token with
   HTTP >= 400.
5. Protected data and the table are removed; the sign-in/signed-out recovery
   state is shown.
6. No JWT-looking material remains in localStorage, sessionStorage or
   JS-readable cookies.
7. A browser-origin unauthenticated `/v1/events` request returns **401**, and
   no authenticated `/v1/events` request is observed after session loss.
8. Late `popstate` and `pageshow(persisted)` events do not restore audit data
   or a session.

The admin helper is test-runner-only, loads only the two bootstrap-admin keys
from `.env.operator`/`.env`, logs no tokens, caches one admin token and touches
only the synthetic user.

**300-second stateless JWT residual:** the API verifies signed JWTs without
introspection. Revoking the Keycloak session stops the console at the next
refresh and clears its tokens, but an already-issued access token remains
cryptographically valid server-side for up to its 300-second lifespan.
Immediate server-side revocation is not claimed.

The E2E uses the app-owned silent-SSO suppression flag so the recovery UI
remains observable instead of following the automatic Keycloak redirect; the
unsuppressed `beginLogin` branch is covered by fake-Keycloak unit tests.

## 4. Independent reviews

- **QA:** verdict **READY**. Model `opencode-go/deepseek-v4.1-flash`; skills
  loaded `spec-workflow`, `audit-service-console`. All prior findings were
  closed; final documentation cleanups applied.
- **Security:** verdict **READY WITH CONDITIONS — all conditions closed**.
  Model `opencode-go/deepseek-v4.1-flash`; loaded `audit-service-backend`;
  `spec-workflow` and `audit-service-console` were permission-denied in that
  sandbox. F1–F6 were closed.
- Both reviewers’ shell execution was denied, so their verdicts were static.
  The orchestrator re-ran every executable gate recorded below. Findings and
  dispositions are in `docs/reviews/m4-review-findings-2026-12-08.md`.

## 5. Final regression evidence

| Gate | Result |
|---|---|
| Console unit/coverage | **494 passed / 47 files; 100% all metrics; 57/57 files** |
| Console typecheck / E2E typecheck / lint / production build | passed |
| Full Playwright E2E | **66 passed / 0 skipped**, including real Keycloak expiry |
| Contract suite / console-OpenAPI parity | **31 passed / 8 passed** |
| Backend unit coverage | **100%** (2273 stmts, 1409 branches, 474 functions, 2220 lines); 88 files fully covered |
| Backend integration | **77 passed / 0 skipped** |
| Strict OpenSpec validation | **14/14 passed** (`validate --all --strict`) |
| Archived task consistency | **82/82 checked** |
| Backend/contract/schema diff | none |
| Bundle/source boundary scan | no broker/database/credential/harness markers |
| `git diff --check` | passed |
| ADR status | **12/12 remain Proposed** |

## 6. Decisions and remaining production blockers

- **D-M4-01 through D-M4-21 are the approved M4 decisions.** D-M4-22 was never
  owner-approved; it is withdrawn and is not part of the accepted baseline.
- O1, O2, O7, T1, T5, T9 and R-09 remain open; R-02 and R-03 remain
  unresolved. All 12 ADRs remain **Proposed**.
- HMAC identifier storage (T5) is not implemented. No exactly-once,
  producer-fault-isolation (R-02) or post-commit-durability (R-03) claim is
  made.
- Production gateway CSP/HSTS/access-log enforcement and production Keycloak
  configuration remain operations-owned (O7).
- Remaining M4 development residuals: `keycloak-js` transaction storage is
  same-origin/cross-tab, not tab-isolated (D-M4-16); logout can leave the
  Keycloak SSO session active if local storage/ID token is unavailable;
  the Chromium binary was installed from the npmmirror mirror without an
  independent hash; the 300 s signed-access-token window above.

**M4 does not establish production readiness.** The architecture and
documentation baseline remains **Proposed**; acceptance is limited to the
development/synthetic-data scope.

## 7. Archive, sync and Git state

- Archive: `openspec/changes/archive/2026-12-08-implement-admin-audit-console/`
- Active changes after archive: none
- Archived list: the M4 change is `82/82`, `status: complete`, `archived: true`
- Main specs updated: the five `audit-console-*` capabilities, validated at
  51 requirements / 187 scenarios total, exactly matching the deltas
- M1–M3 main specs preserved
- Branch: `master`
- HEAD: `656f2d9ba983354e9cc9984f079c6f81db191c35`
- Staged changes: **0**
- No commit, push, branch change, history rewrite, OpenSpec archive/sync
  outside this authorization, or new milestone was performed.
- Working tree remains dirty with the accepted implementation, tests, docs and
  archive/sync changes; nothing was cleaned or reset.
