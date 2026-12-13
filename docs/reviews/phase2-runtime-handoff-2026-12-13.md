# Phase 2 Runtime / DevOps Handoff — 2026-12-13

**Change:** `openspec/changes/runtime-policy-attestation-integration/`
**Status:** implementation and local/disposable verification only. No deployment,
no Compose change and no production authorization. `T14` remains open.
**B1 reconciliation:** `docs/reviews/phase2-b1-reconciliation-2026-12-13.md`.

## Processes and commands

| Process | Command | Notes |
| --- | --- | --- |
| API | `node apps/api/dist/main.js` (`pnpm -C apps/api start`) | Compiled NestJS API; internal bind `HOST=0.0.0.0`, `PORT=3100` in the image |
| Consumer | `node apps/api/dist-runtime/scripts/consumer.js` (`pnpm -C apps/api consumer:start`) | Runs the authoritative attestation gate before any AMQP consumption |
| Verifier | `node apps/api/dist-runtime/scripts/policy-verifier.js` (`pnpm -C apps/api verifier:start`) | Dedicated process; loads the private key and read-only management credential |
| Sequence init | `pnpm -C apps/api verifier:sequence:init --confirm` | Refuses to reset an existing sequence |
| Stale lock recovery | `pnpm -C apps/api verifier:lock:recover --confirm` | Checks the recorded PID; never removes a live lock |
| Fingerprint | `pnpm -C apps/api verifier:fingerprint` | Read-only; prints the expected binding and canonical fingerprint |

Source-mode scripts keep working. Compiled runtime scripts resolve the
application root from `APP_ROOT` when set, otherwise by walking up to
`pnpm-workspace.yaml`. A `.env` file is optional; the production image sets
`APP_ROOT=/app` and receives configuration through the process environment.

## Environment boundary

All Phase 2 variables are prefixed `POLICY_ATTESTATION_` except standard
`NODE_ENV`.

**Consumer/runtime (non-secret):**
`POLICY_ATTESTATION_ENVIRONMENT`, `_BROKER_CLUSTER`, `_VHOST`, `_QUEUE`,
`_EXPECTED_POLICY_FINGERPRINT`, `_CHALLENGE_DIR`, `_ATTESTATION_DIR`,
`_CHALLENGE_DIR_MODE`, `_ATTESTATION_DIR_MODE`, `_CHALLENGE_DOCUMENT_MODE`,
`_ATTESTATION_DOCUMENT_MODE`, `_KEYRING_FILE`, `_CONSUMER_STATE_FILE`,
`_REPLICA_ID`, `_VERIFIER_UID`, `_CONSUMER_UID`, `_SAME_UID`,
`_T14_DECISION_REFERENCE`, and the optional timing overrides
(`_VERIFIER_INTERVAL_MS`, `_VERIFICATION_TIMEOUT_MS`, `_ATTESTATION_TTL_MS`,
`_CHALLENGE_LIFETIME_MS`, `_STARTUP_WAIT_MS`, `_WATCHDOG_MS`, `_CLOCK_SKEW_MS`).

**Verifier/operator-only (stripped from the consumer):**
`POLICY_ATTESTATION_PRIVATE_KEY_FILE`, `_SEQUENCE_FILE`, `_LOCK_FILE`,
`_MANAGEMENT_URL`, `_MANAGEMENT_USER`, `_MANAGEMENT_PASSWORD`, `_AUDIT_FILE`.
`_AUDIT_FILE` is validated for a future file journal; this pass emits bounded
JSON-line verifier audit records to stdout.
The verifier also reads `_KEY_ID`, `_HEALTH_HOST`, `_HEALTH_PORT` and the probe
policy settings (`_MANAGED_POLICY_NAME`, `_MANAGED_PATTERN`,
`_MANAGED_PRIORITY`, `_DELAYED_RETRY_TYPE`, `_DELAYED_RETRY_MIN`,
`_DELAYED_RETRY_MAX`, `_DELIVERY_LIMIT`, `_DLX`, `_DLQ_ROUTING_KEY`,
`_MAX_LENGTH`, `_MAX_LENGTH_BYTES`, `_OWNERSHIP_ALLOWLIST`).

Production refuses startup unless `POLICY_ATTESTATION_T14_DECISION_REFERENCE`
is recorded and same-uid mode is disabled. Do not put a private key, verifier
sequence/lock path or management credential in the consumer environment.

## Paths, identities and modes

