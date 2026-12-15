# AUDIT-REF v0.1 Staging Pilot — Execution & Provisioning Log

> **Security boundary:** This log records non-secret operational state, verified facts, commits, and step-by-step progress for the internal staging pilot (`centeralize-admin-logs`). **Never record passwords, tokens, private keys, cursor HMAC secrets, or raw connection strings here.**

- **Branch:** `master`
- **Target Staging Console:** `https://audit.example.com`
- **Target Staging API:** `https://api.audit.example.com`
- **Target Deployment Pipeline:** `platform/deploy-templates` (`/deployments/centeralize-admin-logs.yml`, verified at commit `00000000`)

---

## 1. Completed Milestones (Repository & Infrastructure)

### A. Repository & Code Readiness
- **`2ae0ee5`** — Phase 1 checkpoint of v0.1 staging readiness implementation.
- **`7c4792a`** — Isolated API vs. Consumer workload env validation (`validateApiEnv`, `validateConsumerEnv`) and finalized Phase 2 staging handoff.
- **`ce1ad08`** — Enforced root-owned (`uid === 0`) keyring contract in `distinct-uid-production` mode (`policy-attestation-access.ts`), empirically verified RabbitMQ `4.4.1` `monitoring` (`^$`/`^$`/`^$`) least privilege, and reconciled staging broker/deployment contract.
- **`d3f90c2`** — Console Persian calendar and localization updates.
- **`9301d52`** — Aligned server host bind-mount paths with DevOps (`/srv/centeralize-admin-logs/config/{read-policy.json,producer-registry.json}`, `/srv/centeralize-admin-logs/keys/{keyring.json,verifier-private.pem}`) and documented the 5-env-file GitLab CI contract.
- **`bc43e57`** — Added **PostgreSQL 16 compatibility** for runtime timeout validation (`transaction-timeout.ts`, `role-bootstrap.ts`, `main.ts`, `consumer.ts`):
  - PostgreSQL 17+ (`server_version_num >= 170000`): continues to enforce `transaction_timeout`.
  - PostgreSQL 16 (`< 170000`): `db:bootstrap` sets and `api`/`consumer` startup verifies both `statement_timeout` and `idle_in_transaction_session_timeout` (`> 0` and `<= INGEST_TRANSACTION_TIMEOUT_MS`).
  - Verified with `pnpm -C apps/api test:coverage` (`135` passed / `16` gated skipped; `2335` passed / `76` skipped; **100%** statements, lines, functions, branches), `pnpm typecheck`, and `pnpm lint`.

### B. Keycloak Staging Configuration (`https://auth.example.com`)
Confirmed with Identity/DevOps (`y.jamshidi`, 2026-12-15):
- **Realm:** `audit` (`KEYCLOAK_ISSUER_URL=https://auth.example.com/realms/audit`)
- **Public SPA Console Client & API Audience:** `audit-api-staging` (Public client, `Client authentication = OFF`, Standard Flow + PKCE `S256`, no client secret; audience mapper adds `audit-api-staging` to access token `aud`)
- **Pilot Scoped Realm Role:** `audit.pilot.read` (`KEYCLOAK_ROLE_SOURCE=realm`)
- **Redirect URIs:** `https://audit.example.com/auth/callback`, `https://audit.example.com/silent-check-sso.html`
- **Post-Logout URI:** `https://audit.example.com/`
- **Web Origin:** `https://audit.example.com`

### C. `platform/deploy-templates` Pipeline Verification (`00000000`, 2026-12-15)
Verified read-only across `deployments/centeralize-admin-logs.yml`, `compose/centeralize-admin-logs.yml`, and `scripts/apps/centeralize-admin-logs.sh`:
- Builds and pushes all 4 images (`api`, `consumer`, `verifier`, `console`) with `${CI_COMMIT_SHA}` tags to `${REGISTRY_HOST}/heidary100/audit-log`.
- Writes all 5 `.env` files (`api.env`, `console.env`, `consumer.env`, `verifier.env`, `migrate.env`) to `/srv/centeralize-admin-logs/` (`chmod 600`).
- Verifies all 4 operator host files exist and are non-empty under `/srv/centeralize-admin-logs/{config,keys}/`.
- Automatically executes one-shot Prisma migration (`centeralize-admin-logs-migrate`) and one-time volume initializers (`policy-verifier-recovery.js sequence:init --confirm` and `consumer-state-init.js --confirm`, guarded by `/srv/centeralize-admin-logs/.attestation-state-initialized`).
- Does **not** run `db:bootstrap` (remains a one-time operator step against staging PostgreSQL 16).

