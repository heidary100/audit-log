# Database Bootstrap and One-Shot Migration Procedure (v0.1 Pilot)

**Status:** Operational procedure only. **No migrations were executed against staging or production databases** during the AUDIT-REF v0.1 pilot preparation.

## 1. Execution Model — One-Shot Pre-Deployment Job Only

Migrations **MUST NOT** execute inside API or consumer container startup. Multiple replicas or concurrent restarts would race on DDL and `audit_app` lacks DDL privileges by design.

Instead, run database role bootstrap (once per new database) and Prisma migrations as an explicit, single-instance **one-shot pre-deployment job** before starting or rolling application containers.

## 2. Database Roles and Environment Separation

Three distinct PostgreSQL roles are defined by `apps/api/scripts/db-bootstrap.ts` and `apps/api/prisma/README.md`:

| Role | Environment Variable | Purpose | Privileges |
|---|---|---|---|
| Bootstrap principal | `DATABASE_BOOTSTRAP_URL` | Idempotent role creation/update (`pnpm -C apps/api db:bootstrap`) | Superuser / `CREATEROLE` (operator-only; never in runtime containers) |
| `audit_migrator` | `DATABASE_MIGRATION_URL` | Applies DDL migrations (`pnpm -C apps/api db:migrate`) | Schema owner / DDL (`prisma migrate deploy` only; `CREATEDB` refused in `NODE_ENV=production`) |
| `audit_app` | `DATABASE_URL` | API query & consumer ingestion runtime | `USAGE` on schema/enums, `SELECT, INSERT` on `audit_events` & `ingestion_rejections`, `USAGE, SELECT` on ID sequences; **no `UPDATE`, `DELETE`, `TRUNCATE`, or `CREATE`**. |

`apps/api/src/config/prisma-url.ts` (`selectPrismaDatasourceUrl`) enforces that `migrate` and `db` CLI commands require `DATABASE_MIGRATION_URL` and **never** fall back to `DATABASE_URL`.

### PostgreSQL Version & `transaction_timeout` Requirement

- **PostgreSQL 17+** is required (baseline `18.7`): `apps/api/src/persistence/role-bootstrap.ts` configures `ALTER ROLE audit_app SET transaction_timeout = '<INGEST_TRANSACTION_TIMEOUT_MS>ms'`.
- Both the API (`apps/api/src/main.ts`) and the consumer (`apps/api/scripts/consumer.ts`) run `assertRuntimeTransactionTimeout` on startup, executing `SHOW transaction_timeout` as `audit_app` and failing closed if `transaction_timeout` is unset, `0`, or `>= INGEST_VISIBILITY_LAG_SECONDS * 1000`.
- Default development pairing: `INGEST_TRANSACTION_TIMEOUT_MS=25000` (25 s) < `INGEST_VISIBILITY_LAG_SECONDS=30` (30 s).

## 3. Required Execution Order Relative to Application Startup

1. **Backup prerequisite (DevOps-owned, T7/R-03):** Confirm a fresh, verified database backup or snapshot exists before running any migration against an existing staging/production database.
2. **Pre-deployment checks (no mutation):**
   - Confirm PostgreSQL server version is `>= 17` and reachable on the isolated network.
   - Confirm no other migration job is currently running.
   - Inspect current migration state as `audit_migrator`:
     ```bash
     NODE_ENV=production \
     DATABASE_MIGRATION_URL="postgresql://audit_migrator:<SECRET>@<DB_HOST>:<PORT>/audit_logs?schema=public" \
     pnpm -C apps/api db:status
     ```
