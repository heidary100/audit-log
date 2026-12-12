# Spec Delta: Development Environment

## Purpose

Provide a reproducible Docker Compose development environment that runs the
complete audit application, its authentication and observability dependencies,
and safe initialization workflows with hot reload and isolated persistent data.

## ADDED Requirements

### Requirement: Reproducible Compose stack

The development environment SHALL define all application, infrastructure and
observability services in the project Compose topology with exact external
image tags and verified digests, deterministic locally built image tags, and
loopback-only published ports.

#### Scenario: Compose configuration is valid

- **WHEN** an operator validates the development Compose configuration
- **THEN** all services, networks, volumes and dependencies resolve without
  error; external images use exact tags plus verified immutable digests;
  locally built images use deterministic project-owned tags; no image uses a
  floating tag

#### Scenario: Complete application starts

- **WHEN** an operator starts the stack with the documented Compose command
- **THEN** PostgreSQL, RabbitMQ, Keycloak, API, consumer, console, Prometheus and
  Grafana start in the same project network

#### Scenario: M5 does not add production containerization

- **WHEN** the Dockerfiles and Compose topology are inspected
- **THEN** the API and console images are development targets only and no
  production image target or production deployment service is present

#### Scenario: Image provenance is recorded

- **WHEN** acceptance evidence is produced
- **THEN** it identifies the actual external images and digests used, the
  deterministic locally built image tags and the relevant base-image digests;
  no digest is invented, and unavailable registry verification is reported as
  unresolved rather than guessed

#### Scenario: Unsafe isolation configuration is rejected

- **WHEN** the Compose configuration uses a floating image tag, host networking,
  privileged mode, a unrelated local resource, a non-loopback published port or an
  overlapping audit/External subnet
- **THEN** the preflight/compose validation rejects the stack

#### Scenario: Host ports are private

- **WHEN** the stack publishes ports to the host
- **THEN** every published port binds to `127.0.0.1` and no service uses host
  networking, privileged mode or a unrelated local resource
- **AND** the audit network subnet does not overlap any unrelated local network

### Requirement: Ordered startup and health

The environment SHALL start infrastructure before initialization, initialization
before application services, and Prometheus independently of target health with
Grafana after Prometheus.

#### Scenario: Infrastructure health gates initialization

- **WHEN** PostgreSQL, RabbitMQ or Keycloak is not healthy
- **THEN** its dependent initialization service does not start

#### Scenario: Internal service endpoints are used

- **WHEN** API, consumer or initialization runs in a container
- **THEN** it uses the explicit internal `postgres` and `rabbitmq` endpoints and
  the internal Keycloak JWKS endpoint rather than the host loopback examples;
  the browser-facing Keycloak issuer remains `127.0.0.1:8180`

#### Scenario: Initialization failure blocks its dependants

- **WHEN** database role or migration initialization fails
- **THEN** both API and consumer startup are blocked and the failure is visible
- **AND WHEN** broker topology initialization fails
- **THEN** consumer startup is blocked while the API may start

#### Scenario: Application health is observable

- **WHEN** the API and consumer containers start
- **THEN** API and consumer liveness expose process state; API readiness
  exposes PostgreSQL state and consumer readiness exposes PostgreSQL/startup
  state; intentional pause/backpressure remains ready and is visible through
  metrics

#### Scenario: Observability starts independently of target health

- **WHEN** Prometheus and Grafana start
- **THEN** Prometheus does not require API/consumer target health to start,
  Grafana waits for Prometheus, and healthy targets are scraped when available

### Requirement: Development hot reload

The environment SHALL run API and console development servers with source
mounts so ordinary source edits do not require image rebuilds.

#### Scenario: API source reload

- **WHEN** a developer edits an API source file inside the mounted workspace
- **THEN** the API watch process reloads the change without rebuilding the API
  image

#### Scenario: Console HMR

- **WHEN** a developer edits a console source file inside the mounted workspace
- **THEN** Vite serves the updated module through HMR without rebuilding the
  console image

#### Scenario: Same-origin API proxy

- **WHEN** the browser calls `/v1` or `/health` through the console origin
- **THEN** Vite proxies the request to the API Compose service and no backend
  CORS rule is added

### Requirement: Keycloak issuer and internal JWKS

The environment SHALL preserve the browser-facing Keycloak issuer while using
internal Compose networking for JWKS retrieval.

#### Scenario: Browser login uses the host issuer

- **WHEN** a user signs in through the console in a browser
- **THEN** Keycloak authorization and tokens use the exact
  `http://127.0.0.1:8180` issuer and the registered console redirect URIs

#### Scenario: API uses internal JWKS

- **WHEN** the API validates a Keycloak access token
- **THEN** it retrieves JWKS from the exact internal Keycloak service endpoint
  and still validates the exact host issuer

