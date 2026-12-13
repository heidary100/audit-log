# Design

## Context

See `proposal.md` for motivation and
`specs/policy-attestation/spec.md` for the behavior contract. The repository
already contains an unwired Phase 1 protocol core in
`apps/api/src/broker/policy-attestation.ts`,
`policy-challenge-store.ts` and `policy-verifier-loop.ts`. Independent QA and
security reviews found the defects this design corrects. The existing
`bounded-internal-consumer-failures` change remains responsible for its
one-shot verification gate (task 3.10) and B1 evidence; this change does not
replace or wire that gate.

Constraints:

- Node.js 24, TypeScript strict, ESM, Vitest with 100% global and per-file
  coverage.
- `canonicalize@5.1.0` is the only canonicalizer; `@humanwhocodes/momoa` and
  `ajv@8.20.0` are already pinned dependencies.
- The protocol core must not be imported by the API, consumer, Compose or
  `consumer:start` in Phase 1.
- No new persistent infrastructure, broker mutation, database schema or
  management credential.
- The signing-key lifecycle is an owner decision and remains open.

## Goals / Non-Goals

**Goals:**

- Make the Phase 1 core safe to accept and test without runtime exposure.
- Correct the review findings with behavioral regression tests.
- Define the protocol documents in a canonical schema and keep runtime
  validators and contract tests aligned.
- Document the trust boundary, limitations and operator recovery honestly.

**Non-Goals:**

- Consumer/API/Compose integration, a startup gate, `consumer:start` changes,
  key provisioning, key rotation automation or broker policy application.
- A management API, database persistence, a new queue or DLQ behavior.
- Replacing the approved one-shot policy verification design.
- Resolving the signing-key owner/custody/revocation decision.

## Decisions

### D1 — Capability boundary and Phase 1 scope

Introduce a new `policy-attestation` capability rather than modifying
`audit-event-ingestion`. The protocol is a distinct trust boundary with its own
documents, keys, filesystem storage and sequence state. The three modules stay
unwired. A future runtime integration must be a separate approved change.

Alternative considered: add the behavior to `audit-event-ingestion`. Rejected
because it would mix an unwired experimental mechanism with the approved
consumer policy gate and obscure which behavior is actually active.

### D2 — Canonical schema and runtime validators

Add `docs/schemas/policy-attestation.v1.schema.json` containing `$defs` for the
challenge and attestation documents. Runtime parsing remains strict and
hand-written for semantic checks (UUIDs, canonical timestamps, nonce byte
length, Base64URL, bounded identifiers, failure enums, binding equality), but
a shared fixture matrix is validated by both the runtime validator and Ajv
2020-12 against the canonical schema. Contract tests fail if the two contracts
disagree.

Alternative considered: replace runtime validation with Ajv. Rejected because
the semantic checks and bounded error taxonomy still need explicit code, and a
second validation layer would complicate the 100% branch gate. The fixture
matrix makes divergence detectable without duplicating the whole validator.

### D3 — Strict parsing before canonicalization

Policy documents use the existing `parseStrictJson` boundary
(`@humanwhocodes/momoa`, JSON mode), which rejects duplicate keys at any depth,
lone surrogates and non-finite numbers before `canonicalizeJson`. This closes
the gap against decision C-03 and avoids a second parser.

### D4 — Signed failure binding

When the challenge’s expected binding differs from the verifier configuration,
the verifier signs `expected` from the **challenge**, `observed: null`, and
`reason: binding_mismatch`. It does not copy the verifier’s configured binding
into the attestation. `verifyPolicyAttestation` therefore binds the signed
failure to the same challenge the consumer holds, and a consumer can verify a
legitimate signed rejection. For an observed mismatch after a successful probe,
the verifier signs the configured expectation plus the observed binding.

Alternative considered: add a separate `verifierExpected` field. Rejected
because it discloses verifier configuration to a consumer-controlled artifact
and expands the schema for no verification benefit.

