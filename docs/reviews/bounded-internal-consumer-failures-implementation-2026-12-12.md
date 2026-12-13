# Bounded Internal Consumer Failures — Implementation Evidence (2026-12-12)

> **Status:** implementation evidence only. This document is **not** owner
> acceptance and does not close any production blocker. It records the
> verified implementation state for the owner-approved OpenSpec change
> `bounded-internal-consumer-failures`.

## Implementation status

- **29 / 33 tasks complete.**
- Intentionally open:
  - **1.1** owner approval/acceptance is not marked by the implementer.
  - **3.10** unchecked: the Compose consumer still starts through
    `consumer:start`, bypassing the host verification gate. This is an owner
    decision; `infra/docker-compose.yml` was not changed.
  - **5.5** unchecked: the classic rejecting-DLQ fixture and the temp-bind
    restart test demonstrate at-least-once retention and restart survival, but
    the Compose bypass (H5/3.10) and owner acceptance remain outstanding.
  - **5.6** independent QA/security reviews are outside the implementer role.

## Policy attestation H5 Phase 1 remediation (2026-12-13)

Scope: the OpenSpec change `policy-attestation-verifier` authorizes the
protocol core only (`apps/api/src/broker/policy-attestation.ts`,
`policy-challenge-store.ts`, `policy-consumer-verification.ts`,
`policy-verifier-loop.ts`, their unit tests and
`docs/schemas/policy-attestation.v1.schema.json`). It does not authorize
consumer/API/Compose wiring, `consumer:start` changes or a runtime policy gate.

Corrected evidence against the independent review findings:

- **Signed failure path:** a challenge/config binding mismatch now signs the
  challenge's `expected` with `observed: null` and `reason: binding_mismatch`;
  the verifier's configured binding is not disclosed. A verifier-produced
  failure verifies end to end with `verifyPolicyAttestation`.
- **Retention and cleanup:** each iteration runs bounded cleanup before listing;
  `writeAttestation` reclaims expired documents and retries capacity once;
  unexpired attestations remain until their signed expiry.
- **Hostile entries:** listing skips symlinks, oversized/malformed documents,
  non-regular entries and traversal names per entry; cleanup removes stale
  hostile entries without following symlinks, tolerates `ENOENT` races and caps
  entries per pass.
- **Startup helper:** the unverified "first attestation" helper is replaced by a
  consumer-side helper that filters by challenge/instance, verifies
  signature/key/binding/expiry/sequence and returns the highest-sequence valid
  attestation or a bounded timeout.
- **Lock and shutdown:** the lock carries an ownership token; release opens the
  lock with `O_NOFOLLOW|O_NONBLOCK`, `fstat`s a regular file, bounds the read,
  atomically renames it to a tombstone, re-reads the tombstone and removes it
  only when the token matches, restoring a replacement instead of deleting it.
  Partial acquire failures remove the lock they created. `stop()` awaits the
  in-flight iteration and the sequence `idle()` tail before releasing the lock.
- **Keys and directories:** private keys require exact `0400`/`0600`, are opened
  with `O_NOFOLLOW` and `fstat`ed; the public keyring rejects private-key
  material and group/world-writable files; pre-existing directories must be real
  `0700` directories owned by the expected uid; document modes are applied on
  the open handle.
- **Verification:** `lastAcceptedSequence` is validated, the maximum challenge
  lifetime and timing relationships are enforced, the signer rejects expired
  challenges and `success` with a reason, and the monotonic tracker derives its
  deadline from the signed `expiresAt`.
- **Failure taxonomy:** `internal_error` is removed; `broker_unreachable`,
  `policy_missing`, `policy_mismatch` and `fingerprint_mismatch` are mapped from
  a bounded `PolicyProbeError`; every declared code has a behavioural test.
- **Rate limiter:** retained windows are bounded by a global entry cap with
  expired-window eviction.
- **Strict parsing and contract:** policy documents parse through
  `parseStrictJson`; the canonical schema and a shared fixture matrix are
  validated by Ajv 2020-12 and against the runtime validators.
- **Documentation and decision register:** `docs/security.md` §6.1,
  `docs/development.md` §2.4 and the open `T14` signing-key lifecycle item are
  updated; no ADR status changes and no exactly-once/R-02/R-03 claim is added.

