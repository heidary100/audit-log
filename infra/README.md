# Local infrastructure (Docker Compose)

Isolated development infrastructure for the Admin Audit Logging Service: one
PostgreSQL, one RabbitMQ and one Keycloak, on their own Docker network with
project-owned named volumes. Nothing here is shared with the unrelated External
System containers (`other-postgres`, `other-redis`, `other-api`, …); those
containers must never be stopped, reused or modified.

## Services and ports

All ports bind to **loopback only** (`127.0.0.1`).

| Service   | Image                       | Host port | Container port | Healthcheck                                   |
|-----------|-----------------------------|-----------|----------------|-----------------------------------------------|
| postgres  | `postgres:18.7`             | `5433`    | `5432`         | `pg_isready`                                  |
| rabbitmq  | `rabbitmq:4.4.1-management` | `5672`    | `5672` (AMQP)  | `rabbitmq-diagnostics -q ping`                |
|           |                             | `15672`   | `15672` (mgmt) |                                               |
| keycloak  | `quay.io/keycloak/keycloak:26.4.7` (index digest pinned) | `8180` | `8080` | discovery endpoint check |
| api       | `audit-api-dev:<git-sha>`   | `3100`    | `3100`         | `/health/ready`                               |
| consumer  | `audit-api-dev:<git-sha>`   | `3101`    | `3101`         | `/health/live`                                |
| console   | `audit-console-dev:<git-sha>` | `5174`  | `5174`         | `/`                                           |
| prometheus| `quay.io/prometheus/prometheus:v3.5.0` (digest pinned) | `9090` | `9090` | `promtool check ready` |
| grafana   | `audit-grafana-dev:<git-sha>` | `3001`  | `3000`         | `/api/health`                                 |

Keycloak realm state is persisted in the project-owned
`audit-infra_keycloak-data` volume mounted at `/opt/keycloak/data` (the D1
migration). The read-only realm fixture remains a nested bind mount at
`/opt/keycloak/data/import/audit-dev-realm.json`; do not remove the data
volume or treat the realm fixture as live data. Because the volume was
pre-created for the one-time D1 migration, Compose may warn that it was not
created by Docker Compose; the explicit `name:` makes Compose use the existing
volume. On a fresh environment Compose creates it normally.

## API/console development source mounts

`infra/docker-compose.yml` mounts granular API source paths
(`apps/api/src/<module>` directories plus `app.module.ts`/`main.ts`) and
intentionally leaves `apps/api/src/generated` unmounted. The Prisma client is
generated into the API image at build time, so it remains available under these
mounts: a clean checkout does not need a host-side `prisma generate`. Changing
the Prisma schema or generator still requires rebuilding the API image. The
console mounts only its `src`, `public`, `index.html`, Vite and TypeScript
config files. No repository-root, `/app` or `node_modules` mount is used.

## Development-only Keycloak (O7/C-13)

`infra/keycloak/audit-dev-realm.json` is a checked-in **development-only**
realm fixture: realm `audit-dev`, public API client `audit-service` with an
audience mapper, public browser client `audit-console`, realm role
`audit.read`, and synthetic users `audit-reader` (role) and `audit-no-role`
(no role). Passwords are clearly fake and must never be reused. The service is
imported on start (`--import-realm`) and is reachable only on
`127.0.0.1:8180`:

```bash
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d keycloak
curl -sS http://127.0.0.1:8180/realms/audit-dev/.well-known/openid-configuration
curl -sS -X POST http://127.0.0.1:8180/realms/audit-dev/protocol/openid-connect/token \
  -H 'content-type: application/x-www-form-urlencoded' \
  --data 'grant_type=password&client_id=audit-service&username=audit-reader&password=audit-reader-dev-password'
```

### Browser console client (`audit-console`)

The realm also defines the development-only public browser client
`audit-console` for the console at **`http://127.0.0.1:5174`** (`localhost` is
not registered; the development console redirects the Vite-printed `localhost`
URL to this canonical origin before auth initializes):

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
`--import-realm` only imports a realm that does not exist, so apply the
`audit-console` client idempotently to the running development realm with the
approved D2 Admin REST one-shot:

```bash
# from the repository root; requires .env.operator with the dedicated
# KEYCLOAK_CONFIG_ADMIN_* credentials and live owner approval
pnpm -C apps/api keycloak:config
```

