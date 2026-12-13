# Staging Readiness and Synthetic-Data Acceptance Checklist

**Status:** preparation/checklist only. No staging or production deployment,
no real producer connection and no production-ingestion readiness claim.
Persistent development services must not be used as a substitute for an
isolated staging environment.

## Prerequisites

- Separate staging PostgreSQL/RabbitMQ/Keycloak, not the persistent development
  stack and not the `other-*` system.
- Distinct verifier/consumer UIDs and the filesystem contract in
  [devops-handoff.md](devops-handoff.md).
- Verifier non-production Ed25519 key with a named custodian; public keyring;
  expected policy fingerprint from `verifier:fingerprint` (the helper needs only
  the expected environment/cluster and read-only management credential, so the
  fingerprint can be generated before the verifier key, keyring, identity and
  control paths exist).
- Read-only RabbitMQ management credential for the verifier only.
- Initialized verifier sequence
  (`pnpm -C apps/api verifier:sequence:init --confirm`) and consumer acceptance
  state (`pnpm -C apps/api consumer:state:init --confirm`; refuses an existing
  file).
- OIDC staging realm/client/URLs and console `API_UPSTREAM`/`KEYCLOAK_ORIGIN`.
- Synthetic producer only; no real production producer or sensitive data.

## Acceptance checklist

| Area | Scenario | Evidence/command | Status |
| --- | --- | --- | --- |
| Keycloak login | Staging user signs in via OIDC; invalid/expired session handled | Console auth/e2e suite adapted to staging; manual login | Not executed against staging |
| Language | Default Persian/RTL; switch English/LTR; persistence | Unit tests for production default + bypass-instance browser test for RTL switch/persistence; no production-build browser default test | Implemented/tested locally |
| API authentication | 401/403 distinct; audit-read role enforced | API auth/unit/contract tests | Unit/contract pass; staging pending |
| Event ingestion | Synthetic event accepted and queryable | Staging producer → API/RabbitMQ/consumer → PostgreSQL | Staging pending |
| RabbitMQ consumption | Consumer starts after verified attestation; health ready | Verifier + consumer staging smoke; Phase 2 tests | Core/disposable tested; staging pending |
| PostgreSQL persistence | Event/rejection rows persist; no duplicate row | `vertical-slice`/persistence integration on disposable DB | Not run locally (persistent DB forbidden) |
| Duplicate behavior | Same `eventId` is idempotent; conflict differs | Integration/unit tests | Tested in source; staging pending |
| Partial batch | Observed/succeeded/failed/missing counts and batch outcome | Batch integration/console tests | Tested in source; staging pending |
| Poison message | Bounded terminal delivery to DLQ; no infinite loop | B1 disposable suite | Passed (26 tests) |
| DLQ behavior | Restricted DLQ, alert, no automatic replay | B1 disposable + Prometheus rule tests | Passed locally |
| Search/filter | Occurred/received ordering, filters, cursor, pagination | API/console unit + e2e | Unit pass; staging pending |
| Health vs ingestion | API health separate from consumer readiness; readiness needs gate+DB+init | Consumer health tests | Passed |
| Verifier startup | Missing key/sequence/lock/permission fails closed; ready after loop | Phase 2 unit/disposable | Passed |
| Consumer restart | Fresh challenge/nonce; replay rejected; sequence advances | Phase 2 unit tests + disposable success E2E | Replay/sequence unit-tested; success E2E disposable-tested |
| Metrics/monitoring | Restricted scrape; attestation/verifier metrics; no public metrics | Health/metrics tests + network policy | Contract documented; staging pending |
| Logout/session expiry | Logout clears session; silent-check timeout; no stale data | Console auth/expiry/e2e | Unit pass; staging pending |

## Required isolated suites

- API unit/coverage: `pnpm -C apps/api test:coverage` — 100% required.
- Console unit/coverage: `pnpm -C apps/console test:coverage` — 100% required.
- Contract/OpenAPI: `pnpm contract`; strict OpenSpec:
  `DO_NOT_TRACK=1 pnpm exec openspec validate --strict --all`.
- Disposable RabbitMQ: `pnpm -C apps/api test:broker:disposable`.
- PostgreSQL/RabbitMQ integration: `pnpm -C apps/api test:integration` against
  isolated staging services; **not run in this repository environment** because
  persistent services may not be modified and no disposable CI service
  provisioning exists.
- Console production image smoke: build and run on a loopback port; verify SPA,
  assets, headers, non-root uid and no Vite.
- Keycloak/API browser acceptance: Playwright against isolated staging services
  with synthetic users; not run against persistent services.

## Staging smoke sequence

1. Start verifier; confirm `/health/ready` and metrics on the restricted
   network. Do not publish port 3102.
2. Start consumer; confirm it remains not-ready until a verified success, then
   `/health/ready` 200 and no AMQP consumption before the gate. Run
   `consumer:state:init --confirm` first on a fresh control directory.
   Note: until a separate approved DevOps change provisions the verifier,
   keyring, fingerprint, paths and state, the current development Compose
   consumer entrypoint fails closed and restart-loops by design.
3. Publish one synthetic event through the staging producer; verify Postgres
   row, query search/filter and batch lookup.
4. Publish the same event again; verify duplicate behavior, not a second row.
5. Exercise a partial batch and a poison message in an isolated fixture.
6. Restart the consumer with the verifier running; confirm a fresh challenge,
   sequence advancement and no replay. Stop the verifier and confirm the gate
   fails closed on restart.
7. Verify metrics/alerts and that API/consumer metrics are not publicly exposed.
8. Verify logout, session expiry and language persistence.

## Rollback and stop conditions

- Stop if any gate fails open, readiness reports 200 without a verified success,
  the verifier private key is reachable from the consumer, a control directory
  is world-writable, or a duplicate/replay is accepted.
- Roll back by restoring the prior image/config and preserving control
  directories, sequence and database. Do not delete volumes or state.
- Do not bypass the gate to make staging green; fix the verifier/key/policy
  configuration or roll back.

## Known staging blockers

- Full dev audit: 22 high transitive dev-tool advisories; production-only audit
  is clean. Do not suppress.
- GitLab deployment template content/stage merging and immutable ref need DevOps
  confirmation.
- Isolated PostgreSQL/RabbitMQ/Keycloak CI/staging service provisioning is not
  available in this environment.
- T14 key custody/rotation/revocation/recovery and staging key custodian remain
  owner decisions.
- Compose/service wiring, UID/GID provisioning, registry/tagging and real OIDC
  values remain DevOps/owner actions.
- Continuous post-startup policy drift is not enforced.