Verification run (2026-12-13, after the QA/security re-review fixes):
`pnpm -C apps/api test:coverage` — 119 test files passed, 16 skipped; 2124 tests
passed, 76 skipped; coverage 100% statements (4336/4336), branches (2818/2818),
functions (806/806) and lines (4252/4252), with 111 files fully covered and 4
empty files skipped. `pnpm typecheck`, `pnpm lint`, `pnpm contract` and
`openspec validate --strict --all` pass. The 100% figure covers the first-party
`apps/api/src` production input; `apps/api/scripts/**` and test support remain
pre-existing non-production exclusions under decision C-07.

Additional re-review corrections in this pass:

- Unreadable (`EACCES`/`EPERM`/`EIO`) entries are mapped to a bounded
  `UNREADABLE` store error, skipped per listing and aged during cleanup.
- Cleanup removes aged empty directories and other non-regular entries, validates
  a document before trusting `expiresAt`, ages by the older of mtime/ctime and
  bounds far-future documents with a maximum retention age.
- Lock release uses an atomic tombstone rename with token re-read and restores a
  replacement instead of deleting it; partial acquire failures remove the lock
  they created. Sequence reads are `O_NOFOLLOW|O_NONBLOCK`, exact `0600`, bounded
  and strictly parsed.
- Store writes and public cleanup are serialized; the default limiter is 8 per
  30 s with a global entry cap. The previous "write mutex" claim is corrected.
- Configured challenge lifetime and post-probe signing time are enforced; the
  loop skips/removes `lifetime_exceeded` and slow-probe-expired challenges.
- Binding text rejects Unicode format/bidi controls and counts code points.
- The consumer helper accepts only signed `success`, resets the required
  caller-supplied tracker at start and advances it only on success.

Git status/diff summary (not staged or committed): only the Phase 1 protocol
core, its specs, the canonical policy-attestation schema, contract fixtures/tests
and documentation were changed. No Compose/`.env`/`main.ts`/`app.module.ts`/
database/`openspec/specs/` change was made; the B1 implementation-evidence
document itself was updated, but no B1 production/runtime code, tasks or broker
behavior changed; the B1 harness/tests/evidence were corrected. No
policy-attestation private key material was added.

The independent QA and security re-reviews completed and identified the
blocker/high/medium findings addressed above. Final security verdict: no
blocker/high/medium remains; closure is acceptable on the documented Phase 1
threat model. Final QA verdict: closure was conditional on qualifying the
single-active requirement; the requirement now guarantees single-active only
for cooperating verifiers and documents the external same-uid double-insertion
residual, so the condition is met. Task 7.3 is closed by the orchestrator. The
external-lock residual and the open `T14` key-lifecycle decision remain for
owner acceptance; this document does not claim owner acceptance, Phase 2
completion or completion of task 3.10.

## Verification counts (final run, 2026-12-13)

- API unit suite: **119 test files passed, 16 skipped; 2124 tests passed, 76 skipped.**
- Coverage (Vitest v8, global and per-file 100%, `apps/api/src` production input):
  - Statements **100% (4336/4336)**
  - Branches **100% (2818/2818)**
  - Functions **100% (806/806)**
  - Lines **100% (4252/4252)**
  - `111 files fully covered; 4 empty files skipped.`
  - `apps/api/scripts/**` and test support remain pre-existing non-production
    exclusions under decision C-07.
- Root `pnpm typecheck`: pass.
- Root `pnpm lint`: pass.
- `pnpm contract`: pass.
- `openspec validate --strict --all`: pass (strict validation run after the documentation update).
- Disposable RabbitMQ suite: **2 files, 22 tests passed** (corrected run,
  2026-12-13; see below).

## Isolated RabbitMQ 4.4.1 evidence (corrected run, 2026-12-13)

