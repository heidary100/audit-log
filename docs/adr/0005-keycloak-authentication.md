# ADR-0005: Keycloak for REST API authentication and authorization

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval |
| **Dates** | Proposed 2026-12-05 (Phase 1); revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0004](0004-rest-query-api.md), [ADR-0012](0012-trusted-producer-identity.md), [security.md §1](../security.md#1-trust-boundaries) |

## Context and problem

Users of the query API must be authenticated and authorized (FR-14), and per
the project brief the team uses Keycloak as its identity provider. Keycloak
is sometimes assumed to also secure message producers. The question is what
Keycloak is, and is not, responsible for.

## Decision

- The REST API authenticates callers with **Keycloak-issued bearer tokens**
  (OpenID Connect) and authorizes by role. The service validates issuer,
  audience, signature (JWKS) and expiry on every request.
- Keycloak is **not** the authentication mechanism for RabbitMQ producers.
  Producer authentication at the broker is a separate trust boundary; the
  trusted producer identity it yields is recorded by the service
  (ADR-0012).
- Actor claims inside ingested messages are recorded evidence, never
  authorization decisions.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| Service-local users or API keys | Rejected | Diverges from the team authentication standard; duplicates credential management |
| mTLS for API consumers | Not excluded for service clients later | Not the user-facing mechanism |

## Rationale

One organizational identity provider and standard OIDC avoid a home-grown
credential store. Keeping producer authentication at the broker avoids
validating expiring tokens long after publication (see ADR-0012).

## Consequences

- **Positive:** one identity provider; standard OIDC; no credential store in
  the service.
- **Negative:** real realm, client and role names must come from operations.
  Local development needs a clearly labelled development realm or a stubbed
  verifier.

## Security and operational implications

- The role model is a single audit-read role (placeholder `audit.read`). M3
  grants global access only in local development with synthetic data; production
  fails closed until product-level authorization (O1) is approved.
- The JWKS endpoint must be reachable for token validation. The behaviour
  during a Keycloak outage (cached keys and their lifetime) is not yet
  specified.
- Reads are not audited as audit events (O2).

## Dependencies

An operations-provided Keycloak realm and client (O7). The Keycloak version
is open until Phase 5 (T10).

## Open questions

O1 (product-level scoping), O2 (auditing reads), O7 (realm, client, role
names and claim placement: `realm_access` or `resource_access.<client>`).

## Revision history

- Phase 1.5: cross-reference to ADR-0012; role names, claim placement,
  scoping and read auditing recorded as open.
- 2026-12-06: restructured; security implications made explicit.