### D5 — Bounded failure taxonomy

Add a `PolicyProbeError` carrying one of the bounded probe reasons:
`broker_unreachable`, `policy_missing`, `policy_mismatch` or
`fingerprint_mismatch`. The verifier maps it to the corresponding signed
failure. A timeout maps to `verification_timeout`; an unexpected probe
exception maps to `verification_error`; challenge/config or observed mismatch
maps to `binding_mismatch`. Remove the unreachable `internal_error` code.
Every declared code gets a behavioral test through the probe interface.

### D6 — Retention, cleanup and hostile entries

- `runOnce` performs bounded cleanup of both directories before listing.
- `writeAttestation` performs one bounded cleanup and retries the capacity
  check when the directory is full; if still full, it fails with a bounded
  error and the next iteration can retry after expiry.
- `listChallenges` skips symlinks, oversized/malformed/unreadable documents,
  non-regular entries and traversal names instead of aborting the listing, and
  requires the filename to equal `${challengeId}.json` (deduplicating IDs).
  `listAttestations` skips the same hostile/unreadable entries.
- `cleanupExpired` removes expired documents, stale malformed/orphaned files,
  aged symlinks, empty directories and other non-regular entries without
  following symlinks. It validates a document with the challenge/attestation
  parser before trusting `expiresAt`, ages invalid/far-future documents by the
  older of mtime and ctime, applies a maximum document-retention age (default
  5 minutes, matching the orphan age and maximum lifetime), tolerates
  `ENOENT` races, caps the number of entries processed per pass and fsyncs the
  directory after removals. Open/read `EACCES`/`EPERM`/`EIO` map to a bounded
  `UNREADABLE` store error and are skipped or aged. Non-empty directories are
  not recursively deleted and can still consume the bound (operator action
  required); empty directories and other non-regular entries are reclaimed.
- Attestations remain available until their signed expiry (default TTL 90 s);
  no “keep only latest” deletion is used because a consumer may be reading the
  previous valid document.
- Default `maxFiles` stays 64; with at most 8 challenges per 30 s iteration and
  a 90 s TTL, at most 24 unexpired attestations are expected. Operators may
  raise the bound with documented sizing.
- In-process `writeChallenge`, `writeAttestation` and public `cleanupExpired`
  are serialized through a write tail, so concurrent capacity checks cannot both
  admit a write past the bound. Cross-process challenge-writer races remain a
  documented limitation; the directory bound is not an adversarial quota.

Alternative considered: delete each attestation after the consumer reads it.
Rejected because the store cannot know whether a consumer has read it and
because at-least-once consumer retries need a stable document.

### D7 — Directory and document protection

`prepareDirectory` verifies an existing directory is a real directory, has no
group/world permissions and is owned by the expected identity (the process uid
when available). A configured path whose `realpath` differs from its resolved
lexical path (an intermediate symlink) is rejected, not canonicalized. New
directories are created `0700`. Document files are created with an explicit mode
and `chmod`ed on the open handle before fsync so the final mode is exact despite
umask; short writes are retried or fail and directories are fsynced after
install/removal. A same-uid `mkdir`/`chmod`/open race remains an accepted
operator-local limitation.

This enforces a same-uid model in Phase 1: the consumer and verifier normally
run as the same development identity, so the OS does not actually prevent the
consumer from writing the attestation directory. The documentation must state
that a real read/write separation requires distinct uids and operator-provisioned
ACLs, which Phase 2 must design. The protocol does not claim an OS boundary it
does not enforce.

Alternative considered: silently accept pre-existing directories. Rejected
because a world-writable directory invalidates the documented transport
assumption.

### D8 — Key loading and rotation

- Private key: `open` with `O_NOFOLLOW`, `fstat` the open handle, require a
  regular file, exact mode `0400` or `0600`, size at most 16 KiB, then read at
  most the bound from that handle. This closes the lstat/read and symlink
  races. Non-Ed25519 keys are rejected. The key parent must be a real
  non-symlink directory that is not group/world writable and is owned by root or
  the current uid (a `/run/secrets`-style `0755` root-owned directory is
  acceptable).
