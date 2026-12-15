# DevOps Deployment Handoff — Phase 2

**Status:** implementation/handoff only. No Compose change, staging or
production deployment, image publication or owner acceptance is claimed.
`T14` and the production-ingestion blockers remain open.

This document consolidates the runtime and console contracts. Detailed
component notes remain in
[phase2-runtime-handoff-2026-12-13.md](../reviews/phase2-runtime-handoff-2026-12-13.md)
and [console-production-handoff.md](../console-production-handoff.md).
The root staging/production Compose contract is
[`docker-compose.production.yml`](../../docker-compose.production.yml).

## Image contract

| Service | Docker target/file | Runtime command | Numeric identity | Internal port | Health |
| --- | --- | --- | --- | --- | --- |
| API | `apps/api/Dockerfile.production` target `api` | `node apps/api/dist/main.js` | `10001:10000` | `3100` (`HOST=0.0.0.0`) | `/health/live`, `/health/ready`, `/metrics` |
| Consumer | same file target `consumer` | `node apps/api/dist-runtime/scripts/consumer.js` | `10002:10000` | `3101` metrics/health; no public port | `/health/live`, `/health/ready`, `/metrics` |
| Verifier | same file target `verifier` | `node apps/api/dist-runtime/scripts/policy-verifier.js` | `10003:10000` | `3102` loopback health only; **do not publish** | `/health/live`, `/health/ready`, `/metrics` |
| Console | `apps/console/Dockerfile.production` | `node server.mjs` | `10004:10000` | `8080` (`HOST=0.0.0.0`) | `/health/live`, `/health/ready` proxied to API |

All four run non-root. Build from the repository root:

```bash
docker build --target api      -f apps/api/Dockerfile.production -t audit-api-prod .
docker build --target consumer -f apps/api/Dockerfile.production -t audit-consumer-prod .
docker build --target verifier -f apps/api/Dockerfile.production -t audit-verifier-prod .
docker build -f apps/console/Dockerfile.production \
  --build-arg VITE_KEYCLOAK_URL=https://<operator-keycloak-origin> \
  --build-arg VITE_KEYCLOAK_REALM=<operator-realm> \
  --build-arg VITE_KEYCLOAK_CLIENT_ID=<operator-console-client> \
  --build-arg VITE_API_BASE_URL= \
  --build-arg VITE_AUTH_DISABLED=false \
  -t audit-console-prod .
```

Image registry/tagging is DevOps-owned. Use immutable digests for release
reproducibility; do not publish `latest` as the only tag.

## Configuration

No real values belong in this repository. Use the runtime `.env`/`.env.operator`
split or an external secret manager; never bake secrets into images.

- **API/consumer/console public configuration:** broker/API URLs, queue/vhost,
  `DEPLOYMENT_ENVIRONMENT` (`staging` or `production`), `AMQP_CONSUMER_USER`,
  `AUDIT_READ_SCOPE=scoped`, `AUDIT_READ_POLICY_FILE`, OIDC public URL/realm/client,
  metrics bind, console `API_UPSTREAM` and `KEYCLOAK_ORIGIN`.
- **Verifier-only secrets:** Ed25519 private key, read-only RabbitMQ management
  credential, sequence/lock paths.
- **Consumer-only state:** public keyring path, challenge/attestation paths,
  consumer acceptance-state path, expected binding/fingerprint, replica ID.
- **Never in the consumer:** private key, verifier sequence/lock, management
  credential, operator audit file.
- **Console build args:** only public OIDC/API values (`VITE_*`); no client secret/token.
- **Console runtime (`console.env`):** `API_UPSTREAM`, `KEYCLOAK_ORIGIN`, `PORT`, `HOST`.
- **GitLab CI env-file mapping (`platform/deploy-templates`):** protected, environment-scoped CI variables map to per-workload runtime env files (`STAGING_ENV`/`PRODUCTION_ENV` → `api.env`, `STAGING_CONSUMER_ENV`/`PRODUCTION_CONSUMER_ENV` → `consumer.env`, `STAGING_VERIFIER_ENV`/`PRODUCTION_VERIFIER_ENV` → `verifier.env`, `STAGING_CONSOLE_ENV`/`PRODUCTION_CONSOLE_ENV` → `console.env`, `STAGING_MIGRATE_ENV`/`PRODUCTION_MIGRATE_ENV` → `migrate.env` with `DATABASE_MIGRATION_URL` as `audit_migrator`).