### D. GitLab CI/CD Variables (`heidary100/audit-log`, 2026-12-15)
Completed and verified after reload (Type: `Variable`, Scope: `All (default)`, `Protected`, non-expanded):
- [x] Added `STAGING_VITE_KEYCLOAK_URL` = `https://auth.example.com`
- [x] Added `STAGING_VITE_KEYCLOAK_REALM` = `audit`
- [x] Added `STAGING_VITE_KEYCLOAK_CLIENT_ID` = `audit-api-staging`
- [x] Updated `STAGING_CONSOLE_ENV` = `KEYCLOAK_ORIGIN=https://auth.example.com`
- Existing placeholders awaiting staging values: `STAGING_ENV`, `STAGING_CONSUMER_ENV`, `STAGING_VERIFIER_ENV`, `STAGING_MIGRATE_ENV`.
- *(Note for future production release: `PRODUCTION_VERIFIER_ENV` and `PRODUCTION_VITE_KEYCLOAK_*` are not yet created; also review "Allow merge request pipelines to access protected variables and runners" = `true` with DevOps.)*

### E. Staging RabbitMQ Verification & Hardening (`https://rmq.example.com/`, 2026-12-15)
Verified on live staging broker (`rabbit@f331bdf22feb`):
- [x] **Version:** RabbitMQ `4.4.1`, Erlang `29.2`; all 6 RabbitMQ `4.4.1` feature flags enabled; `osiris 1.13.0` active.
- [x] **Vhost:** `centeralize-admin-logs-staging` exists and is `running`.
- [x] **Accounts created:** `audit-policy-verifier` (`monitoring`), `audit-policy-manager` (`policymaker`), `audit-consumer-staging`, `audit-producer-staging`, `audit-bootstrap`.
- [x] **Verifier least-privilege tightened:** `audit-policy-verifier` on `centeralize-admin-logs-staging` updated from `.*`/`.*`/`.*` to `Configure: ^$` | `Write: ^$` | `Read: ^$` (`204`, verified on reload).
- [x] **Topology & permissions bootstrapped (`broker:bootstrap`):** `accounts=[audit-bootstrap,audit-policy-manager,audit-producer-staging,audit-consumer-staging]`, `topology=[audit.events,audit.events.ingest,audit.events.dlx,audit.events.dlq]` (quorum queues with `quorumGroupSize=1`, `at-least-once` DLX, `reject-publish`, `maxLength=100000`, `maxLengthBytes=104857600`, `deliveryLimit=20`).
- [x] **Delayed-retry policy applied (`broker:policy:apply init`):** created `audit.events.ingest.delayed-retry` (`^audit\.events\.ingest$`, priority `10`, `delayed-retry-type=failed`, `1000..30000ms`, `delivery-limit=20`).
- [x] **Policy fingerprint verified live (`verifier:fingerprint` using `audit-policy-verifier` `monitoring` + `^$`/`^$`/`^$`):**
  - `POLICY_ATTESTATION_ENVIRONMENT=staging`
  - `POLICY_ATTESTATION_BROKER_CLUSTER=audit-staging-rmq`
  - `POLICY_ATTESTATION_VHOST=centeralize-admin-logs-staging`
  - `POLICY_ATTESTATION_QUEUE=audit.events.ingest`
  - `POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT=639ac5b375b7911628f66a897088575e8c07d4474233e3c81d1650e6f966b1cb`

---

## 2. In-Progress & Remaining Steps (Exact Execution Order)

### Step 1 — Bootstrap Staging RabbitMQ Topology, Delayed-Retry Policy & Fingerprint *(Completed 2026-12-15)*
- [x] `pnpm -C apps/api broker:bootstrap` against `https://rmq.example.com` (`centeralize-admin-logs-staging`).
- [x] `pnpm -C apps/api broker:policy:apply init` (`audit.events.ingest.delayed-retry` created).
- [x] `pnpm -C apps/api verifier:fingerprint` succeeded (`639ac5b375b7911628f66a897088575e8c07d4474233e3c81d1650e6f966b1cb`).
- [ ] *(Advisory)* Verify broker-level `max_message_size = 1048576` with DevOps (not displayed in Management UI).