#### Scenario: Internal JWKS is mandatory

- **WHEN** the API starts in the Compose stack
- **THEN** `KEYCLOAK_JWKS_URI` is present and the API does not fall back to
  discovery against its own container loopback

#### Scenario: Internal JWKS HTTP exception is gated

- **WHEN** the API uses the exact internal Keycloak JWKS HTTP URL
- **THEN** the development-gated exception accepts it only under the approved
  development/global/synthetic-data gates and rejects arbitrary HTTP,
  non-loopback, redirected or production JWKS URLs

#### Scenario: Issuer mismatch fails closed

- **WHEN** a token issuer, realm or audience does not match the configured
  development values
- **THEN** the API rejects the request with the documented authentication or
  authorization outcome

### Requirement: Development-only Compose endpoint allowlist

The environment SHALL permit only exact Compose service endpoints under an
explicit development, global-read, synthetic-data gate, SHALL validate both the
raw URL representation and its parsed/normalized components, and SHALL reject
every ambiguous, non-canonical or non-approved endpoint.

#### Scenario: Approved endpoints are accepted

- **WHEN** `NODE_ENV=development`, `AUDIT_READ_SCOPE=global` and
  `AUDIT_SYNTHETIC_DATA_ONLY=true`
- **THEN** the exact `postgres:5432/audit_logs` (with only
  `schema=public`), `rabbitmq:5672/` (default vhost `/`) and internal Keycloak
  JWKS endpoints are accepted

#### Scenario: Arbitrary endpoint is rejected

- **WHEN** a database, broker or JWKS URL uses a different host, port, scheme,
  path, database, vhost or query than the approved Compose endpoints
- **THEN** configuration validation fails with a sanitized error

#### Scenario: Connection-string overrides are rejected

- **WHEN** a database or broker URL has unexpected userinfo, a username or
  database/vhost mismatch, any query parameter other than exactly one database
  `schema=public`, a fragment, an empty query delimiter, a percent-encoded
  query name/value, a percent-encoded username, a duplicate query parameter,
  or an encoded/non-canonical variant
- **THEN** raw and parsed validation reject it with a sanitized error; only
  the expected runtime usernames, the `/audit_logs` database with the exact
  `schema=public` query, and the default AMQP vhost `/` are permitted; AMQP
  and JWKS allow no query

#### Scenario: Non-approved database or vhost is rejected

- **WHEN** the database path is not exactly `/audit_logs` or the AMQP vhost is
  not the default `/`
- **THEN** configuration validation rejects it with a sanitized error

#### Scenario: JWKS path variants are rejected

- **WHEN** the internal JWKS URL uses a query, fragment, empty query
  delimiter, trailing slash, encoded path segment, doubled/dot-segment or
  traversal-like path, an extra path segment, or a non-canonical host/port form
- **THEN** the JWKS client and configuration validation reject it after
  checking both the raw and parsed representations

#### Scenario: Missing development gate is rejected

- **WHEN** any of the development, global-read or synthetic-data gates is absent
- **THEN** the Compose allowlist does not apply and the stack is not considered
  M5-ready; non-global development behavior is not claimed to gain a new
  loopback assertion

#### Scenario: Production remains closed

- **WHEN** `NODE_ENV=production` is used with Compose-style endpoints
- **THEN** the production security guard fails closed and no development
  allowlist path is available

#### Scenario: Endpoint variants are canonicalized

- **WHEN** an approved endpoint omits its scheme-default port or uses a
  non-canonical representation
- **THEN** the default is accepted only for the matching scheme when the raw
  and parsed forms are canonical, while case, trailing-dot, IP, IPv6,
  encoded-userinfo, duplicate/encoded query and alternate-port forms are
  rejected

#### Scenario: Raw and parsed representations agree

- **WHEN** an endpoint uses a raw representation that parses to an approved
  URL but contains encoding, duplicate parameters, an empty query delimiter, a
  fragment or a traversal-like path
- **THEN** validation rejects it instead of silently normalizing it into the
  approved endpoint

#### Scenario: Allowlist is not configurable

- **WHEN** an operator supplies an additional host or wildcard through
  environment configuration
- **THEN** it is not added to the approved endpoint set

### Requirement: Idempotent initialization

The environment SHALL reuse the existing role bootstrap, Prisma migrations,
RabbitMQ bootstrap and Keycloak realm/client configuration without destructive
resets.

#### Scenario: Roles precede migrations

- **WHEN** the initialization services run on a fresh database
- **THEN** the least-privilege runtime and migration roles are created before
  Prisma migrations are applied

#### Scenario: Repeated initialization is safe

- **WHEN** the same initialization services run again
- **THEN** role, migration and broker provisioning complete without deleting
  data or duplicating accounts, exchanges, queues or bindings