See [`keycloak/README.md`](keycloak/README.md) for the complete precondition,
verification and rollback contract. The one-shot reads the single client
definition from the realm fixture (no duplicate copy), requires a dedicated
`audit-dev` user with the narrow realm-management `manage-clients` role (never
the master bootstrap administrator or `realm-admin`), updates the existing
client in place, preserves protocol-mapper ids and verifies the complete
fixture plus a no-op second run. Live execution against the running
`audit-keycloak` realm is owner-gated and is not performed by this
documentation.

The historical host helper `infra/keycloak/apply-audit-console-client.mjs`
(which uses `docker exec`) is **not** an approved M5.0 alternate path and must
not be used for this configuration.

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
not the runtime schema. Both variables are mandatory for Compose
(`${VAR:?...}` interpolation); there is no inline development fallback, so the
`keycloak` service refuses to start — and `docker compose config` fails — when
either value is absent.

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
# from the repository root; create both files private
umask 077
cp .env.example .env
cp .env.operator.example .env.operator
chmod 600 .env .env.operator
```

`.env.operator` is a Compose interpolation source for the operator-only
one-shot operations and for the Grafana service. It is not mounted wholesale
into any container. The API/consumer receive only `.env`; the console receives
browser-facing values only. The Grafana service receives exactly
`GF_SECURITY_ADMIN_USER` / `GF_SECURITY_ADMIN_PASSWORD`, mapped by Compose from
`GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD`; missing values fail Compose
interpolation. The one-shot database/broker/Keycloak initialization services
remain outstanding (task 6.1); the fresh-environment procedure below uses the
idempotent host commands. PostgreSQL and RabbitMQ keep
inline development-only defaults (`audit` / `audit_dev_password` /
`audit_logs`), so those services still start without operator values. The
Keycloak bootstrap administrator is mandatory from `.env.operator` with no
inline fallback; a missing value fails closed at interpolation time.

Compose now interpolates **both** runtime and operator values: the runtime
`COMPOSE_DATABASE_URL` / `COMPOSE_AMQP_CONSUMER_URL` overrides (same runtime
credentials, service-DNS hosts) plus the Keycloak bootstrap administrator are
required, so pass the runtime file first and the operator file second (later
files override earlier shared keys). The API and consumer load only the
optional repository-root `../.env` through `env_file` (`required: false`) and
receive their internal service-DNS URLs and bind hosts through `environment`;
they never receive `.env.operator`. The console receives browser-facing values
only and has no `env_file`. `--env-file` supplies Compose interpolation values
only; a service `env_file:`/`environment:` block is what a container actually
receives.

```bash
# from the repository root: runtime first, operator second (operator wins shared keys)
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml config --quiet
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d
```

`NODE_ENV`, `DB_BOOTSTRAP_CREATEDB` and `INGEST_TRANSACTION_TIMEOUT_MS` are
shared runtime/operator settings, not operator credentials; they intentionally
appear in both examples and must stay identical in both local files (the
operator file wins Compose interpolation for them). The real local `AUDIT_CURSOR_HMAC_KEY` is a runtime
secret: generate it into `.env` as described in
[`docs/development.md` §4.2](../docs/development.md#42-cursor-signing-and-local-key-handling)
without printing it, and never put it in `.env.operator`. The legacy combined
`apps/api/.env` is ignored by the API, consumer, Prisma and operator loaders.

The least-privilege `audit_app` runtime role and `audit_migrator` migration
role are created by the M2 operator-only role bootstrap (not by an init
script, so an existing volume is handled too). The application never receives
the migration or bootstrap principal.

## M5.2 MVP start and demonstration

Prerequisites: Docker with Compose v2, Node.js 24, and pnpm 12.17.0. The
repository-root `.env` is the runtime file; `.env.operator` is the operator
interpolation file. Both are gitignored and must remain mode `0600`. Never
print their values. The Grafana service receives only the two
`GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` values, mapped by Compose to
`GF_SECURITY_ADMIN_USER` / `GF_SECURITY_ADMIN_PASSWORD`; the file is not mounted
wholesale into any container.

### A. Existing environment (this workspace)

Use this path when the project volumes already contain the synthetic
development data. Do **not** recreate `.env` or `.env.operator`, rerun
`db:bootstrap`, `db:migrate` or `broker:bootstrap`, or repeat the Keycloak
client provisioning against the populated environment. Those are fresh-volume
or one-time operations.

```bash
# from the repository root; start only the infrastructure if it is stopped
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d postgres rabbitmq keycloak

