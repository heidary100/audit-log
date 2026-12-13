# Phase 2 Owner Authorization — 2026-12-13

**Change:** `openspec/changes/runtime-policy-attestation-integration/`
**Branch:** `master`
**Scope:** repository implementation and validation only.

The repository owner approved implementation of the Phase 2 planning change
with these decisions:

1. Phase 2 uses startup-only policy verification. Continuous post-startup
   policy-drift enforcement is deferred and remains a production-ingestion
   blocker.
2. The Phase 2 per-process challenge/attestation mechanism is the single
   authoritative consumer startup gate.
3. The old B1 one-shot startup gate must not be duplicated as an independent
   consumer prerequisite. B1 Task 3.10 must be reconciled with the authoritative
   H5 gate and its disposition documented; outstanding B1 owner-acceptance tasks
   must not be silently closed.
4. Production signing-key custody remains unresolved under `T14`.
5. Staging may use a separately managed non-production signing key, provided its
   secret is mounted securely and its custodian is explicitly identified.
6. Verifier and consumer must run under distinct OS identities with enforceable
   filesystem permissions.
7. DevOps owns `infra/docker-compose.yml`; it must not be modified.

The authorization does **not** authorize persistent broker operations, staging
or production deployment, Git commit/push, OpenSpec archival or main-spec
synchronization.

Baseline at authorization: branch `master`, HEAD
`f40570a3bd46aa25b8dfb1bb415c94ee80860148`, upstream 0/0. The completed Phase 1
H5 change remains untouched; the B1 change remains separate with tasks 1.1,
3.10, 5.5 and 5.6 open.