- Image pin
  `rabbitmq:4.4.1-management@sha256:d74949457982b2e9d353f8c983f6b490b3b19b83c75209761c338df4c886fc52`
  - `EVIDENCE image-id=sha256:d74949457982b2e9d353f8c983f6b490b3b19b83c75209761c338df4c886fc52`
  - `RepoDigests=rabbitmq@sha256:d74949457982b2e9d353f8c983f6b490b3b19b83c75209761c338df4c886fc52`
  - platform `linux/amd64`.
  - The digest-pinned pull could not complete in this environment (Docker Hub
    returned `403 Forbidden` for the manifest HEAD). The harness recorded
    `image-pull=local-verified` only because the local image's `RepoDigests`
    contained the pinned `rabbitmq@sha256:d749...` reference; a missing or
    mismatched RepoDigest fails the run closed. The previous image-ID comparison
    is no longer the preflight.
- Private network `audit-disposable-net-1043828-1797157235460`
  - ID `68d7bf865cd92eb62c9c0cfbd5699aeb1cbda6afb43aa6a57089db087947cd54`.
- Container `audit-disposable-1043828-1797157235460`
  - ID `3aee06ce8d17311995ae4e79b772dc0faa39b75cc9cfe62ec9f4404148b8c26a`.
  - temporary host bind data directory (test-only fixture, removed after the
    run; no Docker volumes), fixed loopback ports chosen at startup
  - management `38319`, AMQP `33547`
  - label `audit.disposable=bounded-internal-consumer-failures`.
- Mounts: `bind-mounts=2 volumes=0 harness-volumes=0`; destinations
  `/etc/rabbitmq/advanced.config` and `/var/lib/rabbitmq`. Every `.Mounts` entry
  was a bind mount and `docker volume ls --filter
  label=audit.disposable=bounded-internal-consumer-failures` returned none.
  The pre-existing dangling anonymous volumes from earlier failed harness
  attempts (11 observed in this environment, none harness-labelled or created by
  this run) remain outside this run and are untouched; deleting them requires
  explicit owner approval.
- Fixture modes: data directory `0777`, advanced config `0644`. Both are random,
  non-secret, disposable bind paths; the world-writable data directory is
  required because the container's rabbitmq uid differs from the host user, and
  the world-readable config must be readable by that uid. They are removed after
  the run.
- Advanced configuration: temporary host file mounted read-only at
  `/etc/rabbitmq/advanced.config`, removed after the run.
  - Content: `[{rabbit,[{dead_letter_worker_publisher_confirm_timeout,1000}]}].`
  - Effective value verified before the suite and again after restart with
    `rabbitmqctl eval
    'application:get_env(rabbit, dead_letter_worker_publisher_confirm_timeout).'`
    → `{ok,1000}` (`EVIDENCE restart-confirm-timeout={ok,1000}`).
  - RabbitMQ 4.4.1 default: **180000 ms**; the earlier investigation observed
    about **179.3 s** between the failed transfer and the retry.
- Feature flags: `rabbitmqctl enable_feature_flag all` returned success
  (`EVIDENCE feature-flags=enabled-ok`), then
  `rabbitmqctl list_feature_flags --formatter json` reported
  `enabled=34/34 stream_queue=enabled`. A non-zero enable now fails the run
  unless the output contains exactly an “already enabled” message, and the
  broker state is re-read and every flag must be enabled regardless of the
  enable command's exit status.
- Suite: **2 files, 22 tests passed**; cleanup
  `containers=0 networks=0 volumes=0 failures=0`, both temporary host paths
  removed.

### Settlement and retry evidence

- Poison reject: **terminal deliveries 3**, `x-delivery-count` sequence
  `[1,1,2]`, delivery limit 2, DLQ messages `1`. The header lags the attempt
  index by one on the first return.
- Connection-loss redelivery: `[1,1,2]`, limit 2, DLQ `1`.
- `basic.reject` delayed retry (`failed`, min 100 ms, max 300 ms):
  - attempt 1, header 1, expected 100 ms → **111 ms**
  - attempt 2, header 1, expected 200 ms → **206 ms**
  - attempt 3, header 2, expected 300 ms → **316 ms**
  - attempt 4, header 3, expected 300 ms (cap) → **312 ms**
- Process/connection failure redelivery:
  - attempt 1, header 1→1, expected 100 ms → **122 ms**
  - attempt 2, header 1→2, expected 200 ms → **206 ms**
