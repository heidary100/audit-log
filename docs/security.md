# Security Architecture and Redaction Policy

> **Document status:** Proposed — authoritative for trust boundaries,
> producer identity, redaction, database roles, the threat register and
> residual risks. Last revised 2026-12-08 (M4 phase 2: labelled non-secret
> browser-console development fixtures, same-origin API rule and
> production-build rejection reconciled with M2/M3 statements; no policy
> change to the open decisions).

Two trust boundaries are defined deliberately. Ingestion and the REST API
are authenticated by different mechanisms and must not be conflated. A
diagram of both boundaries is in the
[technical-team review §11](technical-team-review.md#11-security-and-privacy-architecture).

## 1. Trust boundaries

### Boundary 1 — Producers → RabbitMQ → ingestion

- Producers authenticate to the **broker** (credentials and/or mTLS; the
  mechanism is an **[OPEN]** operations decision).
- Keycloak JWT validation does **not** authenticate RabbitMQ producers.
- Every message body is **untrusted input**: it is validated, size- and
  depth-limited, and redacted, and its contents never grant a capability.
- `source.*` and `actor.*` are **claims recorded for audit**, never proof of
  identity and never authorization inputs.

### Boundary 2 — Consumers → REST API

- Callers present a Keycloak bearer token over TLS; issuer, audience,
  signature (JWKS) and expiry are verified on every request.
- Access requires an audit-read role (placeholder `audit.read`). Realm,
  client, role names and the claim the roles are read from
  (`realm_access` vs. `resource_access.<client>`) are **[OPEN]**.
- The API is read-only.
- Health endpoints are unauthenticated; `/metrics` is unauthenticated but
  must be reachable only from the monitoring network (operations).

## 2. Trusted producer identity

- The service records `producerId` for every stored event and rejection,
  derived **only** from a broker-enforced mechanism (validated `user_id`, or
  routing-key topic authorization — [messaging.md §7](messaging.md),
  [ADR-0012](adr/0012-trusted-producer-identity.md)).
- A message without a trusted identity is rejected
  (`MISSING_PRODUCER_IDENTITY`); an identity not in the producer registry is
  rejected (`UNKNOWN_PRODUCER`). A client-supplied `user_id` is trusted only
  because, and only where, the broker validates it: no producer account may
  hold the `impersonator` tag, and this is proven by an integration test.
- **Federation `trust-user-id` caveat:** the RabbitMQ federation plugin strips
  `user_id` from upstream messages by default; enabling `trust-user-id` on an
  upstream link causes the downstream broker to accept upstream `user_id`
  values without local re-validation, making the upstream broker an additional
  trust boundary. Federation is **not** part of the MVP and must not be
  enabled unless explicitly approved with an upstream trust review
  ([messaging.md §7](messaging.md)).
- The registry maps each `producerId` to the `source.product` and
  `source.environment` values it may claim; anything else is rejected
  (`PRODUCT_NOT_AUTHORIZED`) and alerted.
- Batches are namespaced by `producerId`.
- **Query authorization:** M3 permits global `audit.read` access only with
  `NODE_ENV=development`, local infrastructure and synthetic data; production
  startup fails closed until product-level authorization (O1) is approved.
  Any future scoping must use `producerId` (or a registry mapping from it),
  never the body's `source.product`.

## 3. Append-only storage and database roles

- `audit_app` has `INSERT`/`SELECT` only on `audit_events` and
  `ingestion_rejections` — no `UPDATE`, `DELETE` or DDL. There are no mutable
  derived tables.
- Migrations run as a separate `audit_migrator` role; removal from hot
  storage is done only by the future archival job as `audit_archiver`
  ([data-model.md §6](data-model.md)).
- Tamper evidence (hash chaining/signatures) is a deferred option.

## 4. Redaction policy

**Never persisted:** passwords and password hashes; tokens of any kind
(access, refresh, session, API keys, OTP codes); authorization headers,
cookies, credentials, private keys; raw stack traces; values a producer's own
policy classifies as secret.

**Producer side (primary):** producers strip sensitive fields before
publishing and keep `error.message` free of secrets and stack traces.

**Service side (final gate) — decisions:**

| Aspect | Decision |
|---|---|
| Scope | Free-form objects only: `change.before`, `change.after`, `change.attempted`, `metadata`. Fixed contract fields are constrained by the schema (unknown keys are rejected outright) |
| Matching | Object **keys**, recursively, case-insensitive, ignoring `_`, `-` and `.`; substring match for long terms (`password`, `passwd`, `secret`, `token`, `apikey`, `authorization`, `cookie`, `credential`, `privatekey`, `sessionid`, `refreshtoken`), exact match for short ones (`pwd`, `otp`, `pin`, `cvv`). Over-redaction is accepted as fail-safe. The final list is configuration, reviewed at implementation |
| Action | **Mask, do not remove:** the value (of any type) is replaced by the string `"[REDACTED]"`, keeping the key as evidence that the field existed or changed |
| Record | Every masked or replaced value's RFC 6901 pointer is stored in `redactedPaths` and returned in the API envelope (`redactionApplied`, `redactedPaths`); original values are never stored or logged |
| Oversize | Bodies over 64 KiB, nesting over the depth limit, and strings over schema limits (e.g. `error.message` > 1,000) are **rejected, never truncated** |
| Value scanning | **None.** Key-based redaction cannot detect a secret under an innocuous key or inside free text, and semantic scanning is not claimed. This residual risk is owned by producers' sanitization |
| Rejections | Parseable rejected payloads undergo mandatory recursive deny-list key masking across the entire parsed JSON structure before storage. R-01 masking recursively walks objects and arrays and masks every `actor.identifier` with `"[REDACTED]"` when that object's actor is `UNRESOLVED`, missing or invalid, including rejected AUTHENTICATION payloads. A payload labelled `USER`/`SERVICE` is treated as established and is not masked; that remains a documented R-01 residual. Unparseable, oversized, or too-deep payloads retain only safe metadata, byte size, and permitted SHA-256 hash — never arbitrary raw request bytes ([messaging.md §5.2](messaging.md)) |
| Logs | Application logs never contain message bodies, snapshot values or rejected payloads; only identifiers, reasons and paths |

### 4.1 Rejection-store resource protection and backpressure

Recording classified rejections in `ingestion_rejections` protects the broker
DLQ from storing unredacted payloads, but requires explicit resource-protection
controls so a misconfigured or malicious publisher cannot exhaust PostgreSQL
storage:

1. **No raw request bytes:** `ingestion_rejections` never stores arbitrary raw
   request bytes. Parseable JSON payloads undergo mandatory recursive
   deny-list key masking across the entire parsed JSON payload before the row
   is written; unparseable, oversized, or too-deep bodies store
   `redactedPayload = null` alongside safe classification metadata, byte size
   (`bodySize`), and the permitted SHA-256 digest (`bodySha256`).
2. **Configurable ingress and rejection-storage budgets:** the service
   enforces configurable per-message ingress limits (`MAX_EVENT_PAYLOAD_BYTES`,
   `MAX_EVENT_JSON_DEPTH`) before parsing completes, together with
   configurable rejection-storage budgets (maximum active rejection-store size
   / row count and rejection write-rate thresholds) and Prometheus alert
   thresholds (`audit_rejection_store_rows`,
   `audit_rejection_store_budget_ratio`, `audit_ingest_rejections_total`).
   Concrete numeric storage-budget and rate limits are explicit
   owner/operations configuration decisions (**[OPEN]** pending organizational
   load and capacity inputs, O6/T6/T9) — never invented as hardcoded business
   constants.
3. **No acknowledgement without durable persistence:** if `ingestion_rejections`
   cannot durably commit a rejection record — whether due to a PostgreSQL
   outage, disk/tablespace exhaustion, or reaching a configured hard
   rejection-storage budget — the consumer **must not acknowledge** the
   corresponding RabbitMQ message and **must not silently drop** it.
4. **Safe consumer pause and end-to-end backpressure:** when the rejection
   store cannot accept writes, the consumer enters the safe pause procedure
   (`basic.cancel` + `basic.nack(requeue=true)` without closing the channel;
   [messaging.md §6](messaging.md)), preserving messages in
   `audit.events.ingest`. As the quorum queue fills toward its configured
   `max-length` / `max-length-bytes` limit under `overflow = reject-publish`,
   RabbitMQ issues negative publisher confirms (`basic.nack`) to producers,
   which must treat negative confirms and returned unroutable messages
   (`basic.return`) as publish failures ([messaging.md §8](messaging.md)).
5. **Explicit retention:** `ingestion_rejections` rows have explicit retention
   anchored on `receivedAt` (90-day hot window, removed only by
   `audit_archiver` under the verified archival/retention lifecycle or an
   operations-approved rejection retention window; [data-model.md §3](data-model.md),
   [retention.md §2](retention.md)).
6. **Blast radius — [OPEN] (R-02).** The budget is global and there is one
   shared consumer. One faulty or malicious producer that floods invalid
   messages can therefore exhaust the budget and pause ingestion for
   **every** producer. Once the queue fills, `reject-publish` backpressure
   reaches every product. The design protects evidence (nothing is dropped)
   at the cost of availability. Whether that trade-off is acceptable, or
   whether budgets, rate limits or queues should be per producer, is an
   open decision
   ([decision register](decision-register.md#3-raised-by-the-2026-12-06-documentation-review-untriaged)).

## 5. Attempted identities of unresolved actors

Users regularly type a password into the username field, so
`actor.identifier` on an `UNRESOLVED` actor may be a credential. No
key-based or semantic filter can tell. For `UNRESOLVED` actors the service
stores **no plaintext** identifier: accepted events remove it and record
`/actor/identifier` in `redactedPaths`. Identifier search is **deferred
(T5)**: `actorIdentifier` is not a v1 query parameter and has been removed
from the canonical OpenAPI. No raw, plaintext or keyed identifier lookup is
exposed. A future T5-approved change must define HMAC storage, key
management/rotation, the rejection-store treatment (R-01) and the contract
together before any identifier filter is added.

**Future T5 design sketch — not implemented and not authorized by M3.** It is
retained only as input to the T5 decision:

- A future scheme could store
  `actorIdentifierHmac = HMAC-SHA-256(key, NFC(identifier))` and remove
  `identifier` from the canonical event, recording `/actor/identifier` in
  `redactedPaths`.
- A future identifier lookup would need the same HMAC and would remain exact
  match; it must not expose plaintext or enable enumeration. The key would
  come from operations-owned secret management; rotation policy is
  **[OPEN]** and would break old lookups unless old keys are retained.
  `ACTOR_IDENTIFIER_HMAC_KEY` is not part of the current runtime environment
  (neither `.env.example` nor the runtime schema declares it), because T5
  remains unimplemented; the future key name and management are part of the
  T5 decision only.
- `USER`/`SERVICE` identifiers (identity established) are stored in plaintext
  as event data, but are **not** a search parameter in v1.
- **M2 mitigation — R-01 remains [OPEN]:** accepted events remove an
  `UNRESOLVED` identifier without HMAC (T5 is unsigned). Rejected parseable
  payloads recursively mask every nested/array object's `actor.identifier`
  with `"[REDACTED]"` when the actor is `UNRESOLVED`, or its type is
  missing/invalid so `USER`/`SERVICE` cannot be established. A payload
  labelled `USER`/`SERVICE` is treated as established and is **not** masked;
  that is a documented residual, not a claim that every typed password is
  detected. Whether the long-term treatment is masking, removal or HMAC
  remains to be decided with T5.

## 6. Dead-letter queue

The broker DLQ is a safety net that may hold raw, unredacted bodies
([messaging.md §5.3](messaging.md)): access is restricted to operations, every
arrival raises the alert `AuditDlqDepth`, and **no automatic replay, drain or
purge tool is provided** by this change. TTL and access policy are **[OPEN]**
(T6); retention is not reduced here. The service does not log or expose DLQ
bodies: metrics and the development dashboard are count/status only.

Unexpected internal processing failures may place the original message in the
DLQ. The sanitized internal-failure log and the label-free
`audit_ingest_internal_failures_total` counter deliberately contain no body,
SQL text, token, secret, stack or unrestricted exception message. Phase 2 adds
bounded `audit_policy_attestation_total{result=success|failure|timeout|error}`
and an `audit_policy_verifier_ready` gauge; their labels and health endpoints
carry no policy payload, key, credential or personal data. The isolated
RabbitMQ 4.4.1 acceptance test uses a **classic** rejecting DLQ fixture
(`x-max-length=1`, `x-overflow=reject-publish`): the first dead-letter fills
it, the second is retained in the quorum source, and after the first is consumed
the dead-letter worker retries automatically at
`dead_letter_worker_publisher_confirm_timeout` (default **180000 ms**, about
**179.3 s** observed). The disposable suite explicitly configures **1000 ms**,
verifies `{ok,1000}` with `rabbitmqctl eval`, and observes the second message
with its unique `messageId` and `x-death.reason=rejected` without a broker
restart, application restart or manual source re-drive. The latest independent
run observed **11282 ms** total settle window; the post-fix rerun observed
**9011 ms** total and **1296 ms** after capacity; earlier runs observed
**9607/1800 ms**, **7981/1413 ms**, **9124/1629 ms** and **6350/399 ms** (total /
after-capacity). Across these observations the interval is roughly
**6.3–11.3 s total** and **0.4–1.9 s after capacity**; the **998 ms** figure is a
separate earlier restart observation. `{ok,1000}` is the authoritative
configured timeout; all intervals include worker scheduling/stat detection and
are not timeout measurements. The disposable test's total-window assertion is
**30 s** to include scheduling/stat overhead; the post-capacity assertion stays
**5 s**. An application restart is
only an optional immediate-recovery operator action. At-least-once may
duplicate; exactly-once is not claimed. The classic DLQ is a test fixture only;
production uses a quorum DLQ. A quorum `max-length` is a soft bound and can
overshoot, so it is not a true rejecting fixture; the same soft bound was
observed for a non-DLQ quorum source under `reject-publish` (two messages
retained), while a classic source nacked the second publish. The disposable
harness uses a
temporary host bind directory (a test-only fixture, removed after the run; not a
production volume); a separate `docker restart` test preserved the pending
transfer and both messages, and the worker recovered automatically after
capacity was freed (separate earlier restart observation: **998 ms**, no
application restart). Changing
DLX/strategy/queue arguments while unconfirmed dead-letter messages exist can
alter routing, retention and duplication; use an operator-safe procedure and
avoid changes while the DLQ is unavailable or full. T6
capacity/retention/access remains open. Sensitive real-application data is not
authorized for a pilot until DLQ retention/access and producer sanitization are
explicitly reviewed.

## 6.1 Policy attestation protocol core (H5, Phase 1)

This section documents the protocol core added in `apps/api/src/broker/`
(`policy-attestation.ts`, `policy-challenge-store.ts`,
`policy-consumer-verification.ts`, `policy-verifier-loop.ts`) and the canonical
document contract `docs/schemas/policy-attestation.v1.schema.json`. Phase 2 wires
the protocol into a dedicated verifier process and the consumer startup gate
(`scripts/policy-verifier.ts`, `scripts/consumer.ts`); the API and the
development Compose stack are unchanged, and Compose/service wiring remains a
separate DevOps change.

- **Trust boundaries.** The consumer writes a short-lived challenge into a
  consumer-writable/verifier-read-only directory. A single active verifier reads
  it, performs its own read-only policy observation, and writes a signed
  success or bounded-failure attestation into a verifier-writable/
  consumer-read-only directory. The challenge is untrusted input: the verifier
  configuration, never the challenge, determines the expected environment,
  broker cluster, vhost, queue and policy fingerprint. A challenge whose
  expected binding differs from the verifier configuration receives a signed
  `binding_mismatch` failure bound to the **challenge's** expected binding with
  `observed: null`; the verifier's configured binding is never disclosed.
  Challenge bindings are untrusted consumer display data: they must not carry
  personal data, and a signed failure persists them only until the cleanup age.
  Attestations should be `0600` unless an operator deliberately accepts
  directory-readable files.
- **Keys.** The operator-only Ed25519 private key lives in a mounted secret file.
  The loader opens it with `O_NOFOLLOW`, `fstat`s the open handle, requires a
  regular file, reads at most 16 KiB, and accepts only exact modes `0400` or
  `0600`. Symlinks are not followed; Kubernetes-style symlinked secret mounts
  must be copied to a regular file or projected as a regular file. The parent
  directory must be a real non-symlink directory, not group/world writable, and
  owned by root or the current uid (a `/run/secrets`-style `0755` root-owned
  directory is acceptable). Consumers
  receive only a public keyring. The keyring loader rejects group/world-writable
  files and any PEM that parses or is labelled as private-key material. Key
  rotation is supported by `keyId`: multiple trust anchors may coexist; an
  unknown or removed `keyId` fails closed. Private keys never belong in consumer
  configuration, Compose environment or the repository. Key owner, custody,
  rotation, revocation and recovery remain the open `T14` decision.
- **Challenge and attestation volumes.** Both directories are resolved without
  intermediate symlinks: a configured path whose `realpath` differs from its
  resolved lexical path fails closed. They must be real `0700` directories owned
  by the expected uid (the process uid when available). Pre-existing directories
  with any group/world permission or a different owner fail closed. Challenge
  documents are `0600`, attestations `0600` (or explicitly `0644`), and both are
  size-bounded (8 KiB), strictly parsed (no duplicate keys, lone surrogates or
  non-finite numbers) and schema-validated. Writes are atomic (temp file, exact
  mode applied on the open handle before file fsync, exclusive link/rename,
  directory fsync); short writes are retried or fail, and a permissive umask
  cannot loosen the document mode. **Phase 1 enforces a same-uid model**: the
  consumer and verifier normally run as the same development identity, so the OS
  does not separate them. A real read/write separation requires distinct uids and
  operator-provisioned ACLs, which Phase 2 must design. The protocol requires a
  local filesystem with atomic create/rename semantics; network filesystems such
  as NFS are not supported because their lock and rename guarantees are
  different. A local `mkdir`/`chmod`/open race against a same-uid attacker
  remains an accepted operator-local limitation.
- **Retention, cleanup and hostile entries.** Each verifier iteration runs
  bounded cleanup before listing. Cleanup reclaims expired documents, stale
  malformed/orphaned files, stale symlinks, aged empty directories and other
  non-regular entries (FIFOs/sockets) without following symlinks, tolerates
  `ENOENT` races, caps the entries examined per pass and fsyncs the directory
  after removals. A document's expiry is trusted only after the challenge or
  attestation parser validates it; invalid and far-future documents are aged by
  the older of mtime and ctime so an attacker-set future mtime cannot defer
  reclamation, and a maximum document-retention age (default 5 minutes,
  matching the orphan age and the maximum challenge/attestation lifetime)
  bounds far-future expiry. Unexpired attestations are kept until their signed
  expiry so a consumer never races a keep-only-latest deletion. Listing skips
  unreadable entries
  (`EACCES`/`EPERM`/`EIO` mapped to a bounded `UNREADABLE` error), symlinks,
  oversized/malformed documents, non-regular entries and traversal names per
  entry, and challenges must be named exactly `<challengeId>.json` and are
  deduplicated, so one hostile file or misnamed copy cannot disable the verifier.
  `writeAttestation` reclaims expired attestations and retries the capacity check
  once. Non-empty directories are not recursively deleted (removal requires
  operator action) and can still consume the bound; empty directories and other
  non-regular entries are reclaimed after the orphan age. Challenge flooding is
  bounded by a per-directory file limit and a
  per-consumer-instance rate limiter (default 8 per 30 s, global entry cap 1024
  with expired-window eviction). In-process writes and public cleanup are
  serialized so concurrent capacity checks cannot both admit a write past the
  bound; cross-process writers remain an operator-local limitation. These bounds
  protect against cooperating or accidental writers, **not** a hostile process
  with directory write access; an adversarial boundary needs OS
  permissions/quotas or a separate transport, which Phase 2 must design.
- **Sequence state and single-active verifier.** The verifier holds an exclusive
  lock file carrying an ownership token. Release reads the lock from an open
  handle (`O_NOFOLLOW|O_NONBLOCK`, `fstat`, bounded read), verifies the token,
  atomically renames the lock to a tombstone, re-reads the tombstone and only
  removes it when the token still matches; a replacement that won the path is
  restored and never deleted, and an absent path is tolerated. A partial
  `chmod`/write/sync failure closes the handle and removes the lock this verifier
  created. The sequence state uses `0600` exactly, is read from an open handle
  with a post-read size bound and strict JSON parsing, and a non-`0600`
  constructor mode fails closed. Lock, sequence and key parent directories must
  be protected (`0700` or at least not group/world writable, expected owner);
  key loaders enforce the non-writable-parent check. The verifier allocates a
  durable monotonic sequence before signing each attestation. `stop()` clears
  the interval, waits for the in-flight iteration and every queued durable
  sequence write (`PolicySequenceState.idle()`), and only then releases the lock,
  so a successor observes a higher sequence with no duplicate. A missing,
  corrupt, loosened-mode or concurrent-owner state fails closed; the protocol
  never silently resets the sequence. Operator recovery: stop the verifier,
  confirm no process holds the lock, restore the sequence file from a known-good
  backup (or explicitly initialize a new sequence after accepting the reset
  risk), then restart. A stale lock is removed only after that confirmation.
  Single-active operation is guaranteed only for **cooperating** verifiers. An
  external same-uid actor that removes the lock and inserts two successors can
  displace the first successor into the release tombstone; the current code
  preserves one recoverable replacement but does not claim to restore the first
  successor in that two-actor case. Real isolation requires distinct uids,
  permissions or an advisory lock and is an accepted Phase 1 residual.
- **Replay and expiry.** Verification checks the Ed25519 signature over the
  canonical unsigned payload, nonce/consumer-instance/replica binding, the
  challenge's expected environment/cluster/vhost/queue/policy fingerprint,
  challenge and attestation expiry, clock skew, `sequence > last accepted`, a
  non-negative safe-integer `lastAcceptedSequence`, the configured and absolute
  maximum challenge lifetime, the attestation issue time against challenge
  expiry, key `keyId` and bounded document size. A malformed challenge returns
  `INVALID_CHALLENGE`; a challenge longer than the configured lifetime returns
  `INVALID_CHALLENGE`; the verifier loop skips and removes such a challenge with
  a bounded `lifetime_exceeded` status. The standalone signer rejects an
  already-expired challenge and a `success` result carrying a reason.
  Timing overrides reject unknown keys and enforce the documented relationships
  (watchdog and verification timeout within the interval, startup wait at least
  the interval, attestation TTL within challenge lifetime and at least the
  verification timeout plus clock skew, challenge lifetime at most 300 s). The
  verifier re-reads the current time after the probe, re-checks challenge expiry
  and skips/removes a challenge that expired during the probe; it never signs
  with a time captured before the probe. After acceptance, an in-process tracker
  derives a monotonic deadline from the signed `expiresAt`, bounded by the
  configured TTL, so a wall-clock rollback cannot extend validity and a
  near-expiry document does not receive a fresh full TTL.
- **Consumer startup verification.** A consumer-side helper
  (`policy-consumer-verification.ts`) accepts the store, challenge, public
  keyring, consumer instance, last accepted sequence, required expiry tracker and
  timeout. It filters by challenge and instance, verifies
  signature/key/binding/expiry/sequence, accepts only `result === 'success'`
  (signed failures keep polling), resets the supplied monotonic tracker at start
  and advances it only on an accepted success, and returns the highest-sequence
  valid attestation or a bounded timeout. Signed failures never seed freshness.
  The caller owns post-startup freshness and must keep evaluating the tracker.
  It needs no verifier-only state and is imported by the Phase 2 consumer
  runtime (`policy-attestation-consumer-runtime.ts`) used by
  `scripts/consumer.ts`.
- **Phase 2 distinct-UID limitation.** The distinct-UID contract is enforced by
  configured UID, mode and file-owner checks on the challenge/attestation
  directories, keyring, private key and state/lock parents, plus the production
  image `USER` directive. In distinct-UID mode it does not compare the process's
  actual uid (`process.getuid()` is used only to populate the explicit same-UID
  development mode), and cross-UID adversarial access is not exercised in unit
  tests; the checks prove configuration and on-disk metadata, not a live OS
  penetration test. Same-UID development mode is explicitly labelled and
  refused when `NODE_ENV=production`.
- **Bounded failure reasons and logs.** Failure reasons are a fixed enum
  (`broker_unreachable`, `verification_timeout`, `verification_error`,
  `binding_mismatch`, `policy_missing`, `policy_mismatch`,
  `fingerprint_mismatch`). A bounded `PolicyProbeError` maps
  `broker_unreachable`, `policy_missing`, `policy_mismatch` and
  `fingerprint_mismatch` onto the corresponding signed failure; a timeout maps
  to `verification_timeout`, an unexpected probe exception to
  `verification_error`, and a challenge/config mismatch to `binding_mismatch`.
  Every declared code is reachable and behaviourally tested. Audit/status events
  contain identifiers, sequence, result/reason and duration only; they contain
  no broker credentials, policy payloads, message bodies, personal data,
  exception messages, stacks or tokens.
- **Limitations.** A signature proves only that the verifier observed the
  policy at that point in time. It does **not** protect against a fully
  compromised consumer that holds direct RabbitMQ credentials, can change its
  own local configuration or can lie between verifier observations. Attestation
  is point-in-time evidence, not continuous enforcement, and it does not
  replace broker-side authorization, network policy or the operator-only
  policy-management boundary. The transport requires a local filesystem with
  atomic create/rename semantics; NFS-style network filesystems are not
  supported. No exactly-once, producer fault-isolation (R-02) or post-commit
  durability (R-03) claim is added.

## 7. Secrets handling

- Real secrets come from environment variables or a secret manager; the
  repository never contains them. `.env` is git-ignored; production
  configuration holds names and safe placeholders only (`example.invalid`,
  `change_me`, empty values). Production realm/client/identity values remain
  operations-owned (O7) and are never committed.
- **Runtime/operator split (M5).** Configuration is split into a git-ignored
  runtime `.env` (API/consumer values) and a git-ignored operator
  `.env.operator` (Compose interpolation for bootstrap, migration, RabbitMQ,
  Keycloak and the Grafana service). It is not mounted wholesale into any
  container. The API and consumer load only `.env`, the console receives only
  browser-facing values, and runtime validation strips the exact
  `RUNTIME_OPERATOR_ONLY_KEYS` list as defense in depth, so operator
  credentials are never loaded by runtime services. Compose maps only
  `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` to
  `GF_SECURITY_ADMIN_USER` / `GF_SECURITY_ADMIN_PASSWORD` on the Grafana
  service; missing values fail Compose interpolation, and an existing
  `grafana.db` password is not reset by an environment change. The legacy combined
  `apps/api/.env` is ignored by the API, consumer, Prisma, test and operator
  loaders. `AUDIT_CURSOR_HMAC_KEY` is a **real local runtime secret** (required,
  no fallback, generated into `.env` without printing it and never committed);
  it is distinct from the committed development-only synthetic fixtures below,
  and it is cursor signing (C-15), not the T5 identifier-HMAC scheme.
- **Policy-management credential separation.** Delayed-retry policy management
  uses a dedicated `audit-policy-manager` account with the `policymaker` tag
  only (no administrator) and no vhost configure permission (`^$`). RabbitMQ's
  `policymaker` tag grants vhost-wide policy management, so the configure regex
  cannot narrow which policies the account may change; `^$` does prevent it
  from creating, altering or deleting queues/exchanges and from managing users
  or permissions. Its management URL, username and password exist only in
  `.env.operator` (or an operator secret store) and are listed in
  `RUNTIME_OPERATOR_ONLY_KEYS`; the API and consumer runtime strip them. The
  ordinary producer/consumer AMQP accounts are tag-less and cannot use the
  management API. The one-shot installer (`broker:policy:apply`) and the
  read-only `broker:policy:verify` gate are operator processes. The Phase 2
  `consumer:start:verified` wrapper starts the gated consumer; the B1 one-shot
  `verify` gate remains in the code base but is not a consumer prerequisite, and
  B1 tasks remain open. The explicit `consumer:state:init` bootstrap command
  validates the consumer access contract and creates the acceptance state once.
  The long-running consumer never receives a management credential. The policy
  audit journal is append-only, mode `0600`, outside the repository, and
  contains no password, authorization header, connection URL, token or cookie.
- **Labelled non-secret development fixtures are distinct from production
  placeholders.** The checked-in development Keycloak realm `audit-dev`, the
  public browser client `audit-console`, the public API client
  `audit-service`, the loopback Keycloak URL `http://127.0.0.1:8180`, the
  canonical console origin `http://127.0.0.1:5174`, the redirects
  `http://127.0.0.1:5174/auth/callback` /
  `http://127.0.0.1:5174/silent-check-sso.html`, the exact post-logout URI
  `http://127.0.0.1:5174/` and the synthetic users/passwords are explicitly
  labelled **development-only synthetic fixtures**. They contain no real
  credential, company URL or production value and must never be used in
  production. They are not production placeholders and do not resolve O7.
- **Browser client boundary.** The `audit-console` console client is a public
  OIDC client with no client secret, using Authorization Code + PKCE `S256`.
  **Only `audit-console`** disables implicit flow, direct access grants,
  service accounts and `offline_access`. The separate development
  `audit-service` API client is a distinct fixture: it keeps direct password
  grants (used only by server-side E2E fixture tooling, never by the browser)
  and optional `offline_access`, and is not a browser client. The
  `audit-console` client registers exact redirect/web-origin/post-logout
  values (no wildcard) and an `audit-service` access-token audience mapper.
  Access, refresh and ID tokens remain memory-only, except the ID token is
  transiently present in the top-level form-POST logout body (never stored,
  logged or placed in a URL); transient OIDC transaction material is the
  token-free `keycloak-js` record documented under D-M4-16.
  The console never reads PostgreSQL or RabbitMQ.
- **Browser session lifecycle (M4).** Keycloak initializes once (single-flight
  across React StrictMode double effects) with `check-sso`,
  `checkLoginIframe: false`, `silentCheckSsoFallback: false`, PKCE `S256`,
  `responseMode: fragment`, logging disabled and the exact callback/silent
  redirects. A 15-second development app-level timeout (T9 final) sets a
  terminal aborted state, discards/neutralizes the adapter and clears late
  init/auth/token material; no late callback creates an app session, renders
  audit data or issues an authenticated request. Proactive refresh is
  coalesced; a 401 waits for an in-flight refresh and is retried once, a
  remaining 401 starts sign-in, and 403 stays an authorization-denied state
  without sign-out or retry. Route protection is UX only; the API remains
  authoritative for 401/403. `pageshow`/`persisted` and every Back/Forward
  `popstate` force a fresh session validation and clear rendered audit data
  first, without using `event.isTrusted`. Cross-tab sign-out is detected by
  the next refresh or 401; the iframe-only `onAuthLogout` is not relied on.
- **App-owned transaction records.** A tab-scoped `sessionStorage` set of
  four keys, separate from the adapter's `kc-callback-*` record:
  `audit-console.auth.login-transaction` (one-time callback replay marker plus
  path-only return route), `audit-console.auth.pending-login` (cookie-fallback
  root-restart return path), `audit-console.auth.logout-state` (one-time
  logout `state`) and `audit-console.auth.silent-sso-suppressed`
  (suppression/logout-pending flag). The transaction records have a 10-minute
  TTL with startup cleanup of expired entries only. They contain no tokens,
  filters, cursor or pagination values and are never logged or sent to
  analytics. Login restores only the pre-login pathname; query state is not
  sent to Keycloak or restored. Unsafe return values (`//`, `/\`, schemes,
  absolute same-origin, external, `%2f`/`%5c`, post-normalization external)
  fall back to `/events`.
- **Logout is a custom form POST.** `keycloak-js` supports POST logout fields
  but no logout `state`; M4 intentionally adds a one-time `state` as an
  extension. The console fetches and validates
  `/.well-known/openid-configuration` (exact issuer, endpoint origin, HTTPS or
  development loopback, 10-second development timeout) and submits a top-level
  form with `id_token_hint`, `post_logout_redirect_uri`
  (`http://127.0.0.1:5174/` exactly), one-time `state` and OIDC `client_id`
  `audit-console` (not the API audience). Suppression is set before submit;
  the ID token exists only in the form body and is never cached, logged or
  placed in a URL. The post-logout `?state=` return is validated and replaced
  away by a pre-init guard before Keycloak/silent check; invalid state keeps
  suppression set and shows sign-in. Request-body logging is prohibited, and
  gateway access logs must redact the post-logout `state` query (task 8.5).
- **D-M4-16 Option A residual.** The adapter transaction record is
  token-free, one-hour and consumed on read, but it is same-origin JavaScript
  storage shared across tabs, not tab-isolated; storage-full handling may
  clear other entries. If `localStorage` is unavailable the adapter falls back
  to a JS-readable 60-minute cookie with no explicit `Secure`/`HttpOnly`/
  `SameSite`/`Path`; the console detects this before login, restarts a
  nested-route flow from `/` with a separate return path, and does not claim
  nested-route fallback support. The tab-scoped suppression flag is not
  adapter storage. Late silent callbacks after the app timeout are neutralized
  but the adapter's hidden iframe/listener cannot be publicly removed.
- **Logout edge residual.** If `sessionStorage` is unavailable or the ID token
  is missing, the console clears its local session, shows the storage-unavailable
  or signed-out notice, and does not submit the Keycloak end-session request.
  The Keycloak SSO session may therefore remain active; on a shared browser the
  user must sign out at the identity provider. This is a documented UX/session
  residual, not a token-storage bypass.
- **Same-origin API boundary.** The console sends API requests only to an
  empty/relative base or an absolute URL on the exact console origin; it
  rejects protocol-relative, credentialed, non-HTTP(S), backslash,
  percent-encoded, whitespace and ambiguous external bases before any request,
  and uses `credentials: 'omit'`. Development uses the Vite same-origin
  `/v1`/`/health` proxy; production requires an equivalent same-origin gateway.
  M4 adds no backend CORS and no API authorization change. Route protection is
  UX only; the API remains authoritative for 401/403.
- **E2E artifacts.** Playwright traces, screenshots and `test-results/` may
  capture synthetic development bearer tokens in request headers. They stay
  git-ignored and must never be published, committed or attached to external
  reports; delete them before sharing a diagnostic bundle.
- **Development realm updates.** An existing running development realm is
  updated idempotently with the approved D2 Admin REST one-shot
  (`pnpm -C apps/api keycloak:config`), using only the dedicated
  `KEYCLOAK_CONFIG_ADMIN_*` credentials with the narrow `manage-clients`
  privilege. The historical host `kcadm` script is out of M5.0 scope and is
  **not** an approved alternate path. `--import-realm` only covers a fresh
  realm. No data or volume is deleted and the existing `audit-service` client
  and synthetic users are untouched. The supported/pinned Keycloak version is
  **26.4.7**. Keycloak 26.8.2 changes protocol-mapper administration
  permissions and requires the `kc-admin-api` Admin REST audience scope; any
  upgrade requires a separate compatibility review and owner approval of any
  permission or token-flow change, and must not silently grant `manage-realm`
  or expand operator privileges. See
  [`infra/keycloak/README.md`](../infra/keycloak/README.md) and the
  [official 26.8.2 upgrade guide](https://www.keycloak.org/docs/26.8.2/upgrading/).
- **Production-build rejection.** The standard console build sets
  `VITE_BUILD_TARGET=production`; a build without that exact target fails
  closed, independent of `NODE_ENV` or Vite mode. A production-target runtime
  rejects the development realm/client, placeholder values, loopback or
  non-HTTPS Keycloak URLs and the development bypass flag with a sanitized
  configuration error, and the bypass cannot authenticate API requests.
  Loopback detection normalizes case, one trailing dot and IPv6 brackets and
  rejects `localhost`/`*.localhost`, `127.*`, `0.0.0.0`, `::1`/`::` and
  IPv4-mapped IPv6 loopback (`::ffff:127.0.0.1` / `::ffff:7f00:1`). A static
  URL check cannot resolve DNS aliases such as `127.0.0.1.nip.io`; that
  remains an operations/DNS residual, and no wildcard-DNS policy is defined.
  Development-only Vite proxy/HMR allowances never become production policy.
  The production gateway policy is unit-tested in
  `apps/console/src/lib/gateway-policy.ts`: full CSP with the configured
  Keycloak origin, document `frame-ancestors 'none'`, silent-check
  `frame-ancestors 'self'`, `Referrer-Policy: no-referrer`, nosniff,
  HTML/silent-check `Cache-Control: no-store`, HSTS and access-log query
  redaction for `/`, `/auth/callback`, `/silent-check-sso.html`/`.js`,
  `/events[...]`, `/batches[...]` and `/v1/events[...]`. Gateway deployment and
  target-environment verification remain operations-owned (O7).
- No company-specific URLs, realm names or credentials in documentation. The
  development fixtures above are the only non-secret, explicitly labelled
  loopback values committed.

## 8. Data protection

- `context.ipAddress`, `context.userAgent` and actor identifiers are personal
  data, kept for the hot window plus archival and deleted under the same
  policy. Backups also contain them until backups expire
  ([retention.md §5](retention.md)).
- Database access is restricted to the roles in §3.
- **[OPEN] organizational questions:**
  - legal retention and compliance holds (O3);
  - data-subject requests (O3);
  - whether reads of audit data must themselves be audited (O2). M3
    generates no read-audit events; operational logs are limited to method,
    route template, status and duration, and metrics to bounded
    resource/status/outcome, authentication-failure and rate-limit labels.
    Neither is an accountability audit trail; production accountability
    remains open.
  - Response hardening is implemented for `/v1`: `Cache-Control: no-store`,
    `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and no
    ETag. HSTS is emitted only with `ENABLE_HSTS=true` on a direct TLS
    request (`request.secure`). Because no trusted-proxy setting is approved,
    client forwarding headers are not trusted; a TLS-terminating proxy owns
    HSTS when it terminates TLS upstream.
  - **Canonical route matching and explicit public endpoints (C1).** The
    Express adapter is configured with `case sensitive routing=true` and
    `strict routing=true` before Nest registers controller routes. Mixed-case
    and trailing-slash aliases do not resolve to controllers; raw dot-segment,
    duplicate-slash, backslash and percent-encoded pathnames are rejected with
    404 before routing. Query-string encoding is not treated as path
    encoding. A client or upstream proxy that normalizes dot segments before
    the API can still reach the canonical private route only through the
    default-deny guards; upstream proxies must reject or consistently
    normalize such paths. Authentication and authorization are default-deny:
    only `GET /health/live`, `GET /health/ready` and `GET /metrics` carry
    explicit **method-level** `@Public()` metadata; class-level public
    metadata is ignored, and every other handler requires a bearer token and
    the audit-read role. The guards no longer treat "not a lowercase `/v1`
    path" as public, and unknown paths do not acquire public status. Early
    canonical-path 404s and ordinary unknown-route 404s receive
    `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
    `Referrer-Policy: no-referrer` and no ETag. Regression coverage is in
    `apps/api/test/route-security.e2e-spec.ts`.
- **Read scope:** M3 permits global `audit.read` access only with
  `NODE_ENV=development`, `AUDIT_SYNTHETIC_DATA_ONLY=true`, and loopback
  database, issuer, explicit JWKS (if configured) and broker hosts. Production
  startup fails closed until product-level authorization (O1) is approved; no
  production authorization guarantee is claimed. The synthetic-data
  attestation is an operator assertion, not a proof that local data is
  synthetic.

## 9. Threat register

| Threat | Mitigation |
|---|---|
| Sensitive data in snapshots/metadata | Key-based masking; producers sanitize; residual risk documented (§4) |
| Password typed into a username field | No plaintext for unresolved identifiers; accepted identifier removed; identifier search deferred (T5, §5) |
| Secrets parked in a DLQ | Service-side rejection store with redaction; broker DLQ restricted (§6) |
| Flooding / storage exhaustion via invalid messages (`ingestion_rejections`) | Ingress size/depth limits; configurable rejection-storage budgets and alert thresholds; never ack if rejection write fails (pause consumer, buffer in broker, backpressure via `reject-publish`); explicit retention (§4.1) |
| Duplicate delivery | Unique `eventId`; idempotent duplicates acknowledged |
| Conflicting reuse of an `eventId` (suppression/tampering attempt) | Content-hash + producer comparison; a real difference is a `CONFLICTING_EVENT_ID` rejection and alert. Under the owner-approved R-05 M2 semantics, deliveries differing only in masked or removed values hash identically and are idempotent duplicates; this residual is explicit and is not a general “never acknowledged” claim |
| Same UUID in different spellings bypassing dedupe | Canonical lowercase UUID pattern in the schema |
| Producer claiming another product | Broker-validated identity + registry authorization (§2) |
| Batch collision or injection across producers | `(producerId, batchId, sequence)` namespace and uniqueness |
| Oversized / deeply nested / poison messages | Limits before parsing; classification; delivery limit + restricted DLQ |
| Producer clock skew affecting retention | Retention anchored on `receivedAt` (database clock) |
| Unauthorized reads | Keycloak JWT + role on every request |
| Tampering after storage | Append-only roles; hash chaining deferred |
| Log injection | Length limits, structured logging, no payload logging |
| Credential exposure | Secrets only via env/secret manager |

## 10. Residual risks and known gaps

| Item | Status | Reference |
|---|---|---|
| Secrets under innocuous keys or in free text (`error.message`) are not detected; there is no value scanning | Accepted residual risk (Phase 1.5) | §4 |
| The broker safety-net DLQ may hold raw, unredacted bodies | Accepted residual risk; TTL and access **[OPEN]** (T6) | §6 |
| Rejected payloads can contain an unresolved actor's plaintext identifier | **Mitigated in M2** for `UNRESOLVED`/indeterminate actor types (masked); `USER`/`SERVICE`-labelled residual and long-term T5 decision remain **[OPEN]** (R-01, T5) | §5 |
| Rejection-store exhaustion pauses ingestion for all producers | **[OPEN]** (R-02) | §4.1 |
| Global read access is development-only (synthetic data); production fails closed until O1 is approved; reads are not audited | **[OPEN]** (O1, O2); **[BLOCKER]** for production | §1, §8 |
| `/metrics` is unauthenticated and relies on network restriction | Proposed; network policy is an operations task | §1 |
| Deleted personal data persists in backups until they expire | Accepted residual risk; backup policy **[OPEN]** (T7) | §8 |
| No tamper evidence; integrity rests on database privileges | Deferred | §3 |
| Identifier HMAC key management and rotation | **[OPEN]** (T5); **[BLOCKER]**; cursor HMAC rotation is C-15 | §5 |
| Production TLS termination and secret-manager integration | Deferred (MVP scope item 11) | §7 |
| Producer-identity guarantee not yet proven at the broker | **[OPEN]** (T1); **[BLOCKER]** | §2 |
| `keycloak-js` OIDC transaction storage is same-origin/cross-tab, not tab-isolated; storage-full handling may clear other flows | Accepted M4 development residual (D-M4-16 Option A) | §7 |
| Cookie fallback is JS-readable, 60-minute, without explicit security attributes/`Path`; nested-route login restarts from `/` or fails closed | Accepted M4 development residual; no nested-route support claim | §7 |
| Late silent-check iframe/listener cannot be publicly removed after timeout; tokens/events are neutralized | Accepted M4 development residual | §7 |
| Post-submit logout network/Keycloak failure is unobservable; suppression remains set for the next load | Accepted M4 development residual | §7 |
| ID token is transiently visible in the top-level logout form body to browser devtools/proxies | Accepted M4 development residual; application/gateway body logging prohibited | §7 |
| A revoked Keycloak session's already-issued signed access token remains API-valid until its 300 s expiry (stateless JWT); the console clears it and stops sending it | Accepted M4 development residual; immediate server-side revocation is not claimed | §7 |
| Production gateway headers, discovery CORS/same-origin proxying and production Keycloak configuration | Operations-owned; **[OPEN]** (O7) / task 8.5 | §7 |