#### Scenario: Existing Keycloak client is verified

- **WHEN** the Keycloak realm already exists
- **THEN** the approved idempotent one-shot Admin REST operation applies only
  the documented `audit-console` client changes, including `enabled=true`,
  `bearerOnly=false`, `implicitFlowEnabled=false`,
  `serviceAccountsEnabled=false`, `protocol=openid-connect`, the exact
  redirect/web-origin/post-logout/PKCE values, default scopes
  (`profile`, `roles`, `basic`, `web-origins`, `acr`), optional scopes
  (`address`, `phone`) and no `offline_access`; it verifies the post-state,
  preserves protocol-mapper IDs and never unnecessarily recreates or replaces
  the client

#### Scenario: Admin REST preconditions are enforced

- **WHEN** the Keycloak Admin REST credentials or required client-management
  privileges are missing or invalid
- **THEN** the one-shot fails closed with a sanitized error, makes no partial
  destructive replacement and blocks its dependants

#### Scenario: Admin REST re-run is a no-op

- **WHEN** the Admin REST one-shot runs again against the verified client
- **THEN** it makes no changes, preserves mapper IDs and exits successfully
  without recreating or replacing the client

#### Scenario: Admin REST failure preserves the prior client state

- **WHEN** the Admin REST operation fails after authentication or during an
  update
- **THEN** it stops, reports the sanitized failure, leaves the previous client
  state intact or restorable, and does not delete or recreate the client

#### Scenario: Failed initialization blocks startup

- **WHEN** an initialization command exits non-zero
- **THEN** dependent application containers do not start and the failure is
  reported in container logs

### Requirement: Provisioned observability

The environment SHALL scrape the implemented API, consumer and RabbitMQ metrics
and provision the development Grafana datasource, dashboard and existing alert
rules.

#### Scenario: All scrape targets are up

- **WHEN** Prometheus evaluates its development scrape configuration
- **THEN** RabbitMQ's Prometheus plugin is explicitly enabled, and the API,
  consumer and RabbitMQ targets report healthy metric endpoints

#### Scenario: Grafana is provisioned

- **WHEN** Grafana starts with operator-supplied admin credentials
- **THEN** anonymous access is disabled, its Prometheus datasource is healthy
  and the development dashboard loads with panels backed by implemented metrics

#### Scenario: Alert rules are valid

- **WHEN** the existing audit alert rules are checked by Prometheus tooling
- **THEN** every rule is syntactically and structurally valid

#### Scenario: Metrics exposure stays private

- **WHEN** metrics endpoints are published or scraped
- **THEN** host access remains loopback-only, internal reachability is limited
  to the accepted development network, and no token or payload value is exposed
  as a metric label

### Requirement: Configuration and secret separation

The environment SHALL separate runtime, operator/bootstrap and console
configuration and SHALL keep secrets out of images, URLs, logs and committed
files.

#### Scenario: Runtime receives only runtime values

- **WHEN** the API or consumer container starts
- **THEN** it receives runtime database, broker, cursor, Keycloak and bound-limit
  configuration without operator bootstrap credentials

#### Scenario: Operator services receive bootstrap values

- **WHEN** database, broker or Keycloak initialization runs
- **THEN** only the relevant one-shot service receives the operator credentials
  required for that action

#### Scenario: Missing required secret fails fast

- **WHEN** a required cursor signing key, active key ID, Grafana admin password,
  Keycloak bootstrap admin value or the dedicated
  `KEYCLOAK_CONFIG_ADMIN_USERNAME`/`KEYCLOAK_CONFIG_ADMIN_PASSWORD` is absent
- **THEN** startup fails with a sanitized configuration error and no fallback
  secret or bootstrap admin is used

#### Scenario: Environment files are private

- **WHEN** runtime and operator environment files are created
- **THEN** they are gitignored and readable only by the development user
  (`chmod 600`/`umask 077`)

#### Scenario: Console authentication is not bypassed

- **WHEN** the primary Compose console starts
- **THEN** `VITE_AUTH_DISABLED` is explicitly false and authentication uses real
  Keycloak; a test-only bypass console on 5175 is separately labelled

#### Scenario: Secret scan is clean

- **WHEN** the built images, Compose configuration, logs, `docker inspect`
  output and committed files are inspected
- **THEN** no real secret, token, private key or operator password is present,
  and labelled synthetic fixtures are distinguished from real secrets

### Requirement: Persistent data and safe lifecycle

The environment SHALL preserve existing PostgreSQL, RabbitMQ and Keycloak data
across normal stop/start/down/up operations and SHALL add persistent
Prometheus/Grafana volumes.

#### Scenario: Keycloak data migration is verified

