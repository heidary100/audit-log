# M4 Independent Review Findings and Disposition (2026-12-08)

Both reviewers were read-only. Their shell execution was denied by the review
environment, so their findings are based on static inspection and the
orchestrator re-ran every executable gate afterwards. No reviewer modified,
staged or committed anything.

## QA review

**Verdict:** READY WITH CONDITIONS (no blocking findings).

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Major | E2E specs forced fixed fixture seeds, so reruns could pass on stale rows | Fixed: every spec now calls `createFixtureRun()` with no seed; run IDs and event/batch IDs are unique per run. `E2E_RUN_ID` remains available for deliberate reproducibility. |
| 2 | Major | `batch-partial` could age into `INCOMPLETE` on a persistent DB | Fixed by per-run IDs; the fixture is freshly created and observed inside its `IN_PROGRESS` window. |
| 3 | Major | Invalid-cursor E2E only asserted the always-visible page header | Fixed: the test now asserts the table, a post-retry request without `cursor`, and a cursor-free document URL. |
| 4 | Major | Explorer 429 retry only asserted the page header | Fixed: both 429 cases now assert the event table after retry. |
| 5 | Major | First explorer axe scan could run before the table rendered | Fixed: the scan waits for the event table; the accessibility matrix was also extended. |
| 6 | Minor | Evidence auth/API test counts were inconsistent | Fixed: authentication is 18 tests; API integration is 6; the category sum matches 65. |
| 7 | Minor | AC-12 masked-identifier claim was not directly asserted | Fixed: detail E2E asserts the Actor region shows `Not recorded`, `/actor/identifier` is listed, and the claimed identifier is absent. Wording corrected: accepted `UNRESOLVED` identifiers are removed, not `[REDACTED]`. |
| 8 | Minor | Dist bundle-scan command not reproducible | Fixed: the evidence records the exact build + `grep -RInaE` command and result. |
| 9 | Minor | `STATUS[result.status]` could return `Object.prototype` members | Fixed with `Object.hasOwn` plus a `constructor` status test. |
| 10 | Minor | Filter removal/clear unit tests asserted only element existence | Fixed with a location probe asserting the URL/query changes after remove/clear and unknown-parameter removal. |
| 11 | Minor | Accessibility matrix narrower than task 8.7 | Fixed: detail, batch, sign-in and bypass states now scan light/dark × desktop/narrow; explorer remains four cells plus the open filter panel. |
| 12 | Minor | Policy said "above 80%" while the threshold was 80 | Remediated: the unauthorized D-M4-22 revision was withdrawn; D-M4-01's 100% global/per-file gate is restored. |
| 13 | Minor | Adapter source-text residual test | Accepted residual; documented in D-M4-16 and the evidence record. |
| 14 | Minor | Stale D-M4-01–21 task wording | Remediated: the tasks header again references D-M4-01–21, task 1.5 records the original per-file verification, and the affected coverage/expiry tasks were reopened and re-evidenced. |

## Security review

**Verdict:** READY WITH CONDITIONS (no blocking or major security defects).

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Minor | AC-12 said the accepted failed-LOGIN identifier is "masked"; accepted `UNRESOLVED` identifiers are removed | Fixed in the evidence record and direct E2E assertion (`Not recorded`, `/actor/identifier` path, original absent). |
| 2 | Minor | Privacy summary implied filters are absent from the URL | Fixed: filters/order/limit are intentionally shareable in the document URL; no tokens in storage/URLs; no filters/cursor in app storage/logs; cursor only in `history.state` and the `/v1/events` query. |
| 3 | Minor | "Production build rejects the bypass" was imprecise | Fixed: the build guard enforces the production target; the production **runtime** rejects the bypass flag. |
| 4 | Minor | Authentication count wrong; loopback aliases attributed to the wrong spec | Fixed: 18 authentication tests; loopback aliases are in prerequisites. |
| 5 | Minor | Logout can leave the Keycloak SSO session active when storage/ID token is unavailable | Documented as a residual in `docs/security.md` and the evidence record. Local tokens are still cleared and a notice is shown. |
| 6 | Minor | "Tokens are memory-only" omitted the transient logout form-body ID token | Fixed in `docs/development.md` and `docs/security.md`: memory-only except the transient top-level form-POST logout body. |
| — | Caveat | Chromium mirror install has no independent binary hash | Documented in dependency provenance and the evidence record. E2E-only, never shipped. |

## Re-executed gates after findings

