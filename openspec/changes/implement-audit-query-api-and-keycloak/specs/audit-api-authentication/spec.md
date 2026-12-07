# Spec Delta: Audit API Authentication

## Purpose

Authenticates and authorizes query API callers with Keycloak OpenID Connect
bearer tokens, separates 401 from 403, and keeps product-scoping and read-audit
open decisions explicit.

## ADDED Requirements

### Requirement: Bearer token required

Every `/v1` request SHALL require a Keycloak OpenID Connect bearer token. The
configured pre-authentication throttle is evaluated before token validation and
can return 429 for abusive traffic. Missing, malformed, expired or otherwise
invalid tokens SHALL return 401 with a `WWW-Authenticate: Bearer` header.
Health and metrics endpoints SHALL remain unauthenticated.

#### Scenario: Missing token is unauthorized

- **WHEN** a request to a `/v1` endpoint has no bearer token
- **THEN** the service returns 401
- **AND** the response includes `WWW-Authenticate`

#### Scenario: Malformed or expired token is unauthorized

- **WHEN** a token is malformed, expired or not yet valid
- **THEN** the service returns 401

#### Scenario: Throttle precedes authentication

- **WHEN** the configured pre-authentication throttle rejects a request
- **THEN** the service returns 429
- **AND** token validation is not attempted

#### Scenario: Operational endpoints remain open

- **WHEN** a caller requests liveness, readiness or metrics without a token
- **THEN** the existing operational behavior is unchanged

### Requirement: Token validation

The service SHALL verify the token issuer, audience, JWKS signature, expiry and
not-before on every request. It SHALL reject ID tokens and other non-access
tokens using the configured access-token type claim/marker, require a non-empty
string `sub`, and SHALL NOT accept a token that fails any check or whose key
cannot be validated.

#### Scenario: Wrong issuer is rejected

- **WHEN** the token issuer does not equal the configured issuer
- **THEN** the service returns 401

#### Scenario: Wrong audience is rejected

- **WHEN** the token audience does not include the configured audience
- **THEN** the service returns 401

#### Scenario: Invalid signature is rejected

- **WHEN** the token signature does not verify against the selected JWKS key
- **THEN** the service returns 401

#### Scenario: Expired or not-yet-valid token is rejected

- **WHEN** the current time is outside the token's validity window
- **THEN** the service returns 401

#### Scenario: ID token is rejected

- **WHEN** a validly signed ID token carrying roles is presented as a bearer
  token
- **THEN** the service returns 401

#### Scenario: Missing or non-string subject is rejected

- **WHEN** a token has no `sub` or a non-string/empty `sub`
- **THEN** the service returns 401

### Requirement: JWKS failure fails closed

If the JWKS or OpenID discovery document cannot be retrieved or parsed within
the configured timeout, the service SHALL fail closed with a 5xx problem
response. It SHALL NOT treat the caller as anonymous or authorized.

#### Scenario: JWKS timeout is a server error

- **WHEN** the JWKS endpoint times out or is unavailable
- **THEN** a request requiring validation returns a 5xx
- **AND** it is not processed as authorized

#### Scenario: Cached keys do not bypass validation

- **WHEN** a token names an unknown key or a key was rotated out
- **THEN** the service refreshes or rejects according to the JWKS rules
- **AND** never accepts an unverifiable signature

#### Scenario: Explicit insecure JWKS URI fails startup

- **WHEN** an explicit JWKS URI is not HTTPS outside development/test
- **THEN** startup fails with a clear configuration error

#### Scenario: Discovered insecure JWKS URI fails closed

- **WHEN** discovery returns a non-HTTPS JWKS URI outside development/test
- **THEN** authentication fails closed with a 5xx
- **AND** the key set is not used

#### Scenario: Non-HTTPS JWKS redirect is rejected

- **WHEN** a JWKS or discovery request redirects to a non-HTTPS URL outside
  development/test
- **THEN** authentication fails closed with a 5xx
- **AND** the redirected key set is not used

### Requirement: Audit-read role authorization

A valid token SHALL be authorized only when it carries the configured
audit-read role. A missing or insufficient role SHALL return 403; a valid role
SHALL allow the request. Authentication SHALL be distinguished from
authorization.

#### Scenario: Missing role is forbidden

- **WHEN** a valid token does not carry the audit-read role
- **THEN** the service returns 403

#### Scenario: Present role is allowed

- **WHEN** a valid token carries the audit-read role
- **THEN** the request proceeds to query processing

#### Scenario: 401 and 403 are distinct

- **WHEN** the token is invalid versus valid-but-unauthorized
- **THEN** the service returns 401 and 403 respectively

### Requirement: Configurable realm and role mapping

