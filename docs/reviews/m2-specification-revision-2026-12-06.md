# M2 Specification Revision — Independent Review Record (2026-12-06)

- **Change:** `implement-audit-event-ingestion` (M2)
- **Status:** Revised, independently reviewed, and **ready for final owner and
  ChatGPT approval**. No implementation is authorized.
- **Branch:** `master` at
  `13be32055f07ca6e839645ebd4d9a9b7e8dd1405`, tracking its origin.
- **Scope of this record:** the specification revision and its independent
  reviews. This is not an implementation acceptance, not an ADR approval and
  not a production-readiness statement.

## 1. Scope and constraints

The revision covers
`openspec/changes/implement-audit-event-ingestion/` (proposal, design, tasks,
six delta specs), `docs/decision-register.md` and this review record. No
application source, package manifest, dependency installation, migration,
Compose file, container or infrastructure was changed. All 12 ADRs remain
**Proposed**. All implementation tasks remain unchecked. Nothing was staged,
committed, pushed, reset, rebased or branch-switched.

## 2. Owner decisions applied

| ID | Decision | Record |
|---|---|---|
| R-05 | Event content hash after normalization, validation, redaction and unresolved-identifier removal; differences only in removed/masked values are equivalent; first persisted event authoritative; documented residual | `docs/decision-register.md` §4 |
| C-01 | Least-privilege development broker accounts: `audit-bootstrap` provisions only; `audit-producer-dev` publishes only; `audit-consumer-dev` consumes only; no runtime administrator; no `impersonator` | Register §4 and the M2 specs |
| C-02 | Idempotent rejection identity with domain-separated, tagged length-prefixed key; `reason` excluded; unique key; `ON CONFLICT DO NOTHING`; new-row-only budget; duplicate acknowledged after durable confirmation | Register §4 and the M2 specs |
| C-03 | Exact `canonicalize@5.1.0`; strict parsing before canonicalization; no bespoke JCS | Register §4 and the M2 specs |
| C-06 | Broker `max_message_size = 1048576` (1 MiB, broker-level); application limit 65,536 bytes; residual 64 KiB–1 MiB documented | Register §4 and the M2 specs |
| C-07 | Coverage boundary: every production `apps/api/src` file included; test support/development scripts are non-production thin wrappers; no production-source exclusion, ignore directive or threshold reduction | Register §4 and design §11 |
| T1, T5, R-01, R-02, R-03, R-06 | Remain open/residual production conditions; no silent resolution | Proposal/design non-claims |

## 3. Revisions applied

### C-01 — least-privilege RabbitMQ accounts

- Three dedicated accounts with least-privilege permissions; administrator used
  only by `audit-bootstrap`.
- Topology (exchange, quorum queue, bindings, DLX/DLQ) provisioned before
  runtime startup; consumer passively verifies with read-only permissions and
  never declares/binds/deletes.
- Runtime `AMQP_CONSUMER_URL` username must be exactly `audit-consumer-dev`;
  startup rejects bootstrap, producer, default-administrator or any other
  username.
- Producer always sets `user_id`; broker validates against the authenticated
  connection username; missing/forged/unknown/mismatching identities rejected.
- Real AMQP/management-API permission tests specified; development identity
  remains separate from T1.

### C-02 — idempotent rejection persistence

The exact key is:

```
domain             = UTF-8("audit-rejection:v1")
principalComponent = 0x01 || uint32BE(len(principalUtf8)) || principalUtf8
                     when present
                   = 0x02 when missing
messageIdComponent = 0x01 || uint32BE(len(messageIdUtf8)) || messageIdUtf8
                     when present
                   = 0x02 when missing (content-level fallback)
rawBodySha256      = 32-byte SHA-256 of the raw body

rejectionKey = SHA-256(domain || principalComponent ||
                       messageIdComponent || rawBodySha256)
```

- `reason` is diagnostic only and is not in the key; a classification change
  does not create a second row.
- Unique `rejectionKey`; `INSERT ... ON CONFLICT DO NOTHING`; read-back and
  confirmation of the existing durable row before duplicate acknowledgement.
