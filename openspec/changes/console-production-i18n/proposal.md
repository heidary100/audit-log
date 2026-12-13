# Proposal: Console Production Build and Persian/RTL Experience

## Why

The console image is currently a Vite development server and the UI is
English-only. Staging/production readiness requires a production static image,
same-origin API/health behavior, and a Persian-default/English-secondary
experience with correct RTL/LTR handling. The repository owner authorized this
scope in the Phase 2 request (§7); the runtime policy-attestation change does
not cover console behavior.

## What Changes

- Add a Persian (`fa`, RTL, default) and English (`en`, LTR, secondary)
  localization layer with a persisted, accessible language switcher and
  document `lang`/`dir` updates.
- Translate the shell, authentication, explorer, event detail, batch, JSON,
  state and pagination user-visible copy, preserving technical values.
- Add a dependency-free production static/SPA server that serves `dist`,
  proxies `/v1` and `/health` to `API_UPSTREAM`, applies security headers,
  rejects traversal/unsafe methods and never starts Vite.
- Add an additive `apps/console/Dockerfile.production` with a public-config
  build stage and a runtime-only static image running as uid 10004.
- Add tests for language/RTL and the static server, and document the console
  build/runtime contract for DevOps.
- Do not modify `infra/docker-compose.yml`, real environment files, Keycloak
  realms or backend behavior.

## Capabilities

### New Capabilities

- `audit-console-production`: production static delivery, same-origin proxy,
  Persian/English localization, RTL/LTR and console security headers.

### Modified Capabilities

- None. The existing console experience/authentication/query specs remain
  unchanged; this change adds production-delivery behavior.

## Impact

**Affected:** `apps/console/src/i18n/**`, console components/routes/tests,
`apps/console/server.mjs`, `apps/console/Dockerfile.production`,
`apps/console/index.html`, `apps/console/package.json`, console/server tests and
`docs/console-production-handoff.md`.

**Not changed:** Compose, `.env`, `.env.operator`, `console.env`, API/backend
runtime, database, Keycloak realm, OpenSpec main specs, deployment.

**Owner/DevOps gates:** production OIDC values, Keycloak origin, API upstream,
staging deployment approval and image registry/tagging.
