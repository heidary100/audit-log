# Prisma schema, migration and roles (M2)

## Environment split

- Runtime: `DATABASE_URL` authenticates as exactly `audit_app`.
- Migrations: `DATABASE_MIGRATION_URL` authenticates as exactly
  `audit_migrator` and is required for `migrate`/`db` commands with **no
  runtime-URL fallback** (`prisma.config.ts` → `src/config/prisma-url.ts`).
- Bootstrap: operator-only `DATABASE_BOOTSTRAP_URL` uses the development
  Compose principal (`audit`) and is never read by the runtime.

## Existing volume / first setup

The project uses PostgreSQL 18.7 on `127.0.0.1:5433/audit_logs`. An existing
volume is handled without deleting it:

```bash
# 1. Operator-only roles and grants (idempotent; run twice safely)
pnpm -C apps/api db:bootstrap

# 2. Apply additive migrations as audit_migrator
pnpm -C apps/api db:migrate

# 3. Inspect status
pnpm -C apps/api db:status
```

`db-bootstrap` never drops a database, schema, table or volume. The
development `CREATEDB` grant is given only to `audit_migrator` and is refused
when `NODE_ENV=production`. `audit_app` receives `SELECT`/`INSERT` only and no
schema `CREATE`; `audit_archiver` is deferred and is not created in M2.

## Custom raw-SQL objects

Prisma cannot express the partial unique batch-position index, the
`batchSequence < batchTotal` check, the 32-byte length checks, or the role
grants. They live in
`migrations/20261207120000_init/migration.sql`. The Prisma models mirror the
columns/enums/indexes for typed access.

## Drift workflow

Use `migrate deploy` for application of migrations. Never use
`prisma migrate reset`, `db push` or a destructive down/fallback migration
without owner approval. Check schema drift with the configured migration URL:

```bash
cd apps/api
pnpm exec prisma migrate diff --from-config-datasource \
  --to-schema prisma/schema.prisma --script
```

On 2026-12-07 this produced `-- This is an empty migration.` against the
applied project database. If a future change produces drift, record it and ask
the owner before any reset or fallback index change. Do not silently drop the
partial index, check constraints or grants.