- Budget increments only on a newly inserted row; duplicates do not inflate it.
- Distinct bodies/message IDs remain distinct; missing-message-ID fallback
  collapses identical bodies from the same principal. Missing principal plus
  missing message ID is an explicitly documented unattributed collapse.
- Raw payload bytes are never stored. `bodySha256`/`rejectionKey` are restricted
  to ingestion/operations and are excluded from API/log/metric exposure.

### C-03 — strict parsing and canonicalization

- Exact `canonicalize@5.1.0`; no bespoke JCS; provenance, lockfile integrity,
  license and available SLSA evidence verified at installation.
- Exact `@humanwhocodes/momoa` (currently `3.3.13`) strict parser; AST walk
  detects duplicate keys before object materialization.
- Rejects invalid UTF-8, invalid JSON, duplicate keys at any depth, lone
  surrogates, non-finite numbers including `1e400`, and non-JSON values before
  canonicalization.
- RFC 8785 behavior, official Appendix B vectors and project vectors for
  duplicate keys, Unicode, numeric boundaries, property ordering and malformed
  input.

### C-04 — decision register

`docs/decision-register.md` records R-05 with the owner, date, first-persisted
authority and residual, and records C-06 plus the M2 specification decisions
C-01, C-02, C-03 and C-07. It does not change any ADR.

### C-05 — pause and recovery

- PostgreSQL/rejection-store outage: cancel, `nack(requeue=true)`, bounded
  backoff, passive topology verification, resubscribe; no dead-lettering.
- Broker outage: no ack before durable persistence; bounded reconnect; passive
  verification; resubscribe; normal redelivery classification; connection-loss
  and delivery-count metrics/alert.
- Hard rejection budget: pause, keep messages in broker, no auto-delete,
  no auto-increase, no auto-resume; operator review or future approved archival
  only.
- Invalid message: safely redacted rejection, ack after durable insert or
  idempotent duplicate determination, no consumer pause.
- Topology mismatch: fail startup, never delete/recreate/alter, explicit
  operator/administrator repair.

### C-06 — broker maximum message size

- Broker-level `max_message_size = 1048576`; application limit 65,536 bytes.
- 65,537-byte body delivered and rejected by application validation; body above
  1 MiB refused by the broker before delivery with a channel exception.
- Effective broker value verified through diagnostics/management API.
- Residual 64 KiB–1 MiB interval documented; not described as per-queue or
  pre-delivery enforced for that interval.

### C-07 — privilege and coverage

- Runtime `DATABASE_URL` username exactly `audit_app`; startup rejects
  `POSTGRES_USER`, `audit_migrator`, superuser or any other username.
- Migration commands require `DATABASE_MIGRATION_URL` and fail closed if
  absent; no runtime-URL fallback.
- `NODE_ENV=production` refuses development `CREATEDB`.
- Operator/test credentials (`AMQP_BOOTSTRAP_URL`, `RABBITMQ_MANAGEMENT_URL`,
  `AMQP_PRODUCER_URL`, `POSTGRES_USER`, `RABBITMQ_DEFAULT_*`, DB bootstrap)
  are outside the runtime schema/environment; runtime `process.env` is tested.
- Producer publish-lifecycle state machine is covered in `apps/api/src`; only
  thin CLI/test wrappers remain outside.
- Every production `apps/api/src` file is in the 100% coverage input; no
  production-source exclusion, ignore directive or threshold reduction; the
  `.gitlab-ci.yml` coverage job remains mandatory.

## 4. Independent reviews

### 4.1 QA reviewer

- **Requested model:** `opencode-go/claude-haiku-5-5`
- **Reviewer-reported model:** `claude-haiku-5-5` (provider `opencode-go`)
- **Skills reported loaded:** `spec-workflow`, `audit-service-backend`,
  `openspec`
- **First verdict:** READY WITH REQUIRED CORRECTIONS
- **Final verdict:** **READY FOR FINAL OWNER APPROVAL**

The first pass found a fail-open SQLSTATE default, an incomplete R-01
indeterminate-actor rule, coverage/producer-boundary ambiguity, a missing CI
statement, bootstrap-credential exposure, and unattributed-collapse/residual
documentation gaps. It also found depth timing, schema free-form wording,
configurable-limit bounds, write-rate pause, rejection-store outage evidence,
missing log/migration/unknown-account tests, rejection-key property/mutation
coverage, canonical-document drift, owner-decision registration, AC-01 partial
mapping, broker wording, oversize failure mode, broker-size verification and DB
bootstrap principal gaps. The final pass verified the corrections and the
exact-username hardening, then returned READY.

