# M5.0 Requirement/Scenario-to-Task Traceability

> Specification-only evidence. Tasks are unchecked planning items; this matrix
> verifies that every behavior scenario and every owner decision D1–D6 has an
> implementation/verification task. It does not authorize implementation.

## 1. Requirement and scenario mapping

| Requirement | Scenario | Implementation/verification tasks |
|---|---|---|
| Reproducible Compose stack | Compose configuration is valid | 3.5 |
| Reproducible Compose stack | Complete application starts | 3.1, 3.3, 10.1 |
| Reproducible Compose stack | M5 does not add production containerization | 2.2, 2.5, 10.1 |
| Reproducible Compose stack | Image provenance is recorded | 2.6, 2.7, 10.1 |
| Reproducible Compose stack | Unsafe isolation configuration is rejected | 3.3, 3.5 |
| Reproducible Compose stack | Host ports are private | 3.1, 3.3, 3.5 |
| Ordered startup and health | Infrastructure health gates initialization | 3.3, 6.1 |
| Ordered startup and health | Internal service endpoints are used | 3.4, 6.4 |
| Ordered startup and health | Initialization failure blocks its dependants | 6.1, 6.3 |
| Ordered startup and health | Application health is observable | 6.5, 6.6 |
| Ordered startup and health | Observability starts independently of target health | 3.3, 8.1 |
| Development hot reload | API source reload | 7.1, 7.2 |
| Development hot reload | Console HMR | 7.1, 7.4 |
| Development hot reload | Same-origin API proxy | 7.4 |
| Keycloak issuer and internal JWKS | Browser login uses the host issuer | 5.1, 5.4 |
| Keycloak issuer and internal JWKS | API uses internal JWKS | 5.2, 5.4 |
| Keycloak issuer and internal JWKS | Internal JWKS is mandatory | 5.2 |
| Keycloak issuer and internal JWKS | Internal JWKS HTTP exception is gated | 5.2 |
| Keycloak issuer and internal JWKS | Issuer mismatch fails closed | 5.4 |
| Development-only Compose endpoint allowlist | Approved endpoints are accepted | 4.1, 4.4 |
| Development-only Compose endpoint allowlist | Arbitrary endpoint is rejected | 4.1, 4.2, 4.4 |
| Development-only Compose endpoint allowlist | Connection-string overrides are rejected | 4.2, 4.4 |
| Development-only Compose endpoint allowlist | Non-approved database or vhost is rejected | 4.1, 4.2, 4.4 |
| Development-only Compose endpoint allowlist | JWKS path variants are rejected | 4.2, 4.4, 5.2 |
| Development-only Compose endpoint allowlist | Missing development gate is rejected | 4.1, 4.4 |
| Development-only Compose endpoint allowlist | Production remains closed | 4.3 |
| Development-only Compose endpoint allowlist | Endpoint variants are canonicalized | 4.2, 4.4 |
| Development-only Compose endpoint allowlist | Raw and parsed representations agree | 4.2, 4.4 |
| Development-only Compose endpoint allowlist | Allowlist is not configurable | 4.1, 4.4 |
| Idempotent initialization | Roles precede migrations | 6.1, 6.2 |
| Idempotent initialization | Repeated initialization is safe | 6.2 |
| Idempotent initialization | Existing Keycloak client is verified | 5.3, 6.1 |
| Idempotent initialization | Admin REST preconditions are enforced | 5.3 |
| Idempotent initialization | Admin REST re-run is a no-op | 5.3, 6.1 |
| Idempotent initialization | Admin REST failure preserves the prior client state | 5.3 |
| Idempotent initialization | Failed initialization blocks startup | 6.1, 6.3 |
| Provisioned observability | All scrape targets are up | 8.1, 8.2 |
| Provisioned observability | Grafana is provisioned | 8.3 |
| Provisioned observability | Alert rules are valid | 8.1 |
| Provisioned observability | Metrics exposure stays private | 8.4 |
| Configuration and secret separation | Runtime receives only runtime values | 9.1, 9.2 |
| Configuration and secret separation | Operator services receive bootstrap values | 9.1, 9.2 |
| Configuration and secret separation | Missing required secret fails fast | 9.2 |
| Configuration and secret separation | Environment files are private | 9.1 |
| Configuration and secret separation | Console authentication is not bypassed | 9.2, 10.3 |
| Configuration and secret separation | Secret scan is clean | 10.4 |
| Persistent data and safe lifecycle | Keycloak data migration is verified | 3.2, 3.6, 9.3 |
| Persistent data and safe lifecycle | Normal lifecycle preserves data | 9.3 |
| Persistent data and safe lifecycle | Restart preserves an ingested event | 9.3, 10.1 |
| Persistent data and safe lifecycle | Destructive reset is separate | 9.3 |
| Persistent data and safe lifecycle | Acknowledgement follows commit | 10.1, 10.3a |
| Persistent data and safe lifecycle | Visibility horizon remains consistent | 10.1, 10.3a |
| Persistent data and safe lifecycle | Dependency outage preserves the backlog | 10.1, 10.3a |
| Persistent data and safe lifecycle | Keycloak outage does not pause ingestion | 10.3a |
| Persistent data and safe lifecycle | Rejection budget exhaustion pauses safely | 6.5, 10.3a |
| Persistent data and safe lifecycle | External resources are untouched | 9.4 |
| Host workflow fallback | Documented Compose workflow | 9.5 |
| Host workflow fallback | Security and operations baselines agree | 9.5 |
| Host workflow fallback | Host fallback still works | 9.6 |
| Host workflow fallback | No production claim | 9.5 |
| Test-only Compose E2E isolation | E2E bypass is test-only | 10.3 |
| Test-only Compose E2E isolation | Normal console and production are unaffected | 9.2, 10.3 |
| Test-only Compose E2E isolation | E2E boundary is tested | 10.3 |