# resume the application services; the preserved rejection store needs the
# explicit development capacity override. Do not use --force-recreate here.
CONSUMER_REJECTION_STORE_MAX_ROWS=5000 \
  docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml \
  up -d --no-deps api consumer console prometheus grafana
```

If only Grafana's service definition changed, `up -d --no-deps grafana` is
enough; it recreates only Grafana and keeps `audit-infra_grafana-data`. The
consumer override is required for this preserved database because the
rejection store contains more than the default 1,000 rows; the default remains
1,000. Never delete rejection evidence to make the consumer start.

### B. Fresh environment only

Use this path only when the project volumes are new or intentionally disposable.
It creates the environment files, initializes the database/broker and imports
the Keycloak realm. It is not a resume procedure.

```bash
umask 077
cp .env.example .env
cp .env.operator.example .env.operator
chmod 600 .env .env.operator
pnpm install --frozen-lockfile
# Generate AUDIT_CURSOR_HMAC_KEY in .env as documented in docs/development.md §4.2.

docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d postgres rabbitmq keycloak

pnpm -C apps/api db:bootstrap
pnpm -C apps/api db:status
pnpm -C apps/api db:migrate        # applies only pending additive migrations
pnpm -C apps/api broker:bootstrap
pnpm -C apps/api keycloak:config   # operator approval required for the existing realm

docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml build api console grafana
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml pull prometheus
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml \
  up -d --no-deps api consumer console prometheus grafana
```

The fresh consumer starts with the default 1,000-row rejection budget. Do not
apply the preserved-environment override unless the database already contains
more than 1,000 rejection rows.

### C. Grafana administrator credential

Compose interpolates `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` from
`.env.operator` and passes only the supported
`GF_SECURITY_ADMIN_USER` / `GF_SECURITY_ADMIN_PASSWORD` values to Grafana.
Missing or empty values fail `docker compose config`; the API, consumer and
console never receive them. Do not add `.env.operator` as a Grafana `env_file`.
Do not print or commit the values.

The initial Grafana database was created before this mapping existed. Changing
the environment does **not** reset an already persisted administrator password;
it only affects first-start administrator initialization. For a deliberate
owner-approved reset of this existing database:

```bash
# Owner approval required. Stop Grafana and back up the complete data directory
# first; verify SQLite integrity and the administrator user ID before resetting.
docker run --rm -i --entrypoint /usr/share/grafana/bin/grafana \
  -v audit-infra_grafana-data:/var/lib/grafana \
  -e GF_PATHS_DATA=/var/lib/grafana -e GF_PATHS_HOME=/usr/share/grafana \
  audit-grafana-dev:ffdd73c7f9b2 \
  cli admin reset-admin-password --password-from-stdin --user-id <verified-id>
```

Feed the operator-supplied password through stdin; never put it in argv, a
file, or a log. The reset preserves users, dashboards and datasources. Do not
edit `grafana.db` directly or delete the volume.

### D. Verify health and open the demonstration

```bash
curl -fsS http://127.0.0.1:3100/health/ready          # API
curl -fsS http://127.0.0.1:3101/health/live           # consumer
curl -fsS http://127.0.0.1:5174/ | head                # console
curl -fsS http://127.0.0.1:9090/-/ready                # Prometheus
curl -fsS http://127.0.0.1:3001/api/health             # Grafana
```

Browser URLs:

```text
Console:    http://127.0.0.1:5174/
Keycloak:   http://127.0.0.1:8180/ (realm audit-dev)
API:        http://127.0.0.1:3100/v1
Prometheus: http://127.0.0.1:9090/
Grafana:    http://127.0.0.1:3001/
```

Sign in to the console with the checked-in synthetic `audit-reader` fixture;
the synthetic password is defined in
`infra/keycloak/audit-dev-realm.json` and is not repeated here. The console
uses the real `audit-console` Keycloak client and real bearer-token API calls.

### E. Verified demonstration scenario

Use the existing synthetic data; do not seed duplicate events for the demo.

```text
Request ID: m5.2-demo-20261210T112045Z
Expected:   12 audit events, all sharing this request ID.
Batch ID:   3bd4a18b-2ea0-4382-8db5-ff0adf2a60f3
Expected:   COMPLETE batch, overall PARTIAL, 4 items: 3 success, 1 failure
            (failure error USER_ALREADY_EXISTS), 0 missing.