- **WHEN** the existing Keycloak container is migrated to the named data volume
- **THEN** Keycloak is quiesced; the data is backed up/copied with verified
  checksums and restored; the container is recreated; the existing realm,
  clients, users, roles, protocol mappers, redirect URIs and relevant
  configuration are verified; the rollback copy is retained until those checks
  pass; if post-recreate verification fails, the rollback copy is restored,
  recreated and re-verified before reporting; if backup, checksum or restore
  verification fails, the migration stops and reports without destructive or
  replacement operations

#### Scenario: Normal lifecycle preserves data

- **WHEN** an operator stops and restarts the stack without deleting volumes
- **THEN** stored audit events, broker state, Keycloak realm data, Prometheus
  history and Grafana state remain available

#### Scenario: Restart preserves an ingested event

- **WHEN** a synthetic event is ingested and the stack is restarted normally
- **THEN** the event remains queryable through the API and console

#### Scenario: Destructive reset is separate

- **WHEN** an operator attempts to delete volumes, reset the database or delete
  queues
- **THEN** the action requires separate explicit owner approval and is never
  part of normal startup or shutdown

#### Scenario: Dependency outage preserves the backlog

- **WHEN** PostgreSQL or RabbitMQ becomes unavailable and later recovers
- **THEN** the consumer pauses/requeues without acking, dropping or
  dead-lettering the backlog, the failure is observable, and stored data
  remains available after recovery

#### Scenario: Keycloak outage does not pause ingestion

- **WHEN** Keycloak becomes unavailable and later recovers
- **THEN** API authentication returns the documented unavailable/sign-in outcome
  while the consumer continues processing because it has no Keycloak dependency

#### Scenario: Acknowledgement follows commit

- **WHEN** the consumer processes a message
- **THEN** it acknowledges only after the database transaction commits, so a
  crash or outage can redeliver while each `eventId` is stored at most once

#### Scenario: Visibility horizon remains consistent

- **WHEN** an event is committed and the documented visibility horizon elapses
- **THEN** it is queryable through the API in the accepted ordering and
  pagination behavior, without an exactly-once claim

#### Scenario: Rejection budget exhaustion pauses safely

- **WHEN** the rejection-store row or byte budget is exhausted
- **THEN** the consumer pauses and requeues in-flight messages without
  acknowledging, dropping or dead-lettering the backlog

#### Scenario: External resources are untouched

- **WHEN** the audit stack is started, stopped or inspected
- **THEN** no External container, network, volume, port or database is accessed,
  stopped, recreated or modified

### Requirement: Host workflow fallback

The environment SHALL make Docker Compose the primary documented development
workflow while retaining the accepted host commands as a supported fallback
for now.

#### Scenario: Documented Compose workflow

- **WHEN** a developer follows the root README
- **THEN** prerequisites, environment setup, startup, URLs, synthetic login,
  ingestion, exploration, observability, logs, health, troubleshooting, HMR,
  migrations, shutdown, persistence and destructive warnings are documented and
  match the implementation

#### Scenario: Security and operations baselines agree

- **WHEN** the Compose exception is documented
- **THEN** `docs/security.md`, `docs/technical-team-review.md` and the decision
  register (C-16) state the exact allowed endpoints
  (`postgres:5432/audit_logs?schema=public`, `rabbitmq:5672/` default vhost,
  internal JWKS path) and purpose, all development-only guards including the
  code-defined/non-configurable allowlist, why the exception exists, what it
  does not permit, the remaining shared-network exposure and why it is not a
  production security posture

#### Scenario: Host fallback still works

- **WHEN** a developer runs the documented host development commands
- **THEN** default loopback hosts, Vite proxy and environment values retain the
  accepted M4 host behavior and the host workflow is documented as supported
  for now, not removed or unnecessarily broken

#### Scenario: No production claim

- **WHEN** the development environment documentation is read
- **THEN** it states that the stack is development/synthetic-data only and does
  not establish production readiness

### Requirement: Test-only Compose E2E isolation

The environment SHALL isolate the Compose E2E authentication harness from
normal development and production configuration.

#### Scenario: E2E bypass is test-only

- **WHEN** the Compose E2E harness runs
- **THEN** it uses a separate, explicitly test-only configuration, is not run
  concurrently with normal development (or uses a separate project without
  shared volumes), and the authentication bypass is not present in the normal
  Compose console

#### Scenario: Normal console and production are unaffected

- **WHEN** normal Compose development or production configuration is used
- **THEN** `VITE_AUTH_DISABLED` remains false or absent and the test-only
  configuration is not included

#### Scenario: E2E boundary is tested

- **WHEN** the test-only configuration is validated
- **THEN** positive tests prove the E2E harness can use the bypass and
  negative tests prove the normal console and production configuration reject
  or omit it
