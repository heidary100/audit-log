# Phase 2 Baseline and Preservation Evidence — 2026-12-13

**Status:** evidence record only. No deployment, commit or owner acceptance is
claimed.

## Repository baseline

| Item | Value |
| --- | --- |
| Branch | `master` |
| HEAD | `f40570a3bd46aa25b8dfb1bb415c94ee80860148` |
| Upstream | `0` ahead / `0` behind |
| Staged | `0` |
| Modified tracked (at authorization) | `42` |
| Untracked (at authorization) | `52` |
| Worktree | preserved; no reset/clean/stash/rebase/branch operation |

The implementation adds Phase 2 runtime, console and documentation files to
the same uncommitted worktree. No staging, commit, push or history rewrite was
performed.

## Protected files and infrastructure

- `.env` mode `600`; `.env.operator` mode `600`, SHA-256
  `b7312cb1adf2c2caf40cfe0b1b80ad5b088cb8d1aa872cc389e3b73409be3e5f`.
- `console.env` was not present and was not created/modified.
- `infra/docker-compose.yml` and `openspec/specs/` were not modified.
- Persistent `audit-*` services remained healthy and their container IDs were
  unchanged: api `c608c2753fea`, consumer `d8621a6cf35b`, console
  `3df77478b9a6`, grafana `2c23e161568f`, keycloak `ecc916996a5d`, postgres
  `a9cedd340179`, prometheus `bec862aacb17`, rabbitmq `2a3e38dc6330`.
- PostgreSQL at baseline: `audit_events=1876`, `ingestion_rejections=1824`,
  `_prisma_migrations=3`.
- RabbitMQ had pre-existing `audit.test.*` queues and messages; they were not
  inspected destructively, drained or modified.
- Docker volumes: 24 total; 11 pre-existing dangling anonymous volumes; no
  harness-labelled volumes. None was deleted. Deletion requires explicit owner
  approval.
- Disposable harness runs created/removed only labelled containers/networks and
  temporary bind paths; final cleanup was `containers=0 networks=0 volumes=0
  failures=0`.

## OpenSpec state at implementation start

| Change | Status |
| --- | --- |
| `policy-attestation-verifier` (H5 Phase 1) | 27/27 complete, strict-valid, untouched |
| `bounded-internal-consumer-failures` (B1) | 29/33; 1.1/3.10/5.5/5.6 open, separate |
| `runtime-policy-attestation-integration` (Phase 2) | planning complete; owner authorization recorded; implementation tasks started |
| `console-production-i18n` | created to govern the separately owner-authorized console scope |
| `dockerize-development-environment` | separate in-progress change, untouched |

No main spec was synced or archived.

## Authorization records

- `docs/reviews/phase2-owner-authorization-2026-12-13.md` — Phase 2 runtime
  scope, startup-only enforcement, authoritative H5 gate, T14, distinct UIDs,
  Compose exclusion.
- `docs/reviews/console-owner-authorization-2026-12-13.md` — console production
  static image, Persian/RTL, proxy/config, Compose exclusion.

## Verification environment

- API unit/coverage, console unit/coverage, typecheck, lint, contract, strict
  OpenSpec and disposable RabbitMQ suites are run locally as reported in the
  final Phase 2 report.
- PostgreSQL/RabbitMQ/Keycloak integration tests were not run against the
  persistent development services because those services may not be modified;
  no disposable CI service provisioning was available. This is recorded as a
  staging/DevOps blocker.
- Production-only dependency audit is clean; full dev audit has known
  high-severity transitive dev-tool findings, not suppressed.