## 2. Owner decision mapping

| Decision | Proposal | Design | Spec | Tasks |
|---|---|---|---|---|
| D1 — Keycloak migration | What Changes; D1 constraint | Owner-approved decisions; §10 Persistence; AC-ENV-09 | Persistent data and safe lifecycle | 3.2, 3.6, 9.3, 10.1; D-M4-17 full supersession in 9.5 |
| D2 — Existing Keycloak client Admin REST | What Changes; D2 constraint | Owner-approved decisions; §6 D2 subsection; AC-ENV-05b | Idempotent initialization | 5.3, 6.1, 10.1 |
| D3 — Image provenance | What Changes; D3 constraint | Owner-approved decisions; §2 Image provenance; AC-ENV-01 | Reproducible Compose stack | 2.2, 2.6, 2.7, 3.5, 10.1 |
| D4 — Host workflow | What Changes; D4 constraint | Owner-approved decisions; §11 Host fallback | Host workflow fallback | 9.5, 9.6 |
| D5 — Compose E2E authentication | What Changes; D5 constraint | Owner-approved decisions; Compose E2E strategy; AC-ENV-06a | Test-only Compose E2E isolation | 9.2, 10.3 |
| D6 — C-16 shared-network residual | What Changes; D6 constraint | Owner-approved decisions; §11 D6 content; AC-ENV-12 | Host workflow fallback — Security and operations baselines agree | 9.5 (add C-16, record D1–D6 approval, supersede D-M4-17 in full including `kcadm`, remove the host `kcadm` path from docs/security.md) |

## 3. Verification notes

- All 11 requirements and 63 scenarios have at least one implementation task.
- D1–D6 are reflected in all four artifacts, with detailed evidence tasks,
  including the D-M4-17 supersession and the exact database/vhost allowlist.
- AC-ENV-05c records exact `postgres:5432/audit_logs?schema=public` and
  `rabbitmq:5672/` default-vhost acceptance.
- The matrix is a planning trace; it is not evidence that implementation or
  runtime tests were executed.
