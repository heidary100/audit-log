# Spec Delta

## Purpose

Defines the v0.1 pilot deployment readiness behaviors for product-scoped audit read authorization (`O1`), configurable non-development producer/consumer broker identity (`T1`), staging vs. production quorum sizing, and the four-workload Compose deployment contract.

## ADDED Requirements

### Requirement: Product-scoped audit read authorization (O1)

When `AUDIT_READ_SCOPE` is `scoped`, the API SHALL enforce a configured role-to-producer policy (`AUDIT_READ_POLICY_FILE`) server-side on every event list, event detail, batch lookup, and pagination cursor. `NODE_ENV=production` SHALL refuse `AUDIT_READ_SCOPE=global` or an unset scope.

#### Scenario: Scoped reader queries events and batches within allowed producers

- **WHEN** an authenticated principal carries a role mapped to `["pilot-a"]` under `AUDIT_READ_SCOPE=scoped`
- **THEN** `GET /v1/events` returns only events whose `producerId` is `"pilot-a"`
- **AND** `GET /v1/producers/pilot-a/batches/{batchId}` succeeds for `"pilot-a"`

#### Scenario: Cross-product reads and cursor replay are rejected

- **WHEN** a principal scoped to `["pilot-a"]` requests `GET /v1/events?producerId=pilot-b` or `GET /v1/producers/pilot-b/batches/{batchId}`
- **THEN** the API responds with HTTP `403`
- **AND** `GET /v1/events/{pilotBEventId}` responds with HTTP `404`
- **AND** replaying a cursor issued under `["pilot-a"]` from a `["pilot-b"]` scope responds with HTTP `400`

### Requirement: Non-development producer and consumer broker identities (T1)

When `NODE_ENV=production`, the consumer SHALL require an explicit non-development `AMQP_CONSUMER_USER` matching `AMQP_CONSUMER_URL`, and the producer registry SHALL require `developmentOnly: false` with non-development broker usernames and non-development allowed source environments.

#### Scenario: Production rejects development broker identities

- **WHEN** `NODE_ENV=production` is configured with `AMQP_CONSUMER_USER=audit-consumer-dev` or a `developmentOnly: true` producer registry
- **THEN** startup fails closed before serving queries or consuming messages

### Requirement: Staging vs. production RabbitMQ quorum group size

When `NODE_ENV=production`, `DEPLOYMENT_ENVIRONMENT` SHALL be `staging` or `production`. `staging` SHALL allow `RABBITMQ_QUORUM_GROUP_SIZE=1` or an odd integer `>= 3`; `production` SHALL require an odd integer `>= 3`.

#### Scenario: Staging single-node quorum accepted while production single-node rejected

- **WHEN** `NODE_ENV=production` and `RABBITMQ_QUORUM_GROUP_SIZE=1`
- **THEN** `DEPLOYMENT_ENVIRONMENT=staging` is accepted
- **AND** `DEPLOYMENT_ENVIRONMENT=production` fails closed

### Requirement: Four-workload Compose deployment contract

`docker-compose.production.yml` SHALL define independent `api`, `verifier`, `consumer`, and `console` services plus a one-shot `migrate` profile on `audit_network`, isolating verifier credentials/state from the consumer and exposing no published ports on `verifier` or `consumer`. `infra/docker-compose.yml` SHALL wire `verifier` and consumer attestation mounts for local development without altering existing persistent infrastructure volumes or ports.

#### Scenario: Production and development Compose contracts validate cleanly

- **WHEN** `docker compose config` evaluates `docker-compose.production.yml` and `infra/docker-compose.yml`
- **THEN** both resolve without missing required variables when non-secret placeholders are provided
- **AND** neither `api`, `consumer`, nor `console` receives verifier-only secrets or private keys