- Public keyring: allow a read-only public file (for example `0644`), reject
  group/world-writable modes, reject any PEM containing private-key material
  (by label and by attempting `createPrivateKey`), require Ed25519 public keys,
  and reject duplicate `keyId` values. The parent check is the same as for the
  private key.
- Rotation uses multiple keyring entries. Removing a `keyId` revokes it for
  future verification. Key owner, custody, revocation authority and recovery
  remain the open `T14` decision.
- Kubernetes-style symlinked secret mounts are not followed; an operator must
  copy the key to a regular file or use a secret mechanism that projects a
  regular file. This is documented as a deployment caveat.

Alternative considered: resolve the final symlink and read the target.
Rejected because it weakens the explicit non-symlink invariant and makes the
secret mount target ambiguous.

### D9 — Lock ownership and graceful shutdown

The lock file contains JSON with the pid, a random ownership token and the
creation time. Release reads the lock from an open handle
(`O_RDONLY|O_NOFOLLOW|O_NONBLOCK`, `fstat` regular file, bounded read with a
post-read size check), verifies the token, atomically renames the lock to a
unique tombstone, re-reads the tombstone and removes it only when the token
still matches. If the path was replaced, the replacement is restored with a link
and is not deleted; an absent path is tolerated. A partial `chmod`/write/sync
failure closes the handle and removes the lock this verifier created, leaving
`held` false. The lock and sequence parent directories must be protected (not
group/world writable, expected owner).

`stop()` clears the interval, sets `running` false, awaits the current
iteration promise and the sequence state’s `idle()` tail, then releases the
lock. `runOnce` stores the in-flight promise rather than only a boolean. A
second verifier cannot acquire the lock until the first has finished its
durable sequence write, so sequences cannot regress or duplicate across a
graceful handoff.

Single-active operation is guaranteed only for cooperating verifiers. An
external same-uid actor that removes the lock and inserts two successors can
displace the first successor into the release tombstone; the code preserves one
recoverable replacement and does not claim to restore the first successor in
that two-actor case. OS-level protection (distinct uids, permissions or an
advisory lock) is an accepted Phase 1 residual.

### D10 — Verification and freshness

- `lastAcceptedSequence` must be a non-negative safe integer; invalid input
  fails closed.
- The monotonic expiry tracker accepts the signed `expiresAt`, computes the
  remaining wall-clock validity and sets a monotonic deadline capped by the
  configured TTL. `verifyPolicyAttestation` can accept an optional tracker and
  updates it only after all checks pass.
- The standalone signer rejects an already-expired challenge and rejects
  `success` with a reason.
- Verification rejects an attestation issued after the challenge expiry
  (outside skew), a challenge longer than the configured lifetime, a challenge
  whose lifetime exceeds the absolute maximum, and malformed challenges with
  `INVALID_CHALLENGE`.
- The verifier re-reads the current time after the probe, re-checks challenge
  expiry and skips/removes a challenge that expired during the probe; it never
  signs with a pre-probe time.
- Timing overrides reject unknown keys and enforce relationships:
  `watchdogMs <= verifierIntervalMs`,
  `verificationTimeoutMs <= verifierIntervalMs`,
  `startupWaitMs >= verifierIntervalMs`,
  `attestationTtlMs <= challengeLifetimeMs` and
  `attestationTtlMs >= verificationTimeoutMs + clockSkewMs`.
- `replicaId`, `consumerInstanceId`, document IDs and `keyId` use a bounded
  safe identifier character set; free-form policy/vhost/queue names remain
  bounded strings with no Unicode format/bidi controls and a code-point length
  bound.

### D11 — Verified startup helper

