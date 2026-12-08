# M4 Specification Acceptance Record (2026-12-08)

- **Issue:** AUDIT-REF
- **Change:** `implement-admin-audit-console` (M4)
- **Branch:** `master`
- **Baseline HEAD:** `cea27b6e8bfd0db3d8df83f2dbd206cf9a7b510a`
- **Status:** **Owner-approved for the M4 development/synthetic-data
  specification scope on 2026-12-08.** M4 implementation, staging, commit and
  push were **not** authorized at the time of this record. This record is not a
  production-readiness statement.
- **Decision record:** [`docs/decision-register.md` §5](../decision-register.md#5-m4-specification-decisions-approved-for-m4).
- **Post-acceptance update (2026-12-08):** M4 was subsequently implemented,
  accepted by the owner and ChatGPT for development/synthetic-data scope, and
  archived at
  `openspec/changes/archive/2026-12-08-implement-admin-audit-console/`; its five
  capabilities are synchronized in `openspec/specs/`. The status below records
  the earlier specification-approval state.

## 1. Owner approval

The repository owner approved D-M4-01 through D-M4-21 according to the final
M4 recommendation package. The approval is limited to the M4
development/synthetic-data scope described by the approved specification. It
does not approve production authorization, production Keycloak configuration,
production deployment, HMAC identifier storage, producer-level fault isolation,
post-commit durability, or any unrelated open decision.

D-M4-16 is approved as **Option A**:

- retain `keycloak-js@26.2.5`;
- accept its documented localStorage/cookie-fallback OIDC transaction-storage
  behavior for the M4 development/synthetic-data scope; and
- do not introduce a second OIDC transaction-state implementation.

No implementation task, source edit, dependency change, staging operation,
commit, push, branch change or history rewrite was authorized by this approval.

## 2. Approved decisions

The canonical decision text and scope/limitations for all 21 items are recorded
in [`docs/decision-register.md` §5](../decision-register.md#5-m4-specification-decisions-approved-for-m4).
The approved IDs are:

`D-M4-01`, `D-M4-02`, `D-M4-03`, `D-M4-04`, `D-M4-05`, `D-M4-06`,
`D-M4-07`, `D-M4-08`, `D-M4-09`, `D-M4-10`, `D-M4-11`, `D-M4-12`,
`D-M4-13`, `D-M4-14`, `D-M4-15`, `D-M4-16`, `D-M4-17`, `D-M4-18`,
`D-M4-19`, `D-M4-20`, `D-M4-21`.

Key scope boundaries preserved by the approval:

- The console remains a read-only, public Keycloak client for development and
  synthetic data; no backend endpoint, response schema, event schema, auth
  policy, API contract or M3 behavior is changed.
- The development realm/client fixtures remain development-only. Production
  realm, client, roles and claim placement remain operations-owned under O7.
- No production authorization model (O1), read-audit event model (O2),
  producer-identity mechanism (T1), HMAC identifier storage/sign-off (T5),
  production numeric values (T9) or final `transaction_timeout` value (R-09)
  is approved. R-02 and R-03 remain unresolved.
- All 12 ADRs remain **Proposed**. This approval changes no ADR status.
- No exactly-once, producer-fault-isolation or post-commit durability claim is
  made.

### D-M4-16 Option A residual

The approved Option A behavior is adapter-owned OIDC transaction state:

- primary `localStorage` (`kc-callback-*`), not sessionStorage;
- state, nonce, redirect URI, PKCE verifier and login metadata in the record;
- one-hour logical expiry, consumed/removed on `get()`;
- if localStorage is unavailable, a JavaScript-accessible cookie fallback with
  a 60-minute expiry and no explicit `Secure`/`HttpOnly`/`SameSite`/`Path`;
- the cookie fallback sets no `Path`, so nested-route login is handled by
  root-start with separate return-path storage or a clear fail-closed message;
- same-origin JavaScript-readable and shared across tabs, never claimed as
  tab-scoped;
- access and refresh tokens remain memory-only; and
- late silent-check callbacks after the app-level timeout are neutralized and
  never adopted into an authenticated app session.

The app-owned replay marker and path store are not adapter transaction
storage. The custom logout form remains an intentional one-time-state extension
for validation, not a workaround; its suppression marker is separate from
`kc-callback-*` storage, and the ID token remains only in the form body.

## 3. Final specification baseline

The approved OpenSpec change consists of these nine files. The paths are the
pre-archive locations; the change is now at
`openspec/changes/archive/2026-12-08-implement-admin-audit-console/`.
`design.md` and `tasks.md` were updated during the authorized implementation
after specification approval, so their final archived hashes differ from the
specification-baseline hashes recorded here.

| File | SHA-256 |
|---|---|
| `openspec/changes/implement-admin-audit-console/.openspec.yaml` | `e26069bac28fe68cf480d2fc07bd85d727cbeb436d9309b0b0b0b7cc4da66b6b` |
| `openspec/changes/implement-admin-audit-console/proposal.md` | `5e06bc79a48cedb924b6ea0c3be425404d039ecf25991adbba2197d2fa2bb96d` |
| `openspec/changes/implement-admin-audit-console/design.md` | `330d5461e9eaa26b08b7ec65a8d2576294f8149aeb07f535bc5d36ae02ba6dc6` |
| `openspec/changes/implement-admin-audit-console/tasks.md` | `be3c4ebee6fb092c9c0b7d9fedc622b050178c5381dc92ccde3d4567807d1ee6` |
| `openspec/changes/implement-admin-audit-console/specs/audit-console-authentication/spec.md` | `9660dccb1c86b46c75e303558579ba0cbc29ac1f452de6bc1bb04558a96eff2e` |
| `openspec/changes/implement-admin-audit-console/specs/audit-console-event-explorer/spec.md` | `1a772aebccfa4e2a48970ac12732f203651727b6bd26a050d6256c85fd88f0fd` |
| `openspec/changes/implement-admin-audit-console/specs/audit-console-experience/spec.md` | `b0dbb1835a841810b21686af1dbfaf6fc46283710eaa840ee8261a874971ad21` |
| `openspec/changes/implement-admin-audit-console/specs/audit-console-event-detail/spec.md` | `b0d0de2ec84eea0feb50095780da510305354b30f0ef5ce93b2c5813f9c4b51e` |
| `openspec/changes/implement-admin-audit-console/specs/audit-console-batch-result/spec.md` | `eeb7df87b2337d0ca0192e48725b68b018d6525fcfbf80b4de10609ddc0d043e` |

Final counts:

| Artifact | Count |
|---|---|
| Requirements | **51** |
| Scenarios | **187** |
| Tasks | **82 unchecked, 0 checked** |

No requirement, scenario, task, contract or schema text was changed during this
approval-recording pass. The hashes above match the frozen post-review
baseline.

## 4. Independent reviews

### QA

- **Agent:** `qa-reviewer` (read-only)
- **Model:** `opencode-go/deepseek-v4.1-flash`
- **Skills reported:** `spec-workflow`, `audit-service-console`,
  `audit-service-backend`, `openspec`
- **First verdict:** READY FOR OWNER APPROVAL, with consistency and low-risk
  findings.
- **Second verdict:** READY FOR OWNER APPROVAL after the findings were resolved.
- **Final confirmation:** READY FOR OWNER APPROVAL against the frozen revision.
- **Evidence limitation:** the reviewer's shell access was permission-denied, so
  it statically inspected the files and relied on the orchestrator for the CLI
  validation result.

### Security

- **Agent:** `security-reviewer` (read-only)
- **Model:** `opencode-go/deepseek-v4.1-flash`
- **Skills reported:** `audit-service-backend`, `openspec`; `spec-workflow` and
  `audit-service-console` were read directly after permission-denied skill
  loads.
- **First verdict:** NOT READY for two Medium findings (decision-register
  approval wording and late silent-SSO callbacks after timeout) plus three Low
  findings.
- **Second verdict:** READY FOR OWNER APPROVAL after the corrections.
- **Final confirmation:** READY FOR OWNER APPROVAL against the frozen revision.
- **Evidence limitation:** the reviewer's shell access was permission-denied, so
  it statically inspected the files and relied on the orchestrator for the CLI
  validation result. It did not approve production readiness.

Both reviewers confirmed the development/synthetic security posture only. The
final non-blocking editorial corrections were applied exactly as the reviewers
prescribed, and both confirmed the resulting revision.

## 5. Verification evidence

| Check | Result |
|---|---|
| `DO_NOT_TRACK=1 pnpm exec openspec validate --all --strict` | **10/10 passed, 0 failed** (nine specs plus the M4 change) |
| `git diff --check` | Pass |
| Baseline branch/HEAD | `master` / `cea27b6e8bfd0db3d8df83f2dbd206cf9a7b510a` |
| Approved OpenSpec file hashes | Unchanged from the frozen post-review baseline (see §3) |
| Console adapter inspection | `keycloak-js@26.2.5` package/lock/installed version match; callback storage and logout POST behavior verified from the installed source |
| Application test suite | Not run; M4 implementation is not authorized and no source changed |

The `git diff` review at this stage contains documentation only:

- `docs/decision-register.md` — approved M4 decision records;
- `docs/reviews/m4-specification-acceptance-2026-12-08.md` — this record.

The nine M4 OpenSpec files remain the approved untracked baseline. No
application source, dependency, lockfile, test, API contract, migration or
infrastructure file changed.

## 6. Scope and residual risks

This acceptance covers only M4 specification/review readiness for development
and synthetic data. The following remain open or unclaimed:

- **O1** production read scoping and authorization;
- **O2** read-audit events;
- **O7** production Keycloak realm/client/roles/claim placement;
- **T1** production producer-identity mechanism;
- **T5** HMAC identifier storage/sign-off;
- **T9** production numeric values;
- **R-09** final `transaction_timeout` configuration;
- **R-02** rejection-store exhaustion blast radius;
- **R-03** RPO/RTO and post-commit durability boundary.

M4 development residuals:

- adapter transaction storage is not tab-isolated; cross-tab consumption and
  storage-full clearing remain documented;
- the cookie fallback is JavaScript-readable, 60-minute and lacks explicit
  security attributes; nested-route login uses root-start or fail-closed;
- late silent-check callbacks are neutralized by terminal abort, but the
  adapter's hidden iframe/listener cannot be publicly removed;
- logout's post-submit network/Keycloak failure is unobservable, and the ID
  token is transiently visible in the top-level form body to browser
  devtools/proxies; application/gateway body logging is prohibited;
- signed cursors provide integrity, not confidentiality; filter/cursor values
  may be observed in browser state or API queries;
- production gateway headers, discovery CORS/same-origin proxying and
  production Keycloak configuration remain operations-owned.

## 7. Status at specification acceptance (historical)

- M4 implementation was **not authorized** by this record; it was later
  authorized, implemented and accepted for development/synthetic-data scope.
- No staging, commit, push, branch change, archive or main-spec sync was
  performed at specification-acceptance time.
- The subsequent close-out accepted M4, archived the change at
  `openspec/changes/archive/2026-12-08-implement-admin-audit-console/` and
  synchronized its five capabilities. See
  `docs/reviews/m4-final-acceptance-2026-12-08.md`.
- Commit and push remain unauthorized.
