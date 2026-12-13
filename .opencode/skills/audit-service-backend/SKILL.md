---
name: Audit Service Backend Conventions
description: This service's backend architecture, canonical contracts, ingestion pipeline, persistence, and the mandatory 100% coverage gate. Load for any backend (NestJS/Prisma/PostgreSQL/RabbitMQ) task.
---

# Audit Service Backend Conventions

Load this skill before backend work, together with `spec-workflow` for any
substantial change. `AGENTS.md` is authoritative for permanent rules.

## Authoritative documentation

Read before coding (the prose summarizes; the contracts win):

- Entry point: `docs/technical-team-review.md`
- Module boundaries and data flows: `docs/architecture.md`
- Open decisions: `docs/decision-register.md` (O1–O8, T1–T13, R-*)
- Toolchain, environment plan, testing: `docs/development.md`
- Canonical event contract: `docs/schemas/event.v1.schema.json`
  (explained in `docs/event-contract.md`)
- Canonical REST contract: `docs/schemas/openapi.v1.yaml`
  (explained in `docs/api.md`)
- RabbitMQ topology and outcomes: `docs/messaging.md`
- Trust boundaries and redaction: `docs/security.md`
- Tables, insert flow, batch derivation: `docs/data-model.md`
- MVP scope and AC-01…AC-16: `docs/mvp-scope.md`

## Toolchain baseline (proposed, owner-approved for this work)

Node.js 24 · pnpm pinned via `packageManager` · TypeScript 6.0.3 strict ·
NestJS 12 · Prisma ORM 7 with `@prisma/adapter-pg` (driver adapters are
mandatory in Prisma 7) and ESM (`"type": "module"`) · PostgreSQL 18.7 ·
RabbitMQ 4.4.1 · Ajv 2020-12 strict · Vitest with `@vitest/coverage-v8`.
ESM everywhere: NodeNext-compatible tsconfig (`module`/`moduleResolution`
`nodenext`) and explicit `.js` extensions on relative imports. Pin exact
versions; never use floating `latest`.

## Core pipeline facts

- Identity first: resolve `producerId` from broker-validated `user_id`
  through the static producer registry (development-only synthetic
  identities; T1 is a production blocker). Reject `MISSING_PRODUCER_IDENTITY`
  / `UNKNOWN_PRODUCER` before parsing the body.
- Then: body size limit → JSON parse with depth limit → `schemaVersion`
  supported (fail closed) → Ajv schema validation → semantic rules
  (`sequence < total`) → `source.product`/`source.environment` authorization
  → UTC normalization → redaction → `contentHash` (SHA-256 of RFC 8785
  serialization of the canonical event).
- Six outcome classes: accepted · idempotent duplicate · permanent
  rejection (write `ingestion_rejections`, then ack) · dependency/storage
  outage (pause: `basic.cancel` + `basic.nack(requeue=true)`, never ack,
  never dead-letter the backlog) · transient failure (bounded retries, then
  `PROCESSING_FAILED`) · unexpected internal processing failure
  (`basic.reject(requeue=true)`, bounded by the shared broker delivery limit).
- Acknowledgement only after the commit of the event row or the rejection
  row.
- Redaction: mandatory recursive deny-list key masking on free-form objects;
  `redactedPaths` RFC 6901 pointers stored. For rejected parseable
  authentication payloads, also mask an `UNRESOLVED` actor's `identifier`
  (R-01). Do NOT implement HMAC identifier storage (T5 pending sign-off).
- Persistence: unique `eventId`; conflict detection compares `producerId`
  and `contentHash`; unique `(producerId, batchId, batchSequence)`.
  Append-only roles: `audit_migrator` (DDL), `audit_app`
  (INSERT/SELECT only), `audit_archiver` (future). Raw SQL migrations for
  partial indexes, check constraints and grants that Prisma cannot express.
- Query API: read-only `/v1` per the OpenAPI contract; `occurredAt.desc`
  default; `receivedAt.asc` applies the visibility horizon
  (`INGEST_VISIBILITY_LAG_SECONDS` strictly greater than PostgreSQL
  `transaction_timeout`; PostgreSQL 17+). RFC 9457 errors; distinct
  401/403; Keycloak dev realm only; placeholder audit-read role.
- Guarantee wording: at-least-once delivery; each `eventId` stored at most
  once. Never claim exactly-once.

## Testing and the 100% coverage gate

- Vitest `@vitest/coverage-v8`; include `src/**/*.ts`; exclude only
  `*.spec.ts`, `*.test.ts`, `*.d.ts` and generated code.
- Thresholds: statements, lines, functions, branches = 100 globally and per
  file (`perFile: true`). CI must fail below 100%. No threshold-lowering,
  no coverage-ignore games, no empty tests.
- Unit tests for isolated logic; integration tests against disposable
  PostgreSQL and RabbitMQ containers for real boundaries (forged `user_id`
  refusal, nack/delivery-count, `ON CONFLICT` arbitration incl. R-06,
  pause/requeue, visibility-horizon pagination per
  `docs/development.md §4.1`).
- Every completed task reports the coverage report (global + per-file).

## Infrastructure

- Project Compose only: PostgreSQL `127.0.0.1:5433`, RabbitMQ
  `127.0.0.1:5672`/`15672`, API `127.0.0.1:3100`. Quorum queue with
  `x-quorum-initial-group-size=1` in development only.
- `other-*` containers are off-limits. Never delete volumes. Never commit,
  push or change branches (owner commits).