The full environment inventory is in the two component handoff documents. The
verifier also needs the read-only probe policy settings (`MANAGED_*`,
`DELAYED_RETRY_*`, `DELIVERY_LIMIT`, DLX/DLQ names, queue bounds, ownership
allowlist). Production startup refuses same-uid mode and requires a recorded
`T14` decision reference; the reference is an operator assertion, not a
substitute for the owner decision.

## OS identities and filesystem contract

| Path | Owner:group | Mode | Purpose |
| --- | --- | --- | --- |
| `/var/lib/audit/challenges` | consumer `10002:10000` | `2770` | consumer writes; verifier reads/removes |
| `/var/lib/audit/attestations` | verifier `10003:10000` | `2750` | verifier writes; consumer group-reads |
| `/var/lib/audit/consumer` | consumer `10002:10000` | `0700` | `lastAcceptedSequence` (`0600` file) |
| `/var/lib/audit/verifier` | verifier `10003:10000` | `0700` | durable sequence + exclusive lock |
| `/var/lib/audit/keys` | root:root (`0:0`) or `0:10000` | `0755` / `0750` | host `/srv/centeralize-admin-logs/keys`; operator-mounted public keyring parent (must not be group/world writable) |
| `/var/lib/audit/verifier/private.pem` | verifier `10003:10000` | `0400`/`0600` | host `/srv/centeralize-admin-logs/keys/verifier-private.pem`; Ed25519 private key (verifier-only parent/mount) |
| `/var/lib/audit/keys/keyring.json` | root (`0:10000` or `0:0`) | `0640`/`0440`/`0644`/`0444` | host `/srv/centeralize-admin-logs/keys/keyring.json`; public keyring root-owned in distinct-UID mode (UID `10002`/`10003` and `0400`/`0600` refused); mounted `:ro` |
| `/etc/audit/read-policy.json` | `0:0` or `10001:10000` | `0644`/`0640` | host `/srv/centeralize-admin-logs/config/read-policy.json`; API-only scoped read policy mounted `:ro` |
| `/etc/audit/producer-registry.json` | `0:0` or `10002:10000` | `0644`/`0640` | host `/srv/centeralize-admin-logs/config/producer-registry.json`; Consumer-only producer registry mounted `:ro` |

An operator-provisioned mount must preserve these owners/modes. Startup fails
closed on any mismatch. Distinct UIDs are mandatory in production; same-uid mode
is development-only and refused in production. The external same-uid
double-replacement lock residual remains documented and is not a production
guarantee.

Limitation: the distinct-UID contract is enforced by the configured UID/mode/
file-owner checks plus the image `USER` directive. In distinct-UID mode it does
not compare the process's actual uid (`process.getuid()` only populates the
explicit same-UID development mode), and cross-UID adversarial access is not
exercised in unit tests.

## Verifier, broker and policy

- The verifier is a dedicated process; it loads the private key and the
  read-only management credential, runs the Phase 1 loop, and never mutates
  policy/topology.
- The probe uses the existing read-only management snapshot and effective-policy
  verification. The expected binding/fingerprint must be generated by
  `pnpm -C apps/api verifier:fingerprint` and placed in the consumer/verifier
  configuration. The helper needs only the expected environment/cluster,
  optional vhost/queue and the read-only management credential, so it can run
  before the verifier-only key, keyring, identity and control paths exist.
- RabbitMQ management credential: dedicated, read-only for policy verification,
  operator-only; never in consumer/API/console.
- Broker/vhost/queue and DLX/DLQ names are operator configuration; do not use
  the development administrator account in production.
- Sequence init: `pnpm -C apps/api verifier:sequence:init --confirm` (refuses an
  existing sequence). Stale lock recovery:
  `pnpm -C apps/api verifier:lock:recover --confirm` (checks the recorded PID;
  never removes a live lock).
- Consumer acceptance state must be initialized explicitly with
  `pnpm -C apps/api consumer:state:init --confirm` (optional initial sequence
  positional or `--initial <n>`); it refuses an existing file. A missing/corrupt
  state fails closed. No silent sequence reset.

