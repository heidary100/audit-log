# Local infrastructure (Docker Compose)

Isolated development infrastructure for the Admin Audit Logging Service: one
PostgreSQL and one RabbitMQ, on their own Docker network with project-owned
named volumes. Nothing here is shared with the unrelated unrelated local
containers (`other-postgres`, `other-redis`, `other-api`, …); those containers
must never be stopped, reused or modified.

## Services and ports

All ports bind to **loopback only** (`127.0.0.1`).

| Service   | Image                       | Host port | Container port | Healthcheck                                   |
|-----------|-----------------------------|-----------|----------------|-----------------------------------------------|
| postgres  | `postgres:18.7`             | `5433`    | `5432`         | `pg_isready`                                  |
| rabbitmq  | `rabbitmq:4.4.1-management` | `5672`    | `5672` (AMQP)  | `rabbitmq-diagnostics -q ping`                |
|           |                             | `15672`   | `15672` (mgmt) |                                               |
| keycloak  | `quay.io/keycloak/keycloak:26.4.7` (index digest pinned) | `8180` | `8080` | discovery endpoint check |

## Development-only Keycloak (O7/C-13)

`infra/keycloak/audit-dev-realm.json` is a checked-in **development-only**
realm fixture: realm `audit-dev`, public API client `audit-service` with an
audience mapper, public browser client `audit-console`, realm role
`audit.read`, and synthetic users `audit-reader` (role) and `audit-no-role`
(no role). Passwords are clearly fake and must never be reused. The service is
imported on start (`--import-realm`) and is reachable only on
`127.0.0.1:8180`:

```bash
docker compose -f infra/docker-compose.yml up -d keycloak
curl -sS http://127.0.0.1:8180/realms/audit-dev/.well-known/openid-configuration
curl -sS -X POST http://127.0.0.1:8180/realms/audit-dev/protocol/openid-connect/token \
  -H 'content-type: application/x-www-form-urlencoded' \
  --data 'grant_type=password&client_id=audit-service&username=audit-reader&password=audit-reader-dev-password'
```

### Browser console client (`audit-console`)

The realm also defines the development-only public browser client
`audit-console` for the console at **`http://127.0.0.1:5174`** (`localhost` is
not registered):

| Setting | Exact development value |
|---|---|
| Flow | Authorization Code with PKCE `S256`; no client secret |
| Public client | `publicClient: true`, `bearerOnly: false` |
| Implicit / direct grants / service account | all disabled |
| Valid redirect URIs | `http://127.0.0.1:5174/auth/callback`, `http://127.0.0.1:5174/silent-check-sso.html` |
| Web origin | `http://127.0.0.1:5174` |
| Post-logout redirect | `http://127.0.0.1:5174/` (separate post-logout list, no wildcard) |
| Default scopes | `profile`, `roles`, `basic`, `web-origins`, `acr`; no `offline_access` |
| Audience | `audit-service` access-token audience mapper |

The `audit-service` client and synthetic users are unchanged. Keycloak's
`--import-realm` only imports a realm that does not exist, so apply the client
idempotently to the running development realm:

```bash
# from the repository root; create if absent, update if present, then verify
node infra/keycloak/apply-audit-console-client.mjs
```

The script reads the single client definition from the realm fixture (no
duplicate copy), uses `docker exec audit-keycloak /opt/keycloak/bin/kcadm.sh`,
preserves protocol-mapper ids across updates, and never prints credentials.
Re-running it is a no-op apart from the idempotent update. It never deletes
data or volumes.

A fresh import can be checked without restarting the running container, without
publishing a port and without creating a volume (the container filesystem is
discarded):

```bash
docker run --rm --network none \
  -v "$PWD/infra/keycloak/audit-dev-realm.json:/tmp/realm.json:ro" \
  --entrypoint /bin/bash \
  quay.io/keycloak/keycloak:26.4.7@sha256:9409c59bdfb65dbffa20b11e6f18b8abb9281d480c7ca402f51ed3d5977e6007 \
  -lc '/opt/keycloak/bin/kc.sh import --file /tmp/realm.json'
```

