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

PostgreSQL 18.7 provides `transaction_timeout`, which the visibility horizon
in `docs/api.md` §4 depends on. RabbitMQ 4.4.1 (≥ 4.3 required) provides the
quorum-queue `nack` semantics in `docs/messaging.md` §6. The management UI is
for local inspection only.

## Credentials

Credentials are sourced from the repository **root** `.env` only. The API
reads the same file (via `ConfigModule`'s `envFilePath` and
`prisma.config.ts`'s file-relative loading); an `apps/api/.env` is neither
required nor documented.

```bash
# from the repository root
cp .env.example .env
# The example works unchanged with the default local stack. In development
# you may edit .env, but keep development-only values.
```

The variables used are `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
`RABBITMQ_DEFAULT_USER` and `RABBITMQ_DEFAULT_PASS`. When they are unset the
Compose file falls back to the inline development-only defaults (`audit` /
`audit_dev_password` / `audit_logs`), which are safe for local work only.

The root `.env` `DATABASE_URL` must match the PostgreSQL credentials set here
(default: `postgresql://audit:audit_dev_password@127.0.0.1:5433/audit_logs`).
The example uses the Compose development role; the least-privilege
`audit_app` runtime role and `audit_migrator` migration role arrive with the
M3 migrations.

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

## Notes

- The compose file defines no `host` networking and no privileged containers.
- The API application (port 3100) runs on the host, not in this file.
- Infra-dependent tests (compose up, DB-backed Prisma smoke test) are
  **local-only**; CI runs no Docker.