Issuer, audience, client, realm, role name and role-claim placement SHALL be
startup configuration. Production SHALL fail closed when O7 values are missing,
placeholders or point at the development realm. The development realm SHALL be
clearly labelled as such.

#### Scenario: Realm roles are read from the configured claim

- **WHEN** the configured placement is `realm_access.roles`
- **THEN** the audit-read role is read from that claim

#### Scenario: Client roles are read from the configured claim

- **WHEN** the configured placement is `resource_access.<client>.roles`
- **THEN** the audit-read role is read from that client claim

#### Scenario: Missing or placeholder OIDC configuration fails startup

- **WHEN** an OIDC setting is missing, malformed or still a placeholder in
  production
- **THEN** startup fails with a clear configuration error

#### Scenario: Insecure issuer fails startup

- **WHEN** the issuer URL is not HTTPS outside development/test
- **THEN** startup fails with a clear configuration error

#### Scenario: Unsupported token type configuration fails startup

- **WHEN** `KEYCLOAK_TOKEN_TYPE` is `ID` or an unsupported value
- **THEN** startup fails with a clear configuration error

#### Scenario: Production always fails closed while O1 is open

- **WHEN** `NODE_ENV=production` and any M3 scope is configured
- **THEN** startup fails closed
- **AND** no production authorization guarantee is claimed

#### Scenario: Production refuses development placeholder values

- **WHEN** production configuration uses a loopback/`example.invalid`/
  `change_me`/`local-dev` value, the `audit-dev` realm, or the development
  client/role values
- **THEN** startup fails with a clear configuration error
- **AND** M3 unconditionally denies those values; a future O7-approved change
  may update the guard

#### Scenario: Production requires explicit security numeric settings

- **WHEN** a security-relevant numeric M3 setting (cursor TTL, clock
  tolerance, JWKS cache/timeout, throttle, visibility lag, transaction timeout
  or batch staleness) is omitted in production
- **THEN** startup fails with a clear configuration error
- **AND** no development default is inherited

#### Scenario: Development realm is refused in production

- **WHEN** `NODE_ENV=production` and the development realm is selected
- **THEN** startup fails closed

### Requirement: Explicit runtime environment

The service SHALL require an explicit `NODE_ENV` at every runtime and
operator/bootstrap entry point. An unset or empty value SHALL fail startup or
the bootstrap command. Development and test relaxations SHALL apply only when
`NODE_ENV` is explicitly `development` or `test`.

#### Scenario: Unset NODE_ENV fails startup

- **WHEN** `NODE_ENV` is unset
- **THEN** startup fails with a clear configuration error

#### Scenario: Empty NODE_ENV fails startup

- **WHEN** `NODE_ENV` is empty
- **THEN** startup fails with a clear configuration error

#### Scenario: Development relaxation requires explicit mode

- **WHEN** `NODE_ENV=development` is explicitly set
- **THEN** the development realm and HTTP issuer are permitted
- **AND** development-only operator grants are permitted

#### Scenario: Unset mode cannot select development behavior

- **WHEN** `NODE_ENV` is unset and development OIDC values are supplied
- **THEN** startup fails rather than treating the mode as development

#### Scenario: Operator bootstrap without explicit mode fails closed

- **WHEN** `db-bootstrap` or `broker-bootstrap` runs with `NODE_ENV` unset or
  empty
- **THEN** the command fails before granting `CREATEDB`, creating development
  broker accounts or applying development-only configuration

### Requirement: Development-only Keycloak realm

A development-only Keycloak realm, client and synthetic users SHALL be provided
in the project Compose environment. It SHALL use no real credentials and SHALL
NOT be represented as a production identity provider.

#### Scenario: Development stack starts with Keycloak

- **WHEN** the documented project Compose command runs
- **THEN** Keycloak starts on its loopback-only development port
- **AND** the development realm and client are imported

#### Scenario: Synthetic user can obtain a token

- **WHEN** a synthetic development user authenticates to the development realm
- **THEN** the user can obtain a token carrying the audit-read role

#### Scenario: No real identity data is committed

- **WHEN** the development realm import is inspected
- **THEN** it contains only synthetic users and labelled development values
- **AND** no real credential or organizational realm value

### Requirement: Development-only global authorization

Global `audit.read` access SHALL be permitted only with
`NODE_ENV=development`, local infrastructure and synthetic data
(`AUDIT_READ_SCOPE=global`). Production startup SHALL fail closed until
product-level authorization is approved. Product scoping SHALL NOT use
`source.product`, and the policy SHALL remain isolated for a future O1 change.

#### Scenario: Development global access uses synthetic data

- **WHEN** `NODE_ENV=development`, `AUDIT_READ_SCOPE=global`,
  `AUDIT_SYNTHETIC_DATA_ONLY=true`, and database/issuer/explicit-JWKS/broker
  hosts are loopback
