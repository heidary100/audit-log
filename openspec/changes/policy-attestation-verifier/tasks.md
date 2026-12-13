# Tasks

## 1. Canonical contract and parsing

- [x] 1.1 Add `docs/schemas/policy-attestation.v1.schema.json` with challenge
  and attestation `$defs`; add a shared valid/invalid fixture matrix validated
  by Ajv 2020-12 and verify the schema tests pass with zero contract errors.
- [x] 1.2 Replace the policy-document `JSON.parse` path with the existing
  `parseStrictJson` boundary; verify duplicate keys, lone surrogates and
  non-finite numbers are rejected before canonicalization, and valid documents
  still round-trip canonically.
- [x] 1.3 Add contract tests proving the runtime validators and canonical
  schema agree on unknown fields, missing fields, wrong types and enum values;
  verify no duplicate editable schema copy exists.

## 2. Attestation, verification and failure behavior

- [x] 2.1 Bind a signed `binding_mismatch` failure to the challenge’s expected
  binding and verify `verifyPolicyAttestation` accepts it end-to-end; verify the
  attestation does not disclose the verifier’s configured binding.
- [x] 2.2 Add a bounded `PolicyProbeError` taxonomy for broker-unreachable,
  missing-policy, policy-mismatch and fingerprint-mismatch outcomes; map every
  declared failure code through the probe and verify each code has a behavioral
  test.
- [x] 2.3 Validate `lastAcceptedSequence` as a non-negative safe integer,
  enforce the maximum challenge lifetime, reject expired challenges in the
  standalone signer and reject `success` with a reason; verify each boundary
  with a failing test and a valid control.
- [x] 2.4 Reject unknown timing override keys and enforce the documented timing
  relationships (watchdog and verification timeout within the interval, startup
  wait at least the interval, attestation TTL within challenge lifetime, skew
  below attestation TTL); verify defaults and invalid combinations.
- [x] 2.5 Restrict consumer instance, replica, document identifiers and key
  identifiers to a bounded safe character set; verify unsafe/PII-shaped values
  are rejected and valid identifiers still work.
- [x] 2.6 Make the monotonic expiry tracker accept the signed `expiresAt`,
  compute the remaining validity and integrate it with successful verification;
  verify wall-clock rollback cannot extend freshness and an already-near-expiry
  attestation does not receive a full fresh TTL.

## 3. Secure filesystem transport and keys

- [x] 3.1 Enforce directory mode and ownership expectations for pre-existing
  challenge/attestation directories and set exact document modes on the open
  handle; verify world-writable directories, wrong ownership and umask changes
  fail closed or produce the exact mode.
- [x] 3.2 Harden bounded document and key reads with `O_NOFOLLOW`, `fstat` on
  the open handle, size re-checks and `ENOENT` tolerance; verify symlink races,
  growing files and disappearing entries cannot escape the bound or abort
  cleanup.
- [x] 3.3 Make challenge listing skip hostile symlinks, oversized/malformed
  documents and non-regular entries; make cleanup remove hostile entries after
  the orphan age without following symlinks and cap entries per pass; verify one
  hostile entry does not block a valid challenge and a full directory recovers.
- [x] 3.4 Run bounded cleanup at the start of each verifier iteration and retry
  capacity once before failing; verify sustained attestation over multiple
  expiry windows does not permanently wedge the verifier.
- [x] 3.5 Bound the rate limiter’s memory with a global entry cap and expired
  eviction; verify a rotating instance identifier cannot grow the map without
  bound and over-limit writes are rejected with a bounded error.
- [x] 3.6 Require exact private-key modes `0400`/`0600`, reject private-key PEM
  material in the public keyring, allow only non-writable public keyring files
  and preserve Ed25519/keyId rotation; verify no private key appears in
  consumer/API/Compose/repository configuration.

## 4. Lock and durable sequence

- [x] 4.1 Add an ownership token to the verifier lock and release only when the
  token matches; tolerate an already-absent lock; verify a replaced lock is not
  deleted and a second verifier still fails closed while the first holds it.
- [x] 4.2 Make `stop()` await the in-flight iteration and the sequence `idle()`
  tail before releasing the lock; verify a stop during an observation or
  allocation produces no duplicate/regressed sequence and the next verifier
  starts from the higher value.
- [x] 4.3 Verify the integrated `start()` path fails closed on lock contention,
  missing/corrupt sequence state and loosened sequence modes; verify no silent
  reset and no attestation is signed after a failed start.

## 5. Consumer-side verification helper

- [x] 5.1 Replace the unverified “first attestation” helper with a consumer-side
  helper that accepts the challenge, public keyring, instance and last accepted
  sequence; verify it ignores stale/wrong-instance/invalid/expired documents and
  returns the highest-sequence valid attestation or a bounded timeout.
- [x] 5.2 Remove the verifier-loop helper and verify no verifier-only state is
  required to consume an attestation; verify the helper is not imported by the
  runtime entrypoints.

## 6. Documentation and decisions

- [x] 6.1 Update `docs/security.md` and `docs/development.md` for the corrected
  failure path, cleanup, directory/uid model, key loading and limitations; verify
  links, modes, defaults and no exactly-once/R-02/R-03 overclaim.
- [x] 6.2 Add `T14` to `docs/decision-register.md` covering signing-key owner,
  custody, rotation, revocation, recovery and Phase 2 authorization; verify it
  remains open and no ADR status changes.
- [x] 6.3 Update the implementation review document with the Phase 1 scope,
  corrected evidence and the two review outcomes; verify it does not claim
  owner acceptance, Phase 2 completion or task 3.10 completion.

## 7. Verification and independent review

- [x] 7.1 Run `pnpm -C apps/api test:coverage` and verify 100% statements,
  branches, functions and lines globally and per file with no threshold or
  exclusion changes.
- [x] 7.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm contract` and
  `DO_NOT_TRACK=1 pnpm exec openspec validate --strict --all`; verify all pass
  and record the exact counts.
- [x] 7.3 Request independent `qa-reviewer` and `security-reviewer` reviews of
  the corrected Phase 1 implementation; verify every blocker/high finding is
  fixed or explicitly owner-accepted and no milestone-completion claim is made
  before both reviews finish.
- [x] 7.4 Verify the working tree contains no runtime/Compose/`.env`/main-spec/
  database changes and no private key material; record the Git status and diff
  summary without staging or committing.

## Workflow follow-up

- Owner accepts or rejects the corrected Phase 1 result; do not check acceptance
  on the owner’s behalf.
- Sync the accepted delta into `openspec/specs/policy-attestation/spec.md` after
  implementation and review evidence exist.
- Correct the B1 companion findings under the existing
  `bounded-internal-consumer-failures` change, not this one.
- Phase 2 runtime/Compose integration requires a separate approved change and
  the T14 key-lifecycle decision.