Failed item: 03f76b30-3b72-45be-a0ad-a67ef936d1f0 (sequence 2).
```

In the console:

1. Filter by the request ID; verify 12 rows.
2. Open the failed bulk item; verify the failure outcome and error code.
3. Follow the batch link; verify 4 declared/observed items, 3 succeeded,
   1 failed, and no integrity issues.
4. Use Next/Back cursor pagination and confirm the page changes without losing
   the filter.

In Grafana, sign in with the operator-configured administrator and open
**Audit Development Overview** (UID `audit-dev-overview`); the Prometheus
datasource must be healthy. Do not place the password in a URL or log.

### F. Publish additional synthetic events (optional)

Use the supported producer path; never insert events directly into PostgreSQL.

```bash
node -e 'const fs=require("fs"),c=require("crypto");const e=JSON.parse(fs.readFileSync("apps/api/test/support/fixtures/valid-event.json","utf8"));e.eventId=c.randomUUID();e.occurredAt=new Date().toISOString();fs.writeFileSync("/tmp/audit-demo-event.json",JSON.stringify(e,null,2));'
pnpm -C apps/api producer:send /tmp/audit-demo-event.json
```

Optional realistic fixture matrix:

```bash
pnpm -C apps/console fixtures:publish -- all --wait
pnpm -C apps/console fixtures:verify
```

These add synthetic data only; record the new request/batch IDs before sharing.

### G. Observability

Prometheus scrapes `api:3100/metrics`, `consumer:3101/metrics`,
`rabbitmq:15692/metrics`, and itself; development alert rules are loaded from
`infra/prometheus/audit-alerts.yml`. Grafana is provisioned with the Prometheus
datasource and the development dashboard. Its administrator credential is the
explicit Compose mapping described in §C; the operator file is not loaded
wholesale and must never be printed or committed.

### H. Stop safely

```bash
# stop containers; named volumes remain
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml stop
```

Never run `docker compose down -v` or delete volumes for routine development.
Do not run `docker compose down` as part of the existing-environment demo path;
`stop` is sufficient and preserves the containers' data.

The backend integration suite is deferred: the isolated `audit-m5-it` stack is
not implemented in this repository. Do not run the integration suite against
the persistent `audit-infra` database or broker.

## Resetting (DANGER)

```bash
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml down -v
```

> **`down -v` permanently deletes the named volumes
> `audit-infra_audit-postgres-data`, `audit-infra_audit-rabbitmq-data`,
> `audit-infra_keycloak-data`, `audit-infra_prometheus-data` and
> `audit-infra_grafana-data`.
> The first two are declared in the Compose file as
> `audit-postgres-data` / `audit-rabbitmq-data` (Docker prefixes them with the
> project name `audit-infra`); the Keycloak/Prometheus/Grafana volumes declare
> their full Docker names explicitly as `audit-infra_keycloak-data` /
> `audit-infra_prometheus-data` / `audit-infra_grafana-data`. It requires the
> repository owner's explicit approval and must never be run against shared or
> production infrastructure.** During Phase 2/3 verification it is **not**
> allowed to delete volumes.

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

## Integration tests

Do not run the backend integration suite against the persistent `audit-infra`
database or broker. The isolated `audit-m5-it` stack is **not implemented** in
this repository; the integration/outage/visibility/rejection suite remains
deferred M5.0 evidence work. The test guards require
`INTEGRATION_ISOLATED_STACK`, but there is no checked-in stack definition to
start. Keep this gap explicit; do not substitute the shared development
database.

## Notes

- The Compose file defines no `host` networking and no privileged containers.
- API, consumer, console, Prometheus and Grafana run as project Compose
  services. The console reaches the API only through same-origin `/v1` and
  `/health` proxies; there is no backend CORS.
- Prometheus configuration is `infra/prometheus/prometheus.yml`; alert rules
  remain in `infra/prometheus/audit-alerts.yml`.
- The standard console build sets `VITE_BUILD_TARGET=production`; a build
  without that target fails closed. Production configuration rejects the
  development realm/client, placeholders, loopback/non-HTTPS Keycloak URLs and
  the bypass flag.
- Infra-dependent tests (compose up, DB-backed Prisma smoke test) are
  **local-only**; CI runs no Docker.
