# Phase 2 Peer-Review Remediation Matrix — 2026-12-13

**Status:** reconciliation record. No owner acceptance or production-readiness
claim. The named "13 December independent review" document is **not present in
this repository**; the labels below are reconciled against the current source,
tests and the owner's Phase 2 request. If the original review artifact exists
outside the repository, its exact findings should be attached for line-by-line
closure.

## Staging requirements

| Finding | Current source/evidence | Disposition |
| --- | --- | --- |
| **H1 — CI quality/integration gates** | `.gitlab-ci.yml` preserves install/typecheck/test/coverage/contract/lint; adds `audit`, `openspec`, console typecheck/test/lint/build and a Docker-in-Docker `image-build` job. No `allow_failure`; no deploy job. | **Partially implemented.** Full dev audit fails on 22 high transitive advisories; isolated PostgreSQL/RabbitMQ/Keycloak CI services are not provisioned. Included DevOps template content could not be inspected. These are release blockers, not suppressed. |
| **A1 — compiled production startup** | `apps/api/Dockerfile.production` targets API/consumer/verifier with compiled `dist`/`dist-runtime`, no `tsx`, non-root UIDs 10001/10002/10003. `tsconfig.runtime.json` builds src+scripts. Local image builds pass. Console production image uses a static `server.mjs`, uid 10004, no Vite. | **Implemented and locally built.** Staging deployment/registry not authorized. |
| **M2/A2 — poison-message/bounded failure/null-safe/DLQ** | B1 disposable suite 26/26: poison terminal deliveries, shared delivery budget, process/channel failure, unavailable DLX, classic DLQ auto-recovery, restart durability, nack-with-effective-policy, overflow backpressure. Consumer unit tests cover pause/cancel/requeue, null-safe channel, reject/ack failure paths. Real DB idempotency is covered by `vertical-slice.integration.spec.ts`; the disposable in-memory dedupe is explicitly not a DB proof. | **Verified in prior B1/consumer tests; no duplicate implementation added.** |
| **L6 — insecure production defaults** | API `assertM2ProductionGuards` refuses development broker identity, CREATEDB/bootstrap and insecure production combinations; production requires explicit queue bounds; console production config rejects development realm/client/placeholders/bypass. Phase 2 requires distinct-UID mode and a T14 decision reference in production. | **Implemented/verified for current source.** T14 remains unresolved; production startup remains intentionally blocked. |
| **L7 — metrics exposure/access contract** | API `/metrics` and consumer metrics are on internal/loopback-capable listeners; verifier health/metrics is loopback-only and has no published port. `docs/deployment/devops-handoff.md` requires monitor-network-only access and no public metrics. | **Documented contract; network policy is DevOps-owned.** No production exposure verification is claimed. |
| **L1 — indexing** | Prisma schema and migrations include occurred/received, producer/batch, source, actor, entity, action/outcome, request/correlation and rejection indexes; batch query index exists. | **Current source evidence; no change required.** Partitioning/scale remains A3. |
| **L2 — redaction** | Recursive deny-list masking, RFC 6901 paths, unresolved-identifier removal and property tests are present. T5 HMAC storage is not implemented. | **Current source evidence; R-01/T5 remain open.** |
| **L3 — event timestamps** | Canonical UTC timestamp validation/normalization and occurred/received visibility handling are covered by validation/query tests. | **Current source evidence; no change required.** |
| **L4 — validation** | Strict JSON parsing, Ajv schema, semantic checks, size/depth limits and delivery classification are covered by unit/property tests. | **Current source evidence; no change required.** |
| **L5 — shutdown** | API enables Nest shutdown hooks; consumer handles SIGINT/SIGTERM, closes health/consumer/pool; verifier stops the loop/health and waits for in-flight sequence work. | **Implemented/tested in current source.** |

## Production-ingestion blockers

The detailed designs/recommendations are in
[production-ingestion-blockers.md](../deployment/production-ingestion-blockers.md):

- **T1** producer identity/accounts — production blocker.
- **M1** distributed rate limiting/trusted proxy — production blocker.
- **M4/O1** product-level authorization — production blocker.
- **O2** read auditing — production blocker.
- **A3** durable dedup/partitioning — production-scale blocker.
- **A5** writer/reader/archiver roles — hardening/decision.
- **T6** DLQ capacity/retention/access — production blocker.
- **T14** signing-key custody/lifecycle — production blocker.
- **T5** HMAC identifier storage — production blocker; not implemented.
- **Continuous post-startup drift enforcement** — out of Phase 2 scope;
  production-ingestion blocker if required.

## Verification evidence

- API: 132 files / **2,277 tests passed**, 16 files/76 tests skipped (the
  conditional DB/integration group); 100% statements/branches/functions/lines;
  120 files fully covered.
- Console: 51 files / **527 tests passed**; 100% coverage; typecheck/lint/build
  and **15 server tests** pass; production image smoke-tested on loopback.
- Disposable RabbitMQ: 3 files / **26 tests passed**; cleanup
  `containers=0 networks=0 volumes=0 failures=0`.
- Contract: 38 tests; strict OpenSpec 19/19 after the separate console change.
- Production image builds: API/consumer/verifier/console local builds pass.
- Production dependency audit: **0 vulnerabilities**; full dev audit:
  **24 findings (22 high)** in OpenSpec/`tar`, Nest CLI/`minimatch` and
  Prisma/`effect`; not suppressed.
- Browser E2E: the Playwright harness now starts a real verifier and attested
  consumer; it stops at the documented missing-policy fail-fast in this
  environment. The verifier-signing/consumer-attestation path past the
  fingerprint probe is not executed here.

## Final independent re-reviews (2026-12-13)

- **QA re-review:** no blocker/high. QA accepts the Phase 2 runtime and console
  implementations for task closure. It required the console design's
  production-browser Persian/RTL claim to be corrected; that claim is now
  replaced with the unit-test + bypass-instance-browser evidence and the
  staging-only production-build smoke note.
- **Security re-review:** no blocker/high. The proxy host-override defect is
  fixed with raw-target regression tests; security accepts the runtime and
  console implementations for task closure, conditional on recording the
  pre-existing CI/evidence mediums below.
- **Resolved remediation:** console proxy origin/authority override (M-1/B1);
  consumer acceptance-state initializer (H1); Playwright Phase 2 gate harness
  (H2, with the policy prerequisite and unexecuted-past-fingerprint limitation
  recorded); portable `tmpdir()` paths (H3); probe-only fingerprint bootstrap
  (H4); verifier recovery confirmation/access handling; canonical B1/Phase 2
  docs; task 7.3 evidence; CI server tests and console image build; staging
  language-evidence wording.
- **Still owner/DevOps-gated (not code closure blockers):** moving
  `platform/deploy-templates@main` include; isolated integration/boundary tests not
  in CI; full dev-audit job failing on 22 high transitive advisories; applying
  the broker policy and executing the browser gate past the fingerprint step;
  T14 custody/authorization; Compose/UID/ACL/registry/TLS wiring; T1/T5/O1/O2/
  T6/A3 and continuous drift.

## Boundary

- No owner acceptance, milestone completion, production readiness or staging
  deployment is claimed.
- B1 tasks 1.1/3.10/5.5/5.6 remain open and separate.
- T14, OS identity/ACL provisioning and Compose/service wiring remain owner/
  DevOps gates.
- No main-spec sync or archive.
