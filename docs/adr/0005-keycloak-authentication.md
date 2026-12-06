# ADR-0005: Keycloak for REST API authentication and authorization

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval.
- **Date:** 2026-12-05

## Context

Users of the query API must be authenticated and authorized. The team uses
Keycloak as the identity provider.

## Decision

The REST API authenticates callers with **Keycloak-issued bearer tokens**
(OpenID Connect) and authorizes by role. The service validates issuer,
audience, signature (JWKS), and expiry on every request.

Keycloak is **not** the authentication mechanism for RabbitMQ producers.
Producer authentication at the broker is a separate trust boundary
(mechanism is an operations decision); the trusted producer identity it
yields is recorded by the service (ADR-0012). Actor claims inside ingested messages
are recorded evidence, never authorization decisions.

## Consequences

- **Positive:** one identity provider for the team; standard OIDC; no
  home-grown credential store.
- **Negative:** real realm/client/role names must come from operations;
  local development needs a development realm (clearly labeled as such) or
  a stubbed verifier for tests.

## Alternatives considered

- Service-local users/API keys: rejected — diverges from team
  authentication standard and duplicates credential management.
- mTLS for API consumers: not excluded for service clients later, but not
  the user-facing mechanism.

## Phase 1.5 revision

Cross-reference to ADR-0012. Role names, role-claim placement, product-level
read scoping and auditing of reads remain open organizational questions.