- **THEN** a caller with the audit-read role can read local synthetic events
  and batches
- **AND** no production data is present or claimed

#### Scenario: Global access requires the synthetic attestation

- **WHEN** `AUDIT_READ_SCOPE=global` but `AUDIT_SYNTHETIC_DATA_ONLY` is false
  or missing
- **THEN** startup fails closed with a clear configuration error

#### Scenario: Global access requires loopback infrastructure

- **WHEN** `AUDIT_READ_SCOPE=global` and the database, issuer, explicit JWKS
  (if configured) or broker host is not loopback
- **THEN** startup fails closed with a clear configuration error
- **AND** global read access is not served

#### Scenario: Production global access fails startup

- **WHEN** `NODE_ENV=production` and `AUDIT_READ_SCOPE=global` is configured
- **THEN** startup fails closed with a clear configuration error
- **AND** the API does not serve requests

#### Scenario: Production without approved product authorization fails closed

- **WHEN** no approved product-level authorization exists
- **THEN** production startup fails closed
- **AND** no unrestricted-read guarantee is claimed

#### Scenario: Claimed source cannot expand access

- **WHEN** a caller supplies `sourceProduct` or `sourceEnvironment`
- **THEN** the value is a filter only
- **AND** it cannot grant access to another producer's data

#### Scenario: Producer filter is not authorization

- **WHEN** a caller supplies `producerId`
- **THEN** the value filters results under the development-only global posture
- **AND** it is not an authorization boundary

### Requirement: No read auditing

M3 SHALL NOT create audit records for reads. Operational logs are limited to
method, route template, status and duration and SHALL NOT include subject,
filter values or result counts. Metrics are limited to bounded
resource/status/outcome labels, duration, authentication failure reason and
rate-limited counts; they SHALL NOT include subject, filter values, result
counts or event data. Neither logs nor metrics SHALL be represented as an
accountability audit trail. O2 remains open.

#### Scenario: A read creates no audit record

- **WHEN** an authorized caller reads events or a batch
- **THEN** no audit event or rejection row is written

#### Scenario: Operational logs are not an audit trail

- **WHEN** read requests are logged or counted
- **THEN** the service does not claim O2 compliance
- **AND** the decision remains open

#### Scenario: Operational logs omit subject and query values

- **WHEN** a read request is logged
- **THEN** the log contains method, route template, status and duration
- **AND** no subject, filter value or result count appears

#### Scenario: Operational metrics use bounded labels

- **WHEN** read metrics are emitted
- **THEN** labels are limited to bounded resource/status/outcome,
  authentication-failure and rate-limit categories
- **AND** no subject, filter value, result count or event data appears

### Requirement: Authorization before resource lookup

Authentication and role authorization SHALL be evaluated before resource
lookup or filter validation, so unauthenticated or unauthorized callers cannot
probe event or batch existence. Error bodies SHALL NOT echo tokens, claims or
resource existence.

#### Scenario: Missing token wins over invalid parameters

- **WHEN** a request has no token and also has an invalid query parameter
- **THEN** the service returns 401
- **AND** does not evaluate the query

#### Scenario: Missing role wins over resource lookup

- **WHEN** a valid token lacks the role and the requested resource is absent
- **THEN** the service returns 403
- **AND** does not reveal whether the resource exists

### Requirement: Token and key handling

The service SHALL NOT log bearer tokens, authorization headers, raw JWKS
responses or full claim sets. JWT and JWKS verification SHALL use a vetted
library, not bespoke cryptographic verification, and outbound JWKS requests
SHALL use bounded timeouts.

#### Scenario: Tokens are not logged

- **WHEN** authentication succeeds or fails
- **THEN** logs contain no bearer token or authorization header

#### Scenario: JWKS requests are bounded

- **WHEN** the JWKS endpoint is slow or unreachable
- **THEN** the outbound request respects the configured timeout
- **AND** the failure is handled as a closed authentication dependency

#### Scenario: Vetted verification is used

- **WHEN** a token is verified
- **THEN** signature and claims are checked by the reviewed JWT/JWKS library
- **AND** no bespoke JWT parser or signature verifier is used

### Requirement: Keycloak scope boundary

Keycloak authentication SHALL apply only to API callers. It SHALL NOT
authenticate RabbitMQ producers or grant broker, database or ingestion
capabilities; producer identity remains the M2 broker mechanism, and T1 remains
open.

#### Scenario: API token cannot publish

- **WHEN** a caller has a valid API token
- **THEN** the token grants no AMQP publish or consume capability

#### Scenario: Ingestion does not require Keycloak

- **WHEN** a broker-authenticated producer publishes an event
- **THEN** ingestion behavior is unchanged
- **AND** no Keycloak token is required