## PostgreSQL, Keycloak and network

- PostgreSQL: API/consumer use `audit_app` (INSERT/SELECT); migrations use the
  migrator role; no DDL/archiver grants in this phase. Migrations are a
  deployment step; do not run destructive migrations without review.
- Keycloak: production OIDC URL/realm/client remain O7/operations-owned; the
  console build rejects development realm/client/placeholders, and the API
  rejects insecure production configuration. No real realm values are in the
  repository.
- Network: API/consumer/verifier bind only the intended interfaces. Do not
  publish verifier port 3102. Restrict `/metrics` to the monitoring network;
  API `/metrics` and consumer metrics must not be publicly reachable. The
  console proxies `/v1` and `/health` only; TLS termination/trusted proxy is
  DevOps-owned.
- Metrics: `audit_policy_attestation_total{result=success|failure|timeout|error}`
  and `audit_policy_verifier_ready` are bounded; no secrets/PII labels.

## Startup dependencies, health and restart

- **API** starts independently; readiness covers its configuration and database.
- **Verifier** requires the private key, protected directories, initialized
  sequence, free lock and read-only management access. It starts the loop and
  health listener; a health-start failure stops the loop.
- **Consumer** requires the verifier, public keyring, transport directories,
  initialized acceptance state and database. It runs the single authoritative
  attestation gate before any AMQP consumption; readiness requires gate success
  + initialization + database. No bypass exists.
- **Local development Compose (`infra/docker-compose.yml`).** As of AUDIT-REF v0.1,
  `infra/docker-compose.yml` wires the `verifier` workload and separated
  attestation volumes for local development testing (`consumer` `depends_on`
  `verifier: service_healthy`). Both verifier and consumer still require
  operator-initialized keys, fingerprint, sequence, and acceptance state before
  consuming messages; no gate bypass exists.
- **Console** starts the static server; `/health/*` proxies to the API. The
  console has no database/broker credential.
- Restart: consumer re-gates with a fresh challenge; verifier retains its
  durable sequence and lock; a crashed verifier leaves a lock requiring the
  explicit recovery command. Do not delete control directories or sequence
  state during restart.

## Staging smoke tests and rollback

Use synthetic data only; no real production producer. Run the checklist in
[staging-readiness.md](staging-readiness.md). Minimum smoke:

1. Keycloak login and API authentication.
2. Persian default/RTL, switch to English/LTR, logout/session expiry.
3. Verifier healthy; consumer starts after a fresh success attestation.
4. Ingest a synthetic event; verify Postgres persistence, duplicate behavior,
   search/filter, batch lookup and health vs ingestion readiness.
5. Poison/DLQ behavior only in the disposable/integration environment.
6. Metrics scrape on the restricted network; no public metrics.
7. Consumer restart re-gates; verifier sequence advances; no replay.

Rollback: redeploy the prior image/config and preserve control directories,
sequence and database; do not delete volumes/state. A failed gate means the
consumer does not start; restore the verifier/config rather than bypassing.

## Unresolved DevOps questions / blockers

1. The included `platform/deploy-templates` template content and stage merging
   could not be inspected without GitLab credentials; pin the moving `main` ref
   to an immutable commit/tag.
2. Docker-in-Docker runner availability/capability for the `image-build` job.
3. Isolated PostgreSQL/RabbitMQ/Keycloak CI service provisioning and variables
   for the integration suite (persistent services are forbidden).
4. Compose/service wiring for the verifier, consumer command, UIDs/GIDs,
   mounts and network policy.
5. Image registry, immutable tagging, signing/scanning and pull credentials.
6. Real OIDC values (O7), `KEYCLOAK_ORIGIN`, `API_UPSTREAM`, TLS/gateway.
7. OS ACL/provisioning ownership for distinct verifier/consumer identities.
8. `T14` signing-key owner/custody/rotation/revocation/recovery and the staging
   non-production key custodian.
9. Full audit: 22 high dev-tool advisories (`tar`, `minimatch`, `effect`);
   production-only audit is clean. Do not suppress; update or owner-accept.
10. Continuous post-startup drift enforcement is not implemented; startup-only
    enforcement is documented.