### 4.2 Security reviewer

- **Requested model:** `opencode-go/gpt-6-luna`
- **Reviewer-reported model:** `gpt-6-luna`
- **Skills reported loaded:** `audit-service-backend`, `openspec`;
  `spec-workflow` load was attempted but denied by role permission and was not
  loaded.
- **First verdict:** READY WITH REQUIRED CORRECTIONS
- **Final verdict:** **READY FOR FINAL OWNER APPROVAL**

The first pass required recording C-06, synchronizing canonical R-05/R-01 and
persistence documentation, resolving the `audit_archiver` deferral,
correcting `.env.example` credential placeholders, fixing the M2 API-exposure
test scope and adding migration rollback verification. The follow-up required
removing the migration-URL fallback and explicitly excluding the synthetic
producer credential from runtime configuration. All were addressed; the final
pass returned READY with no residual security finding.

## 5. Validation evidence

| Check | Result |
|---|---|
| `DO_NOT_TRACK=1 pnpm exec openspec validate implement-audit-event-ingestion --strict` | **Valid** |
| `DO_NOT_TRACK=1 pnpm exec openspec validate --all --strict` | **1 passed, 0 failed** |
| Delta requirements | 55 across six specs |
| Delta scenarios | 219 |
| Tasks | 87 unchecked, 0 checked |
| ADR status | 12/12 still **Proposed** |
| Application source / dependencies / migration / Compose changes | **None in this specification phase** |
| Staged / committed / pushed | **None** |

## 6. Git state

- Branch `master` at
  `13be32055f07ca6e839645ebd4d9a9b7e8dd1405`, tracking its origin.
- Tracked modifications: the eight pre-existing documentation/scaffold files
  plus `docs/decision-register.md`. The decision-register diff is this task's
  only tracked change.
- Untracked: the existing scaffold/OpenSpec tree and this review record.
- Nothing staged, committed, pushed, reset, rebased or branch-switched.

## 7. Residual risks and unresolved decisions

- **T1:** development-only identity; production producer authentication remains
  a production blocker.
- **T5/R-01:** no HMAC. An `UNRESOLVED` or indeterminate rejected actor
  identifier is masked; a payload labelled `USER`/`SERVICE` is a documented
  residual. Final treatment remains with T5.
- **R-02:** global rejection budget/pause; no per-producer isolation claim.
- **R-03:** acknowledgement after commit only; no post-commit durability claim.
- **R-06:** the batch-index re-check is recommended handling, not a resolved
  decision.
- **R-05:** masked/removed-only differences are equivalent; a deny-list change
  can produce a false conflict. Documented residual.
- **C-06:** the Compose/RabbitMQ configuration change and effective-value test
  are implementation work.
- **Unattributed rejection fallback:** missing principal and message ID can
  collapse identical bodies across unattributed publishers; no attribution or
  per-attempt claim.
- **T6/T9:** queue bounds, budgets, retry/alert thresholds remain development
  defaults pending owner/operations decisions.
- **O4/O6/T7/T10/T13:** environment/vhost, peak throughput/max batch, backup,
  toolchain and naming remain open.
- **Canonical documentation sync:** `docs/data-model.md`, `docs/security.md`
  and `docs/technical-team-review.md` are updated during implementation/archive
  (task 4.15), not in this specification phase.
- **`.env` split and `.env.example` placeholder replacement** are implementation
  work (task 1.3); the current file was not edited in this phase.
- **No implementation evidence yet:** broker permissions, parser/canonicalizer,
  migrations, coverage, logs and integration/outage tests are specified but not
  executed.

## 8. Verdict

**READY FOR FINAL OWNER AND CHATGPT APPROVAL.** Both independent reviewers
return READY on the current files. Implementation remains blocked until the
owner and ChatGPT approve the revised specification; no staging, commit, push,
branch change, production action or M2 implementation has occurred.