- Console unit: **478 tests / 43 files passed**.
- Console coverage: **100% statements, 100% branches, 100% functions, 100% lines** globally and per file (D-M4-01).
- Console typecheck, E2E typecheck, lint and production build passed.
- Full Playwright suite: **65 passed, 0 skipped**.
- Backend coverage: **100% all metrics**; backend integration: **77 passed, 0 skipped**.
- Contract: **31 passed**; console/OpenAPI parity: **8 passed**.
- Strict OpenSpec validation: valid.
- Backend/contract/schema diff: empty.
- Dist/source bundle scan: no broker/database/credential/harness markers.

## Acceptance remediation (2026-12-08)

The owner rejected D-M4-22 as unauthorized and required D-M4-01's original
100% full-source console gate plus a real Keycloak expired-session E2E.

- D-M4-01 is restored in `apps/console/vitest.config.ts` (100% global and
  `perFile: true`), the decision register and the design/tasks artifacts.
- Console coverage now passes at **100%** for statements, branches, functions
  and lines globally and per file (47 test files, 494 tests, 57 files fully
  covered).
- `apps/console/e2e/expiry.spec.ts` adds a real-session E2E: real login, real
  active-session verification, real Keycloak user-session revocation via
  `POST /users/{id}/logout`, real refresh-token rejection, UI/token cleanup,
  signed-out/sign-in recovery, late `popstate`/`pageshow` handling and an
  unauthenticated API 401.
- Tasks 3.4, 9.4, 9.5, 9.7, 9.9, 9.10 and 9.11 were reopened during
  remediation; 3.4/9.4/9.5 are re-evidenced, and fresh reviews remain pending.
- This remediation does not alter the approved D-M4-01–21 decisions or the
  82-task scope.

## Remaining limitations

The original reviewers could not execute shell commands in their sandbox.
Their verdicts were static-inspection verdicts; the orchestrator re-executed
the gates and added the real-session expiry test. Fresh read-only QA/security
reviews are required against the remediated implementation before acceptance.
No production-readiness, exactly-once, R-02 or R-03 claim is made.
Owner/ChatGPT acceptance remains pending.


## Round 2 — fresh remediation reviews (2026-12-08)

**Models and skills.** Both reviews used `opencode-go/deepseek-v4.1-flash`
(DeepSeek V4.1 Flash 1017). QA loaded `spec-workflow` and
`audit-service-console`. Security loaded `audit-service-backend`;
`spec-workflow` and `audit-service-console` were permission-denied in that
sandbox. Shell execution was denied for both reviewers, so their verdicts are
static; the orchestrator re-ran every executable gate (see the acceptance
record).

### QA re-review verdict: READY

All prior QA findings were closed:

| Finding | Disposition |
|---|---|
| MAJ-1 admin credential reproducibility | Closed: helper loads repo-root `.env.operator`/`.env` filtered to the two bootstrap-admin keys; explicit process env wins; failure names the variables; one cached admin token. |
| MIN-1 API-401 evidence | Closed: the E2E observes an authenticated request before loss, then asserts a browser-origin 401 and no authenticated `/v1/events` request after loss. |
| MIN-2 contradictory expiry residual | Closed: README/residual sections now describe the real expiry test and stateless-token window. |
| MIN-3 empty unmount assertions | Closed: tests assert the container stays empty and `console.error` is not called; no `expect(true)` remains. |
| MIN-4 broad `src/test/**` exclusion | Closed: exclusions name `src/test/setup.ts` and `src/test/auth-fakes.ts`. |
| MIN-5 un-gated silent-check asset | Closed as a disclosed residual; real silent-SSO E2E covers the asset. |
| MIN-6 D-M4-01 per-file wording | Closed: decision register/design now state global and per first-party production file. |
| MIN-7 suppressed-branch disclosure | Closed: acceptance record/README disclose the suppression choice and unit-tested `beginLogin` branch. |

### Security re-review verdict: READY WITH CONDITIONS (conditions closed)

F1–F6 were closed: design token-summary wording, scoped env parsing, cached
admin token, disclosed suppressed branch, stateless-token residual in
`docs/security.md`, and non-serializing storage assertion. The only security
condition was independent execution of the gates, which the orchestrator
performed. An optional summary line in the design was also aligned.

### Final reviewer-identified documentation cleanups

1. The coverage evidence exclusion line now names the two test files instead of
   `src/test/**`.
2. This round-2 disposition section was added.

No blocking or major findings remain. The reviewers could not execute commands
in their sandbox; all numeric gate results are orchestrator-executed and
recorded in `m4-console-acceptance-2026-12-08.md`.

## Acceptance close-out

M4 was accepted by the owner and ChatGPT for development/synthetic-data scope
on 2026-12-08. The change is archived at
`openspec/changes/archive/2026-12-08-implement-admin-audit-console/`, the five
`audit-console-*` capabilities are synchronized, and no production-readiness
claim is made. See `docs/reviews/m4-final-acceptance-2026-12-08.md`.