- `nack(requeue=true)` with a `failed` retry policy: the queue's effective
  `policy` matched the created retry policy
  (`it.retry-policy.55c6207dd401424693dfc157cf03671b`) before the timing
  assertion. Header `1→1`, elapsed **44 ms** (below the 500 ms minimum),
  DLQ `0`.
- Shared budget interleaving (reject + connection close + connection close):
  `x-delivery-count` `[1,1,2]`, limit 2, DLQ reached.
- Process termination: a child Node consumer received an unacked delivery and
  was `SIGKILL`ed twice; the broker redelivered and the final header advanced
  to `2` (`first=1`, `second=1`, `final=2`).
- Broker redelivery with an in-memory synthetic dedupe:
  `EVIDENCE broker-redelivery-synthetic-dedupe in-memory=true db-backed=false
  queue-messages=0 dlq-messages=0`. This disposable check is **broker-only and
  in-memory**; it is not database idempotency and does not create an event row.
  Real DB-backed idempotency is covered by
  `apps/api/test/integration/vertical-slice.integration.spec.ts`
  (`commit-without-ack crash redelivery`, `redelivery after commit`), and
  dependency-pause settlement by `apps/api/src/ingestion/consumer.spec.ts`
  (`pauses, cancels, requeues and resubscribes`). Task 5.2's broker-semantics
  evidence and the real storage/pause evidence therefore come from different
  suites; the disposable harness must not be read as storage proof.
- Unavailable DLX: source messages `2`, DLQ `0` — source retention verified.
- Full/classic DLQ evidence (`x-max-length=1`, `x-overflow=reject-publish`):
  - A **quorum** DLQ overshot to `2` messages (soft bound; not a true rejecting
    fixture), IDs `msg.1ab4cd5b4c48417caa713a13d1044d28`,
    `msg.a9794131ab004918b23574d1c1284865`.
  - A **classic** DLQ rejected the second transfer: the first dead-letter filled
    it, the second was retained in the quorum source. After the first was
    consumed, the dead-letter worker recovered the second **automatically**
    (`auto-recovered=true`, `broker-restarted=false`, `app-restarted=false`,
    `manual-re-drive=false`) with `x-death.reason=rejected`. The latest
    independent run observed **11282 ms** total settle window; a post-fix rerun
    observed **9011/1296 ms**; earlier runs observed **9607/1800 ms**,
    **7981/1413 ms**, **9124/1629 ms** and
    **6350/399 ms** (total / after-capacity). Across these observations the
    interval is roughly **6.3–11.3 s total** and **0.4–1.9 s after capacity**; the
    **998 ms** figure is a separate earlier restart observation. The effective
    `{ok,1000}` setting is the authoritative configured timeout; all of these
    intervals include worker scheduling and queue-stat detection and are
    **not** a direct timeout measurement. The disposable test's total-window
    assertion is **30 s** for scheduling/stat overhead; the post-capacity
    assertion stays **5 s**. No duplicate was observed in this
    run; exactly-once is still not claimed.
  - A **quorum source** at `x-max-length=1` with `x-overflow=reject-publish`
    confirmed and retained both messages (`second-confirmed=true`, `messages=2`,
    `note=quorum-soft-bound`); the bound is soft for this case.
  - A **classic source** with the same arguments provided the actual
    backpressure signal (`second-confirmed=false`, `messages=1`,
    `note=reject-publish-nack`). A mandatory return was not emitted, so the
    nack is the observed rejection signal.
  - With the temporary host bind data directory, a `docker restart` preserved
    the first DLQ message and the retained source message
    (`restart-after-state queue=1 dlq=1 data-dir=temp-bind`). The effective
    timeout was re-verified after restart (`restart-confirm-timeout={ok,1000}`)
    and the container ID was unchanged
    (`3aee06ce8d17311995ae4e79b772dc0faa39b75cc9cfe62ec9f4404148b8c26a`).
    The DLQ was consumed until both unique IDs were observed, allowing either
    order and duplicates: IDs `msg.7822df5a340548b98ea30d008a503e85`,
    `msg.4da0bcebd0ea468d864982cc3fac6676`; observed order was the same as the
    published order, duplicates `0`, `x-death=rejected`,
    `app-restarted=false`, `manual-re-drive=false`. Restart survival and
    automatic recovery are demonstrated in the disposable test; the bind
    directory is a test-only fixture, not a production volume. 5.5 remains
    blocked by H5/owner acceptance and T6 remains open.