Discovery and token endpoints are CORS-readable for the registered console
origin (development only):

```bash
curl -sS -D - -o /dev/null -H 'Origin: http://127.0.0.1:5174' \
  http://127.0.0.1:8180/realms/audit-dev/.well-known/openid-configuration \
  | grep -i access-control
```

The console uses same-origin `/v1` and `/health` paths in development; the Vite
dev server proxies them to `127.0.0.1:3100`. Do not add backend CORS for the
console. The development realm/client/role values are development fixtures
only and are not an O7 decision.

The bootstrap administrator comes from the operator environment
(`KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME` / `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD`),
not the runtime schema.

PostgreSQL 18.7 provides `transaction_timeout`, which the visibility horizon
in `docs/api.md` §4 depends on. RabbitMQ 4.4.1 (≥ 4.3 required) provides the
quorum-queue `nack` semantics in `docs/messaging.md` §6. The management UI is
for local inspection only.

## Credentials: runtime vs operator/test

The environment is deliberately split:

- **`.env`** (from `.env.example`) is the runtime consumer environment. Its
  `DATABASE_URL` authenticates as exactly `audit_app` and its
  `AMQP_CONSUMER_URL` as exactly `audit-consumer-dev`. It contains no
  administrator, bootstrap, producer or migration credential.
- **`.env.operator`** (from `.env.operator.example`) is the operator/test
  environment: Compose database bootstrap (`POSTGRES_USER`,
  `POSTGRES_PASSWORD`, `POSTGRES_DB`), the RabbitMQ administrator, the
  migration role (`DATABASE_MIGRATION_URL`), broker bootstrap
  (`AMQP_BOOTSTRAP_URL`, `RABBITMQ_MANAGEMENT_URL`) and the synthetic producer
  (`AMQP_PRODUCER_URL`). The runtime schema does not declare or read these.

```bash
# from the repository root
cp .env.example .env
cp .env.operator.example .env.operator   # optional for plain `up`
```

Compose falls back to the inline development-only defaults (`audit` /
`audit_dev_password` / `audit_logs`) when the operator variables are unset.
Pass the operator file explicitly when you want those values used:

```bash
docker compose --env-file .env.operator -f infra/docker-compose.yml up -d
```

The least-privilege `audit_app` runtime role and `audit_migrator` migration
role are created by the M2 operator-only role bootstrap (not by an init
script, so an existing volume is handled too). The application never receives
the migration or bootstrap principal.

## Running

```bash
# from the repository root
docker compose -f infra/docker-compose.yml up -d
docker compose -f infra/docker-compose.yml ps          # both services healthy
docker compose -f infra/docker-compose.yml logs -f     # follow logs
```

## Stopping

```bash
docker compose -f infra/docker-compose.yml down        # stop; keeps volumes
```

## Resetting (DANGER)

```bash
docker compose -f infra/docker-compose.yml down -v
```

> **`down -v` permanently deletes the named volumes
> `audit-infra_audit-postgres-data` and `audit-infra_audit-rabbitmq-data`
> (declared in the Compose file as `audit-postgres-data` /
> `audit-rabbitmq-data`; Docker prefixes them with the project name
> `audit-infra`). It requires the repository owner's explicit approval and
> must never be run against shared or production infrastructure.** During
> Phase 2/3 verification it is **not** allowed to delete volumes.

## Broker message-size bound

`infra/rabbitmq.conf` sets `max_message_size = 1048576` (1 MiB) and is mounted
read-only at `/etc/rabbitmq/rabbitmq.conf`. This is a **broker-level** setting
(owner decision C-06), not a per-queue or per-vhost setting. The application
event limit stays 65,536 bytes:

- exactly 65,536 bytes passes the application limit;
- 65,537 bytes is delivered and rejected by application validation as
  `PAYLOAD_TOO_LARGE`;
