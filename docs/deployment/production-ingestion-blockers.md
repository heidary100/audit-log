# Production-Ingestion Blockers — Designs and Recommendations

**Status:** design/recommendation record only. No production behavior,
migration, deployment or owner decision is approved by this document. Phase 2 is
a development/synthetic startup gate, not production ingestion readiness.

## T1 — Production producer identity

**Current state:** Development producer accounts and a static registry;
`producerId` is resolved from the broker-validated `user_id`. Production
accounts/mechanism are not implemented; production startup fails closed.

**Risk:** A producer that can spoof `user_id` or reuse a shared account can
impersonate another product; batch/conflict/authorization decisions become
untrustworthy.

**Recommendation:** Choose either per-producer broker accounts with enforced
`user_id`, or topic authorization by routing-key suffix. Create least-privilege
accounts, bind each producer to its allowed routing keys, add the forged-
`user_id` integration test and a registry/rotation procedure. Owner/operations
must own account provisioning.

**Status:** Production blocker; decision owner operations; no implementation in
this phase.

## M1 — Distributed rate limiting and trusted proxy

**Current state:** The query API has a pre-authentication in-process throttle;
consumer/ingress controls are per instance. Trusted-proxy handling is not a
production contract.

**Risk:** Multiple API replicas multiply the effective rate; an untrusted proxy
can spoof client identity/forwarded headers; a single instance can be
overloaded.

**Recommendation:** Define a trusted edge/proxy allowlist, a shared rate-limit
store (for example Redis with an owner-approved operational decision), per-
producer/consumer budgets, and metrics/alerts for rejection and saturation.
Document the proxy trust boundary and fail closed on ambiguous forwarding
headers.

**Status:** Production blocker for multi-instance/public deployments; owner/
operations decision required.

## M4 / O1 — Product-level authorization scope

**Current state:** A single `audit-read` role grants access to all products'
events; the query API has no product scoping. O1 is open.

**Risk:** Every audit-read holder can read every product's audit data; this is a
privacy/authorization blocker.

**Recommendation:** Decide O1 (own-product-only vs global). If scoped, add a
producer/product registry mapping to roles or claims and enforce it server-side
on every query/batch/detail path; never use `source.product` as a trusted
scope. Add cross-product authorization tests and audit the decision.

**Status:** Production blocker; owner/security decision.

## O2 — Auditing reads of audit data

**Current state:** Operational access logs exist; they are not audit records.
No read-audit event source is implemented.

**Risk:** Access to sensitive audit records is not accountable; insider/abuse
investigation is limited.

**Recommendation:** Define a read-audit event contract (who/what/when/result,
no sensitive payload), route it through a separate producer/stream, and decide
retention/access. Do not silently log read payloads into application logs.

**Status:** Production blocker; owner/security decision.

## A3 — Durable deduplication and partitioning

**Current state:** `eventId` uniqueness, `(producerId, batchId,
batchSequence)` uniqueness and content-hash conflict checks provide at-most-once
storage. Large-table partitioning/retention strategy is not implemented.

**Risk:** At scale, index/table growth and vacuum costs can degrade ingestion;
partitioning choices affect unique constraints and archival.

**Recommendation:** Measure expected volume/retention (T6/O6), design
partitioning by received/occurred time with global uniqueness preserved (or a
documented shard key), and add a migration/backfill plan with rollback. Do not
introduce destructive partitioning without owner approval and a measured
capacity model.

**Status:** Production-scale blocker; design/migration decision.

## A5 — Audit writer/reader database roles

**Current state:** `audit_app` has INSERT/SELECT only; migrations use a
migrator role; archiver is deferred. Production least-privilege role separation
is partially implemented.

**Risk:** A compromised application role must not be able to alter/delete audit
rows or DDL; future archival needs a separate role and grants.

**Recommendation:** Keep `audit_app` append-only; add `audit_archiver` only with
a reviewed archival design; verify grants in integration tests; keep migration
credentials out of runtime. Document backup/restore role boundaries.

**Status:** Production hardening; role/archival decision.

## T6 — DLQ capacity, retention and access

**Current state:** Quorum DLQ, `at-least-once` dead-lettering, bounded source
queue arguments, `AuditDlqDepth` alert and count-only observability. Quorum
`max-length` is a soft bound; DLQ TTL/access/retention decision is open.

**Risk:** Unbounded/insufficient DLQ retention can lose evidence or grow
without bound; raw bodies in the DLQ are sensitive; unauthorized access is a
privacy risk.

**Recommendation:** Decide `max-length`/`max-length-bytes`, TTL/retention,
access role and redaction/drain policy; verify against the production broker
classic/quorum behavior; add capacity alerts and an operator runbook. Do not
delete the DLQ or volumes without approval.

**Status:** Production blocker; owner/operations.

## T14 — Signing-key custody and lifecycle

**Current state:** Ed25519 private key is verifier-only; Phase 2 supports key
IDs/rotation in the protocol and requires a production decision reference. No
owner/custody/rotation/revocation/recovery decision is recorded; production is
not authorized.

**Risk:** A lost/unowned/irrevocable key is a trust-anchor failure; a leaked key
forges attestations; an unavailable key blocks every consumer startup.

**Recommendation:** The owner/security function should record: key owner,
custodian, secure storage/mount, generation ceremony, key IDs, rotation overlap
window, revocation/distribution of the public keyring, recovery/break-glass
procedure, audit of key use, and a staging non-production key with a named
custodian. Keep production blocked until the decision is recorded and tested;
do not store private keys in the repository, Compose env or consumer runtime.

**Status:** Production blocker; owner decision (`T14`).

## T5 — HMAC actor-identifier storage

**Current state:** Unresolved/attempted identifiers are removed/masked for
`UNRESOLVED` actors; `actorIdentifierHmac` is always NULL; HMAC storage/key
management/sign-off is not implemented. Identifier search is not in v1.

**Risk:** Storing plaintext attempted identifiers is a privacy risk; HMAC
without a signed key-management/rotation design would create a long-lived
linkability secret.

**Recommendation:** Keep HMAC storage disabled (current behavior). Before any
implementation, obtain security/privacy sign-off, define domain separation,
key custody/rotation, rejection-store extension, migration/backfill and
deletion/retention. Do not expose identifier lookup in v1 without that decision.

**Status:** Production blocker; security/privacy decision.

## Continuous post-startup policy drift

**Current state:** Phase 2 performs a startup-only attestation; the consumer
does not continuously re-attest, stop on policy drift, or alert on post-startup
divergence. This is explicitly out of scope.

**Risk:** A policy change after startup is not detected by the gate; a
long-running consumer can continue under a changed/unsafe policy.

**Recommendation:** If production ingestion requires continuous evidence,
create a separate approved change with a periodic challenge/refresh loop,
bounded verifier outage behavior, consumer stop/readiness semantics, operator
alerts and a threat model. Do not claim continuous enforcement before it is
implemented and tested.

**Status:** Production-ingestion blocker if continuous enforcement is required;
owner decision/separate change.

## Cross-cutting release blockers

- Full dev dependency audit: 22 high transitive advisories (`tar`, `minimatch`,
  `effect`); production-only audit is clean. Do not suppress; update or
  owner-accept.
- The GitLab deployment template content/stage merging and immutable ref are
  not verified; CI integration-service provisioning is not available.
- OS identity/ACL provisioning and Compose/service wiring remain DevOps actions.
- No production/staging deployment or owner acceptance is claimed.
