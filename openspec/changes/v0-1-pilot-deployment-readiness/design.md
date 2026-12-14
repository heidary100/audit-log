# Design: v0.1 Pilot Deployment Readiness

## 1. Scoped Product Read Authorization (`O1`)

- `AUDIT_READ_SCOPE` accepts `'global'` or `'scoped'`.
- `AUDIT_READ_SCOPE=global` remains strictly restricted to `NODE_ENV=development` + `AUDIT_SYNTHETIC_DATA_ONLY=true` + approved loopback/Compose endpoints (`assertAuditReadAccessPolicy`). Outside development (`NODE_ENV=production`), `assertM3ProductionGuards` requires `AUDIT_READ_SCOPE === 'scoped'` and a non-placeholder `AUDIT_READ_POLICY_FILE`.
- `AuditReadPolicy` (`apps/api/src/auth/audit-read-policy.ts`) loads a JSON document (`version: 1`, `roleMappings: [{ role, allowedProducerIds }]`), rejecting empty roles, wildcard `*`, duplicate roles, invalid `producerId` syntax, and empty `allowedProducerIds`.
- `AuditReadRoleGuard` resolves the union of `allowedProducerIds` for `principal.roles`. If empty, it increments guard rejection metrics and returns `403 Forbidden`. Otherwise it attaches `request.auditReadScope = { mode: 'scoped', allowedProducerIds }` on `AuthenticatedRequest`.
- Server-side enforcement:
  - `GET /v1/events`: rejects an explicit `producerId` filter outside `allowedProducerIds` with `403 Forbidden`; filters SQL by `"producerId" IN (...)`.
  - `GET /v1/events/:eventId`: adds `"producerId" IN (...)` to the lookup query so cross-product event IDs return `404 Not Found` without an existence oracle.
  - `GET /v1/producers/:producerId/batches/:batchId`: rejects `:producerId` outside `allowedProducerIds` with `403 Forbidden` prior to querying PostgreSQL.
  - Cursor binding: `normalizedQueryFilters` adds `scopeProducers: [...allowedProducerIds].sort()` only when `allowedProducerIds !== undefined`, preventing cross-scope cursor replay while preserving global cursor stability.

## 2. Configurable Non-Development Producer & Consumer Identity (`T1`)

- `AMQP_CONSUMER_USER` defaults to `'audit-consumer-dev'` outside `NODE_ENV=production` and is required in `NODE_ENV=production`, where `assertM2ProductionGuards` refuses `'audit-consumer-dev'` and placeholder values (`change_me`, `local-dev`, `example.invalid`).
- `AMQP_CONSUMER_URL` must authenticate as `AMQP_CONSUMER_USER`.
- `ProducerRegistry` (`apps/api/src/ingestion/producer-registry.ts`) accepts `developmentOnly: boolean`. When `nodeEnv === 'production'`, it refuses `developmentOnly: true`, `'audit-producer-dev'`, `*-dev` broker usernames, placeholder broker usernames, and `development` in `allowedSources`.

## 3. Staging vs. Production RabbitMQ Quorum Guard (`A1`)

- `DEPLOYMENT_ENVIRONMENT` (`'development' | 'staging' | 'production'`) defaults to `'development'` outside `NODE_ENV=production` and must be `'staging'` or `'production'` when `NODE_ENV=production`.
- `assertM2ProductionGuards` and `assertBrokerBootstrapAllowed`:
  - `staging`: permits `RABBITMQ_QUORUM_GROUP_SIZE === 1` (single-node staging RabbitMQ `4.4.1`) or odd `>= 3`.
  - `production`: strictly requires odd `RABBITMQ_QUORUM_GROUP_SIZE >= 3`.

## 4. Compose Topology (`infra/docker-compose.yml` & `docker-compose.production.yml`)

- `infra/docker-compose.yml` adds `verifier` (`audit-verifier`, internal loopback `127.0.0.1:3102`, no published ports, explicit `.env.operator` interpolation for verifier-only keys) and mounts named attestation volumes (`audit-policy-challenges`, `audit-policy-attestations`, `audit-policy-verifier`, `audit-policy-consumer`, `audit-policy-keys`) cleanly separating verifier state from consumer state.
- Root `docker-compose.production.yml` defines the DevOps handoff on external `audit_network` with four non-root runtime services (`centeralize-admin-logs-api`, `centeralize-admin-logs-verifier`, `centeralize-admin-logs-consumer`, `centeralize-admin-logs-console`), `cap_drop: [ALL]`, `no-new-privileges:true`, zero published ports on `consumer`/`verifier`, and a one-shot `centeralize-admin-logs-migrate` service under `profiles: ["migrate"]`.
