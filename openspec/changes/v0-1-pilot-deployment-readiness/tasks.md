# Tasks

## 1. OpenSpec & Authorization Baseline

- [x] 1.1 Record owner decisions A1–A4 in `openspec/changes/v0-1-pilot-deployment-readiness/` and pass `openspec validate --strict --all`.
- [x] 1.2 Implement `AuditReadPolicy` (`src/auth/audit-read-policy.ts`), `AUDIT_READ_POLICY` DI token, and `config/audit-read-policy.example.json` with 100% test coverage.
- [x] 1.3 Enforce `AUDIT_READ_SCOPE=scoped` across `AuditReadRoleGuard`, `EventsController`, `BatchesController`, `EventQueryService`, `BatchQueryService`, `EventQueryRepository`, `filter-fingerprint.ts`, and `cursor.ts` with unit and E2E tests.

## 2. Broker Identity (`T1`) & Staging Quorum Guards (`A1`)

- [x] 2.1 Add `DEPLOYMENT_ENVIRONMENT`, `AMQP_CONSUMER_USER`, `AUDIT_READ_POLICY_FILE`, and `AUDIT_READ_SCOPE=scoped` validation to `env.validation.ts` and `oidc-config-guards.ts` (keeping `global` refused in `NODE_ENV=production`).
- [x] 2.2 Support `developmentOnly: false` non-dev producer registries in `producer-registry.ts` (refusing dev accounts/sources in `NODE_ENV=production`) and add `config/producer-registry.staging.example.json`.
- [x] 2.3 Update `assertBrokerBootstrapAllowed` in `src/broker/bootstrap.ts` and `src/broker/config.ts` for staging `quorumGroupSize=1` vs. production odd `>= 3`.

## 3. Compose Topology & Production Handoff

- [x] 3.1 Add `/etc/audit` directory in `apps/api/Dockerfile.production`.
- [x] 3.2 Add `verifier` service and attestation volumes to `infra/docker-compose.yml` and update `apps/api/test/infra-config.spec.ts` without modifying persistent volumes/ports.
- [x] 3.3 Create root `docker-compose.production.yml` and `apps/api/test/production-compose.spec.ts`.
- [x] 3.4 Update `docs/deployment/devops-handoff.md`, `docs/deployment/v0.1-pilot-release-readiness.md`, and `docs/decision-register.md` §6.2.

## 4. Verification & Reviews

- [x] 4.1 Run `pnpm -C apps/api test:coverage` (100% global & per-file), `pnpm -C apps/console test:coverage`, `pnpm -C apps/console test:server`, `pnpm contract`, `openspec validate --strict --all`, `pnpm typecheck`, `pnpm lint`, and `pnpm -C apps/api test:broker:disposable`.
- [x] 4.2 Build all 4 production Docker images and verify loopback smoke tests and `NODE_ENV=production` acceptance/rejection behavior.
- [x] 4.3 Run independent read-only QA and Security review subagents and resolve any blocker/high findings.