Remove the verifier-side `waitForFirstAttestation` that returned the oldest
unverified file. Add a consumer-side helper that accepts the store, challenge,
public keyring, consumer instance, last accepted sequence, required expiry
tracker and timeout. It polls at the watchdog interval, filters by challenge and
instance, verifies each candidate, accepts only a signed `success` (signed
failures keep polling), resets the caller tracker at start and advances it only
on success, and returns the valid attestation with the highest sequence. It
throws a bounded timeout if none verifies. The caller owns post-startup
freshness. The helper lives outside the
verifier loop so a consumer does not construct verifier state.

Alternative considered: keep the helper on the verifier loop and add
parameters. Rejected because it would expose verifier-only dependencies to the
consumer and blur the trust boundary.

### D12 — Rate limiter and bounds

The default per-instance limiter is 8 challenges per 30 s with a global entry
cap of 1024; expired windows are evicted and the oldest entry is removed before
a new instance is admitted. `writeChallenge`, `writeAttestation` and public
`cleanupExpired` are serialized in-process. The store documents that the limiter
protects against cooperating or accidental writers; a hostile process with
directory write access can still deny service, and Phase 2 must use OS
permissions/quotas or a separate transport for an adversarial boundary.

### D13 — Documentation and decision register

Update `docs/security.md` and `docs/development.md` for the corrected failure
path, cleanup, directory model, key loading and limitations. Add `T14` to
`docs/decision-register.md` for signing-key owner, custody, rotation,
revocation, recovery and Phase 2 authorization. Do not resolve it. Keep ADR
statuses unchanged and make no exactly-once, R-02 or R-03 claim.

### D14 — B1 companion corrections

The B1 findings remain under `bounded-internal-consumer-failures`: correct the
digest preflight, fail closed on feature-flag enablement, verify the effective
1,000 ms timeout before and after restart, tolerate a legitimate duplicate
transfer, assert mounts/volumes instead of printing literals, wait for the retry
policy to be effective before the nack-negative test, and point the post-commit
evidence at the real DB-backed integration tests rather than the synthetic
in-memory disposable test. They do not change this capability.

## Risks / Trade-offs

- **Same-uid directory boundary is not real isolation** → Document it
  explicitly; require distinct uids and operator-provisioned ACLs in Phase 2;
  do not claim an OS boundary in Phase 1.
- **Canonical schema and runtime validator drift** → Shared valid/invalid
  fixture matrix runs against both; contract tests fail on divergence.
- **Cleanup cost grows with directory size** → Cap entries per pass, bound the
  directory, and rely on the verifier interval; a hostile writer can still
  cause bounded extra work.
- **Attestation retention vs. consumer read races** → Keep documents until
  signed expiry; consumers treat `ENOENT` as retryable; cleanup is idempotent.
- **Lock files on network filesystems** → The protocol requires a local
  filesystem with atomic create/rename semantics; document this and do not
  claim NFS support.
- **Key rotation without a revocation decision** → T14 remains open; Phase 2
  cannot claim a complete key lifecycle until the owner decides.
- **Failure taxonomy growth** → The enum is versioned; adding a reason later is
  a schema change. All current codes are reachable and tested.
- **Phase 2 pressure** → No runtime wiring is added; a separate approved change
  is required, preventing accidental exposure of an unreviewed gate.

## Migration Plan

Phase 1 is unwired, so there is no data migration and no runtime rollout.
Rollback is a code/documentation revert; no broker, database, volume or
persistent state is touched. If an operator has manually created sequence or
attestation files from an experimental run, they are outside this change and
must not be reused without the T14 decision.

## Open Questions

- `T14`: who owns the signing key, where it is custodied, who may rotate or
  revoke it, and how recovery is authorized? Phase 1 can be accepted without
  this, but Phase 2 cannot.
- Should Phase 2 adopt this attestation mechanism as the consumer startup gate,
  or retain the approved one-shot live verification gate? The owner must decide;
  this change does not choose.
- How will distinct consumer/verifier uids and directory ACLs be provisioned if
  Phase 2 needs a real OS boundary? This is a Phase 2 design question.