### Step 2 — Populate Remaining 4 Staging GitLab CI/CD Variables *(Non-Secret Fields Updated 2026-12-15)*
Confirmed internal DNS on `audit_network`: PostgreSQL at `postgresql:5432/centeralize_admin_logs`, RabbitMQ at `rabbitmq:5672` / `http://rabbitmq:15672` (vhost `centeralize-admin-logs-staging`).
- [x] `STAGING_MIGRATE_ENV`: renamed `DATABASE_URL=` → `DATABASE_MIGRATION_URL=` (`Protected`, non-expanded).
- [x] `STAGING_ENV`: removed stale `AMQP_URL`, updated `KEYCLOAK_ISSUER_URL` / `KEYCLOAK_JWKS_URI` to `/realms/audit`, set `KEYCLOAK_CLIENT_ID=audit-api-staging`, `KEYCLOAK_AUDIENCE=audit-api-staging`, `KEYCLOAK_AUDIT_READ_ROLE=audit.pilot.read`.
- [x] `STAGING_CONSUMER_ENV`: updated `AMQP_CONSUMER_URL` vhost to `rabbitmq:5672/centeralize-admin-logs-staging`, set `POLICY_ATTESTATION_T14_DECISION_REFERENCE=AUDIT-STAGING-T14-KEY-CUSTODY`, `POLICY_ATTESTATION_VHOST=centeralize-admin-logs-staging`, `POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT=639ac5b375b7911628f66a897088575e8c07d4474233e3c81d1650e6f966b1cb`.
- [x] `STAGING_VERIFIER_ENV`: set `POLICY_ATTESTATION_T14_DECISION_REFERENCE=AUDIT-STAGING-T14-KEY-CUSTODY`, `POLICY_ATTESTATION_VHOST=centeralize-admin-logs-staging`, `POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT=639ac5b375b7911628f66a897088575e8c07d4474233e3c81d1650e6f966b1cb`.
- [ ] **Remaining secret fills (owner direct in GitLab UI):**
  - `STAGING_ENV`: paste fresh `openssl rand -base64 32` into `AUDIT_CURSOR_HMAC_KEY`.
  - `STAGING_CONSUMER_ENV`: confirm real `audit-consumer-staging` password in `AMQP_CONSUMER_URL`.
  - `STAGING_VERIFIER_ENV`: paste real `audit-policy-verifier` password into `POLICY_ATTESTATION_MANAGEMENT_PASSWORD`.
- [ ] **Database role split before first API/Consumer boot:** create `audit_migrator` + `audit_app` (with PG 16 `statement_timeout = '25000ms'` and `idle_in_transaction_session_timeout = '25000ms'`) on `postgresql:5432/centeralize_admin_logs` via `db:bootstrap`, then update `STAGING_MIGRATE_ENV` (`audit_migrator`) and `STAGING_ENV` / `STAGING_CONSUMER_ENV` (`audit_app`).

### Step 3 — One-Time Staging Server Preparation
- [ ] Push latest `master` commit (`bc43e57`+, PG 16 support) and coordinate merge/branch trigger to `staging`.
- [ ] Run `pnpm -C apps/api db:bootstrap` once against staging PostgreSQL 16 (creates `audit_migrator`, `audit_app`, and sets `statement_timeout = 25000ms` + `idle_in_transaction_session_timeout = 25000ms` on `audit_app`).
- [ ] Provision the 4 host files on the staging server:
  - `/srv/centeralize-admin-logs/keys/verifier-private.pem` (`10003:10000`, `0400`)
  - `/srv/centeralize-admin-logs/keys/keyring.json` (`0:10000`, `0440` inside `0750` `0:10000` dir)
  - `/srv/centeralize-admin-logs/config/read-policy.json` (`0:0` or `10001:10000`, `0644`/`0640`) mapping `audit.pilot.read` → `["<PILOT_PRODUCER_ID>"]`
  - `/srv/centeralize-admin-logs/config/producer-registry.json` (`0:0` or `10002:10000`, `0644`/`0640`, `"developmentOnly": false`, `audit-producer-staging`)

### Step 4 — First Staging Deploy & 13 Acceptance Smoke Tests
- [ ] Deploy to `staging` via `platform/deploy-templates` (runs `migrate`, one-time `sequence:init` + `consumer-state-init.js`, starts all 4 containers, and verifies all 4 healthchecks).
- [ ] Execute all 13 post-deployment smoke tests ([`README.md` §I](../../README.md#i-post-deployment-acceptance-tests)) while keeping `AUDIT_MIRROR_ENABLED=false` on the pilot producer.
- [ ] Obtain explicit owner sign-off before enabling `AUDIT_MIRROR_ENABLED=true`.
