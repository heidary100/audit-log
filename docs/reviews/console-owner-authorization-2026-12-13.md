# Console Production/i18n Owner Authorization — 2026-12-13

**Change:** `openspec/changes/console-production-i18n/`
**Branch:** `master`
**Scope:** repository implementation and validation only.

The repository owner authorized the console portion of the Phase 2 request
(§7), including:

- a production static build with no unintended Vite development server;
- correct API endpoint/proxy contract and same-origin behavior;
- Persian as the default language with English as the secondary language;
- RTL/LTR validation;
- no frontend secrets and clear build-time versus runtime configuration;
- application Dockerfile improvements, with DevOps retaining ownership of
  `infra/docker-compose.yml`.

The authorization does **not** authorize Compose changes, real OIDC/client or
environment values, staging/production deployment, image-registry publication,
Git staging/commit/push, OpenSpec archival or main-spec synchronization.

The Phase 2 runtime change (`runtime-policy-attestation-integration`) does not
cover console behavior; this separate change records the console scope.
