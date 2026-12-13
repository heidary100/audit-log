# Tasks

## 1. Authorization and validation

- [x] 1.1 Record the owner authorization for console production/i18n in
  `docs/reviews/console-owner-authorization-2026-12-13.md`; verify it covers
  only the authorized console scope and no Compose/secrets.
- [x] 1.2 Run `DO_NOT_TRACK=1 pnpm exec openspec validate --strict --all` and
  verify this change is valid.

## 2. Persian/RTL experience

- [x] 2.1 Add the `fa`/`en` dictionaries, language provider, persistence,
  document `lang`/`dir` updates and accessible switcher; verify default
  production `fa`/RTL and English/LTR switching.
- [x] 2.2 Translate the shell, authentication, explorer, event detail, batch,
  JSON, state and pagination copy; preserve technical values; verify key
  screens and accessible labels.
- [x] 2.3 Apply RTL-aware logical layout utilities and directional behavior;
  verify Persian desktop and narrow layouts and English/LTR switching.
- [x] 2.4 Add/update console unit tests for language, RTL/LTR, persistence and
  translated UI; verify the console test suite passes without weakening
  assertions.

## 3. Production static delivery

- [x] 3.1 Add the dependency-free Node static/SPA server with same-origin
  `/v1`/`/health` proxy, security headers, traversal/method rejection, bounded
  timeout and graceful shutdown; verify server tests pass.
- [x] 3.2 Add `apps/console/Dockerfile.production` with public build args,
  runtime-only dist/server, uid 10004 and no Vite; verify the image builds and
  serves SPA routes/assets on a loopback smoke test.
- [x] 3.3 Document the console image/build/runtime contract; verify Compose and
  real environment files are unchanged.

## 4. Verification and review

- [x] 4.1 Run console typecheck, unit/coverage, lint, server tests and
  production build; verify 100% console coverage and no threshold changes.
- [x] 4.2 Run root typecheck/lint, contract, strict OpenSpec validation and the
  local production image smoke test; verify no protected file changes.
- [x] 4.3 Request independent QA/security review of the console production/i18n
  implementation and resolve findings. Evidence: independent QA/security
  re-reviews on 2026-12-13 found no blocker/high; the proxy host override was
  fixed and regression-tested, CI now runs the server tests and builds the
  console image, and the production-browser Persian/RTL claim was corrected to
  the unit-test + bypass-instance evidence. Full attested browser execution
  past the policy-fingerprint prerequisite remains a staging activity.
- [ ] 4.4 Owner acceptance of the console production/i18n scope; do not archive
  or sync main specs without explicit authorization.

## Workflow follow-up

- DevOps owns the Compose/service/image-registry change and production OIDC
  values; this change does not deploy.
- Final Persian copy review and real staging Keycloak/API validation remain
  staging/owner activities.
- Do not sync/archive this change without explicit owner authorization.