- above 1,048,576 bytes is refused by the broker before consumer delivery;
- the 64 KiB–1 MiB interval is delivered, buffered within the 1 MiB bound and
  rejected by the service, so it is not pre-delivery enforced.

Changing `max_message_size` is an operator action; the runtime consumer never
declares, alters or deletes topology.

A hard rejection-storage budget is also an operator stop. The consumer cancels
consumption, requeues in-flight messages and remains paused; it never deletes
rows, raises the budget or auto-resumes. After the documented capacity review,
raise `REJECTION_STORE_MAX_ROWS` / `REJECTION_STORE_MAX_BYTES` and restart the
consumer. Startup refuses if the seeded budget is still hard-paused. The byte
budget is the cumulative original raw rejected-body bytes (`bodySize`), not
physical database bytes; duplicates increment neither row nor byte counters.
A temporary write-rate limit resumes automatically after refill.

## M2 development runbook (ingestion slice)

Run from the repository root. Operator values come from `.env.operator` (the
bootstrap/producer scripts load it before `.env`); runtime values come from
`.env`. Compose receives the operator file explicitly.

```bash
# 0. One-time local files (never commit real secrets)
cp .env.example .env
cp .env.operator.example .env.operator

# 1. Start the project-only infrastructure (PostgreSQL 5433, RabbitMQ 5672/15672)
docker compose --env-file .env.operator -f infra/docker-compose.yml up -d

# 2. Create/update audit_migrator and audit_app (idempotent)
pnpm -C apps/api db:bootstrap

# 3. Apply the additive migration as audit_migrator and inspect status
pnpm -C apps/api db:migrate
pnpm -C apps/api db:status

# 4. Provision broker accounts, permissions and topology (idempotent)
#    This runs the operator-only management verifier (exchange/queue
#    properties, arguments, DLX/DLQ and bindings). Do not proceed to step 5
#    if it reports a mismatch; repair explicitly.
pnpm -C apps/api broker:bootstrap

# 5. Start the ingestion consumer (and its development metrics endpoint)
pnpm -C apps/api consumer:start
# in another terminal (consumer metrics endpoint; the API also serves /metrics)
curl -s http://127.0.0.1:3101/metrics | grep -E 'audit_ingest|audit_rejection'
# Prometheus alert rules (no pager integration):
#   infra/prometheus/audit-alerts.yml

# 6. Publish the synthetic fixture as audit-producer-dev only
pnpm -C apps/api producer:send

# 7. Inspect the stored event
docker exec audit-postgres psql -U audit -d audit_logs \
  -c 'SELECT "eventId", "producerId", "receivedAt", "redactedPaths" FROM audit_events ORDER BY id DESC LIMIT 5;'
```

`max_message_size = 1048576` is applied by recreating only the project
RabbitMQ service after a configuration change:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d rabbitmq
pnpm -C apps/api broker:bootstrap   # re-provision after a container recreate
docker exec audit-rabbitmq rabbitmq-diagnostics -q environment | grep max_message
```

Do not delete volumes, databases or queues to recover. A topology mismatch is
an explicit operator/administrator repair. Broker restart (not recreate) keeps
the quorum backlog; `docker stop/start audit-rabbitmq` is the outage-test path.
Integration tests run against the live project services:

```bash
pnpm -C apps/api test:integration
```

## Notes

- The compose file defines no `host` networking and no privileged containers.
- The API application (port 3100) and the Vite console dev server
  (`127.0.0.1:5174`) run on the host, not in this file. The console reaches the
  API only through same-origin `/v1` and `/health` proxies; there is no
  backend CORS.
- The standard console build sets `VITE_BUILD_TARGET=production`; a build
  without that target fails closed. Production configuration rejects the
  development realm/client, placeholders, loopback/non-HTTPS Keycloak URLs and
  the bypass flag.
- Infra-dependent tests (compose up, DB-backed Prisma smoke test) are
  **local-only**; CI runs no Docker.