3. **One-time / idempotent role bootstrap (only on initial DB provisioning or `INGEST_TRANSACTION_TIMEOUT_MS` change):**
   ```bash
   NODE_ENV=production \
   DB_BOOTSTRAP_CREATEDB=false \
   INGEST_TRANSACTION_TIMEOUT_MS=25000 \
   DATABASE_BOOTSTRAP_URL="postgresql://<BOOTSTRAP_USER>:<SECRET>@<DB_HOST>:<PORT>/audit_logs?schema=public" \
   DATABASE_MIGRATION_URL="postgresql://audit_migrator:<SECRET>@<DB_HOST>:<PORT>/audit_logs?schema=public" \
   DATABASE_URL="postgresql://audit_app:<SECRET>@<DB_HOST>:<PORT>/audit_logs?schema=public" \
   pnpm -C apps/api db:bootstrap
   ```
   - `DB_BOOTSTRAP_CREATEDB=false` is mandatory in production (`apps/api/src/persistence/role-bootstrap.ts` refuses `CREATEDB` when `NODE_ENV=production`).
4. **One-shot migration apply (before starting API/consumer):**
   ```bash
   NODE_ENV=production \
   DATABASE_MIGRATION_URL="postgresql://audit_migrator:<SECRET>@<DB_HOST>:<PORT>/audit_logs?schema=public" \
   pnpm -C apps/api db:migrate
   ```
   Current migrations in `apps/api/prisma/migrations/`:
   - `20261207120000_init` — tables `audit_events`, `ingestion_rejections`, enums, `audit_events_producer_batch_position_key` partial unique index, length/sequence check constraints, and `audit_app` grants.
   - `20261207193000_add_batch_query_index` — `audit_events_batchId_occurredAt_id_idx` index.
   - `20261208010000_add_batch_null_check` — `audit_events_batch_fields_check` constraint.
5. **Post-deployment schema & grant verification (before traffic):**
   - Confirm all migrations are applied:
     ```bash
     DATABASE_MIGRATION_URL="postgresql://audit_migrator:<SECRET>@<DB_HOST>:<PORT>/audit_logs?schema=public" \
     pnpm -C apps/api db:status
     ```
   - Confirm zero schema drift against `apps/api/prisma/schema.prisma`:
     ```bash
     cd apps/api && DATABASE_MIGRATION_URL="postgresql://audit_migrator:<SECRET>@<DB_HOST>:<PORT>/audit_logs?schema=public" \
     pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
     ```
     Expected output: `-- This is an empty migration.` (Note: partial unique indexes, `CHECK` constraints, and `GRANT`/`REVOKE` statements live in raw SQL migrations and must be spot-checked below if altered.)
   - Confirm runtime role constraints and objects as `audit_app`:
     - `SHOW transaction_timeout;` returns a positive value `< INGEST_VISIBILITY_LAG_SECONDS * 1000` (e.g., `25s`).
     - Verify `audit_app` has `SELECT, INSERT` only on `audit_events` and `ingestion_rejections` (`information_schema.role_table_grants`).
     - Verify partial unique index `audit_events_producer_batch_position_key` and constraints `audit_events_batch_sequence_check` / `audit_events_batch_fields_check` exist in `pg_indexes` / `pg_constraint`.
6. **Start application containers** only after step 5 succeeds.

## 4. Recovery and Rollback Limitations

- **Forward-only additive migrations:** Never run `prisma migrate reset`, `prisma db push`, or destructive down-migrations in staging or production (`apps/api/prisma/README.md`).
- **Application rollback:** Rolling back application containers to an earlier image is safe only if the database schema remains backward-compatible with the prior release. Any future breaking schema change requires an expand-and-contract two-phase rollout.
- **Database restore data-loss boundary (R-03 / T7 open):** Once an event is committed to PostgreSQL and acknowledged on RabbitMQ, RabbitMQ deletes it. Restoring PostgreSQL from an earlier backup permanently loses acknowledged events committed after that backup point; broker redelivery cannot recover them.
- **Migration failure mid-apply:** Prisma executes each `migration.sql` inside a transaction where supported by PostgreSQL DDL. If a migration fails and leaves `_prisma_migrations` in a failed state, stop application deployment, inspect `_prisma_migrations` and logs, restore from the pre-migration backup or resolve manually as `audit_migrator` before re-running `db:migrate`.