## Policy and least privilege

- Policy apply/verify succeeded with the exact
  `POLICY_MANAGER_PERMISSIONS`:
  `{"configure":"^$","write":"","read":""}` and the `policymaker` tag.
- The policy manager could read/write/delete policies but received 401/403 on
  users, permissions and queue/exchange configuration, including
  `PUT`/`DELETE /api/queues/%2F/audit.events.ingest`.
- RabbitMQ's `policymaker` tag is vhost-wide for policy targets: the configure
  regex cannot narrow which policy patterns the account may write. `^$` is the
  minimum that still permits policy apply/verify and prevents topology/user
  management. This is documented in `docs/messaging.md`, `docs/security.md` and
  `docs/development.md`.
- Producer and consumer accounts remain tag-less and receive 401/403 on policy
  endpoints.
- Existing queue and message preservation: policy creation preserved queue
  messages `1`; existing-policy merge preserved `max-length` and
  `max-length-bytes`.
- Audit journal: creation/existing `0600`, symlink rejection, fsync, and
  write-failure-before-mutation are covered by unit tests. The disposable suite
  removes its temporary audit directory in `afterAll`.

## Security remediation evidence

- Delivery-tag reuse is guarded by `{delivery, generation}` tracking and object
  identity checks; stale completions do not ack/reject/pause a recycled tag.
- Queue safety arguments are verified: `x-dead-letter-exchange`,
  `x-dead-letter-routing-key`, `x-dead-letter-strategy=at-least-once`,
  `x-overflow=reject-publish`, `x-max-length`, `x-max-length-bytes` and the
  positive delivery limit.
- The selected policy must be the managed policy or in the ownership allowlist,
  and the effective definition and metadata (pattern/priority/apply-to) must
  match the expected plan.
- Deterministic policy conflicts fail fast; only visibility errors retry.
- Initial fetch, PUT failure, verification failure, and verify audit-write
  failures all produce accurate audit outcomes or an incomplete-audit error.
- Queue enumeration is paginated (`items` page shape) so blast-radius checks
  see more than the first 100 queues.

## Remaining owner gates

1. **B1 / 5.5** — the classic rejecting-DLQ fixture demonstrates at-least-once
   source retention and automatic later transfer at an explicitly configured and
   verified settle timeout (`{ok,1000}` before and after restart); a quorum
   `x-max-length` is a soft bound. The temp-bind disposable harness demonstrates
   that the pending transfer and both messages survive a `docker restart` and
   recover automatically without an application restart. The corrected suite is
   **2 files, 22 tests passed**, with `bind-mounts=2 volumes=0`, no harness
   volumes, and the pre-existing dangling anonymous volumes (11 observed, none
   created or labelled by this harness) untouched. The
   bind directory is a test-only fixture, not a production volume. 5.5 remains
   unchecked because H5/Compose bypass and owner acceptance are outstanding;
   T6 remains open.
2. **H5 / 3.10** — the policy-attestation protocol core is implemented and
   covered (challenge/attestation store, Ed25519 signing and verification,
   ownership-tokened lock, graceful shutdown, bounded cleanup, verified
   consumer-side startup helper and canonical document schema); consumer, API
   and Compose integration remain Phase 2 and require a separate approved
   change and the open `T14` key-lifecycle decision. The Compose consumer
   therefore still bypasses the host verification gate and wiring it in is an
   owner decision. The independent QA/security re-reviews completed and their
   findings are addressed; task 7.3 is closed, with the external-lock residual
   and the open `T14` key-lifecycle decision remaining for owner acceptance.
3. **1.1 / 5.6** — owner acceptance and independent QA/security reviews.
4. Add the dedicated policy-manager credentials to the real `.env.operator` and
   provision the account on the persistent development broker; obtain explicit
   owner authorization before applying any policy to the existing broker.
5. Pre-existing dangling anonymous Docker volumes remain untouched (11 observed
   in this environment; none carries the harness label and none was created by
   this run). They were **not** deleted; removing them requires explicit owner
   approval. The earlier note's “six” undercounted the current set.
