# Design

## Context

See `proposal.md` and `specs/audit-console-production/spec.md`. The console is a
React/Vite SPA with an existing 506-test suite and a development-only Docker
image. The owner authorized production static delivery and Persian/RTL in the
Phase 2 request (§7); this change records and governs that scope.

## Goals / Non-Goals

**Goals:**

- Persian-default/English-secondary UI with RTL/LTR and a persisted switcher.
- A production static server/image with same-origin API/health proxy, security
  headers and no Vite.
- Tests, build verification and a DevOps handoff contract.

**Non-Goals:**

- Compose/service wiring, real OIDC/client values, Keycloak realm changes,
  deployment or staging execution.
- Translating backend `problem.detail`, network errors or technical enum/UUID
  values.
- A full visual regression suite for every viewport.

## Decisions

### D1 — Language provider and default

A `LanguageProvider` owns `fa`/`en`, direction and persistence. Production and
staging default to `fa`; development/test default to `en` so the existing test
suite remains English and focused. Explicit user selection persists in
`localStorage`; the provider updates `<html lang/dir>` and the document title.
Dictionaries use stable keys with English fallback and `{placeholder}`
interpolation; technical values are never passed through translation.

Alternative considered: separate locale routes. Rejected for scope; a single
SPA with persisted selection is simpler and matches the console architecture.

### D2 — RTL implementation

Use logical Tailwind utilities (`ms/me`, `ps/pe`, `start/end`, `border-s/e`,
`text-start/end`) and directional icon flips. The language switcher is a native
select with an accessible label, placed in the header, sign-in card and auth
error state. Unit tests assert the production default `fa`/RTL, `lang`/`dir`,
persistence and switcher behavior. A bypass-instance browser test exercises the
Persian/RTL switch and persistence; a production-build browser smoke test of the
default layout remains a staging activity and is not claimed as executed here.

### D3 — Production static server

`server.mjs` uses only Node built-ins:
- serve `dist` with MIME types, immutable caching for hashed assets and
  `no-store` for documents/SPA routes;
- proxy only `/v1` and `/health` to `API_UPSTREAM` with a 15 s timeout; do not
  forward cookies; strip upstream `Server`/`X-Powered-By`/`Set-Cookie`;
- reject traversal/NUL/backslash/encoded-dot paths and non-GET/HEAD methods;
- set CSP using `KEYCLOAK_ORIGIN`, frame ancestors, nosniff, referrer,
  COOP/CORP/permissions and conditional HSTS;
- bind `HOST`/`PORT`, handle SIGTERM/SIGINT, never import Vite.

Alternative considered: nginx. Rejected to avoid a second runtime base image
and to keep the same pinned Node provenance; the DevOps gateway may still sit
in front.

### D4 — Production image

`apps/console/Dockerfile.production` uses the existing pinned Node base:
- build stage: frozen pnpm install, `VITE_BUILD_TARGET=production`, public
  Keycloak/API build args, `pnpm -C apps/console build`;
- runtime stage: copy only `dist` and `server.mjs`, `NODE_ENV=production`,
  `USER 10004:10000`, `PORT=8080`, `CMD ["node","server.mjs"]`.
The dev `Dockerfile` is unchanged; Compose is untouched. Build args are public;
runtime `API_UPSTREAM`/`KEYCLOAK_ORIGIN`/`HOST`/`PORT` carry deployment values.

### D5 — Testing and handoff

Console unit/coverage, server tests, typecheck, lint and production build are
mandatory. A local image build and loopback smoke test verify SPA delivery,
headers, non-root runtime and SIGTERM. `docs/console-production-handoff.md`
documents the image, build args, runtime env, port/uid, proxy/cache/header
behavior and the Compose boundary.

## Risks / Trade-offs

- **CSP Keycloak origin** → `KEYCLOAK_ORIGIN` must match the runtime OIDC URL;
  startup warns/degrades to self-only if absent. Documented for DevOps.
- **Persian translation quality** → Dictionaries are reviewed by the owner;
  technical values remain untranslated.
- **RTL visual regressions** → Logical utilities and browser smoke tests; a full
  viewport matrix remains a staging/QA activity.
- **Backend problem details remain English** → They are server-owned and may be
  localized later; state titles/actions are translated.
- **No Compose wiring** → The image is build-verified but not deployed; DevOps
  owns the service change.
- **No real Keycloak/API e2e** → Static/auth-loading screens are smoke-tested;
  staging must validate the real OIDC/API path.

## Migration Plan

No data migration. The production image is additive; the dev image remains for
Compose. Rollback is a prior image/tag. Deployment requires DevOps build args,
runtime env, Keycloak origin and image registry approval.

## Open Questions

- Production OIDC URL/realm/client values (O7) and Keycloak origin.
- Whether a gateway or the Node server owns CSP/HSTS/caching in staging.
- Final Persian copy review and image registry/tagging policy.