| Path | Owner | Mode | Purpose |
| --- | --- | --- | --- |
| `/var/lib/audit/challenges` | consumer (10002) : audit (10000) | `2770` | Consumer writes, verifier reads/removes; setgid |
| `/var/lib/audit/attestations` | verifier (10003) : audit (10000) | `2750` | Verifier writes, consumer group-reads |
| `/var/lib/audit/consumer` | consumer (10002) : audit (10000) | `0700` | `lastAcceptedSequence` (`0600` file) |
| `/var/lib/audit/verifier` | verifier (10003) : audit (10000) | `0700` | Durable sequence and exclusive lock |
| `/var/lib/audit/keys` | root : root | `0755` | Operator-mounted public keyring (not writable by runtime) |
| `/var/lib/audit/verifier/private.pem` | verifier (10003) : audit (10000) | `0400`/`0600` | Ed25519 private key (verifier-only `0700` parent) |
| `/var/lib/audit/keys/keyring.json` | root/verifier | `0644`/`0640` | Public keyring (consumer-readable, never writable) |

The container image already creates the directory skeleton with these owners
and modes. An operator-provisioned mount must preserve them; startup fails
closed on any mismatch. Distinct uids are mandatory in production; same-uid
mode is labelled development-only and refused in production.

## Health, readiness and metrics

- API: existing `/health/live`, `/health/ready` and `/metrics`.
- Consumer: `/health/live` (process), `/health/ready` (initialization + database
  + verified policy attestation), `/metrics` on `CONSUMER_METRICS_HOST`/`PORT`.
- Verifier: loopback-only `/health/live`, `/health/ready` and `/metrics` on
  `POLICY_ATTESTATION_HEALTH_HOST` (must be `127.0.0.1`) / `_HEALTH_PORT`
  (default `3102`). Do not publish a verifier HTTP port.
- Bounded metrics: `audit_policy_attestation_total{result=success|failure|
  timeout|error}` and `audit_policy_verifier_ready` (`1` while the loop holds
  the lock, `0` after stop/failed start). No secrets, payloads, keys or personal
  data are labels.

## Failure behavior

The consumer gate fails closed on signed failure, timeout, invalid/expired/
replayed/mismatched evidence, missing verifier, corrupt/loosened acceptance
state, missing keyring and transport/permission errors. The verifier fails
closed on missing/corrupt sequence or lock, permission mismatch, lock contention
and same-uid production configuration. No unverified fallback exists.

## Production image

`apps/api/Dockerfile.production` (additive; the development `Dockerfile` is
unchanged) provides:

- `api`: `node apps/api/dist/main.js`, `NODE_ENV=production`, non-root 10001.
- `consumer`: `node apps/api/dist-runtime/scripts/consumer.js`, non-root 10002.
- `verifier`: `node apps/api/dist-runtime/scripts/policy-verifier.js`, non-root
  10003; no published HTTP port.

Build from the repository root:

```bash
docker build --target api      -f apps/api/Dockerfile.production -t audit-api-prod .
docker build --target consumer -f apps/api/Dockerfile.production -t audit-consumer-prod .
docker build --target verifier -f apps/api/Dockerfile.production -t audit-verifier-prod .
```

`pnpm -C apps/api build:runtime` compiles `src` + `scripts` to `dist-runtime`
via `tsconfig.runtime.json`; production does not depend on `tsx`. The image
contains no `.env`, private key or management credential. `APP_ROOT=/app` and
the copied `config/`/`docs/schemas/` make relative runtime paths work.

## CI

`.gitlab-ci.yml` includes the owner-provided `platform/deploy-templates` template
(not inspected here without GitLab credentials; the moving `main` ref should be
pinned for reproducibility) and adds blocking jobs for `pnpm audit
--audit-level=high`, strict OpenSpec validation, console typecheck/unit/lint/
build and a Docker-in-Docker image-build verification. No deployment job is
added by this repository. Integration-service jobs are intentionally not added:
there is no disposable PostgreSQL/RabbitMQ/Keycloak provisioning in CI and
persistent services are forbidden; the required isolated DevOps variables are
documented in the CI comments.

## Residual risks

- Startup-only enforcement; post-startup policy drift is not detected.
- `T14` key custody/rotation/revocation/recovery and production authorization
  remain open; production is not claimed.
- Same-uid development mode retains the documented external-lock residual.
- Compose/service wiring, UID/ACL provisioning and the B1 gate authority
  decision remain owner/DevOps actions.
