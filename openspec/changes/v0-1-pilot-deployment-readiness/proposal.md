# Proposal: v0.1 Pilot Deployment Readiness (`O1`, `T1`, Staging Quorum, and Four-Workload Compose)

## Motivation

The repository's M1–M5 development MVP and Phase 2 policy-attestation runtime are implemented, but three intentional fail-closed production guards (`O1`, `T1`, and single-node quorum refusal) and missing Compose wiring (`verifier` in `infra/docker-compose.yml` and a root `docker-compose.production.yml` matching the agreed four-workload topology) prevent deploying the v0.1 controlled internal pilot to staging.

On `2026-12-14`, the repository owner and engineering/DevOps team agreed on the v0.1 pilot decisions:
- **A1:** Dedicated single-node RabbitMQ `4.4.1` on staging (`DEPLOYMENT_ENVIRONMENT=staging` permits `RABBITMQ_QUORUM_GROUP_SIZE=1` or odd `>= 3`; `DEPLOYMENT_ENVIRONMENT=production` strictly requires odd `>= 3`).
- **A2:** Config-driven role-to-producer authorization map for `O1` (`AUDIT_READ_SCOPE=scoped` + `AUDIT_READ_POLICY_FILE` mapping Keycloak roles to allowed `producerId`s; `global` remains strictly refused outside local development).
- **A3:** Root `docker-compose.production.yml` defining the four independent application workloads (`centeralize-admin-logs-api`, `centeralize-admin-logs-consumer`, `centeralize-admin-logs-verifier`, `centeralize-admin-logs-console`) plus a one-shot `migrate` profile, attached to external `audit_network`.
- **A4:** Execute the v0.1 release slice cleanly under OpenSpec.

## Scope

- Add `AUDIT_READ_SCOPE=scoped` and `AUDIT_READ_POLICY_FILE` with server-side `producerId` enforcement across event list, event detail, batch lookup, and cursor HMAC filter fingerprints (`O1`).
- Replace the hardcoded development-only consumer account and `developmentOnly: true` producer registry refusal with configurable `AMQP_CONSUMER_USER` and `developmentOnly: false` validation that refuses development accounts/sources when `NODE_ENV=production` (`T1`).
- Add `DEPLOYMENT_ENVIRONMENT` (`development` | `staging` | `production`) so staging allows single-node quorum (`1`) while production continues to require odd quorum size `>= 3`.
- Wire `verifier` and consumer attestation mounts into `infra/docker-compose.yml` without altering existing persistent volumes or ports.
- Provide `docker-compose.production.yml` at the repository root for DevOps staging/production handoff, referencing [`docs/schemas/event.v1.schema.json`](../../../docs/schemas/event.v1.schema.json) and [`docs/schemas/openapi.v1.yaml`](../../../docs/schemas/openapi.v1.yaml).

## Non-Goals

- Does **not** implement `T5` (HMAC identifier storage), `O2` (read auditing), `R-02` (per-producer rejection isolation), `R-03` (post-commit durability/backup policy), or `T14` production signing-key custody.
- Does **not** alter any ADR status (all 12 ADRs remain *Proposed*).
- Does **not** execute live staging/production migrations, push images, or modify `other-*` infrastructure.
