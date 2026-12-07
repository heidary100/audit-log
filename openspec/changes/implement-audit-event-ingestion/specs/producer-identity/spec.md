# Spec Delta: Producer Identity

## Purpose

Defines how the service establishes a trusted producer identity from the
broker connection, maps it to a registered producer, authorizes the source
claims in the event body, and keeps the development broker accounts least
privileged. The production identity mechanism remains an open decision.

## ADDED Requirements

### Requirement: Broker-validated identity is required

Every delivery MUST carry a broker-validated `user_id` that maps to a
registered producer. A message without it SHALL be rejected before its body
is parsed; an unknown identity SHALL be rejected; a forged or mismatching
identity SHALL be refused by the broker.

#### Scenario: Missing broker identity

- **WHEN** a delivery has no `user_id`
- **THEN** it is rejected as `MISSING_PRODUCER_IDENTITY` before the body is
  parsed
- **AND** no event row is stored

#### Scenario: Unknown broker identity

- **WHEN** a delivery carries a broker-validated `user_id` that is not in the
  registry
- **THEN** it is rejected as `UNKNOWN_PRODUCER`

#### Scenario: Forged broker identity

- **WHEN** a producer attempts to publish with a `user_id` that differs from
  its authenticated broker username
- **THEN** the broker refuses the publish
- **AND** the service receives no message to store

#### Scenario: Mismatching broker identity

- **WHEN** a publish attempts to set a `user_id` that does not match the
  authenticated connection username
- **THEN** the broker refuses the publish
- **AND** the service receives no message to classify
- **AND** the service does not derive a producer from a mismatching value

#### Scenario: Registered identity resolves

- **WHEN** a delivery carries a registered broker-validated `user_id`
- **THEN** the service resolves the corresponding `producerId` before
  validation continues

### Requirement: Dedicated least-privilege broker accounts

The development broker SHALL use three dedicated accounts: `audit-bootstrap`
for topology/account provisioning only, `audit-producer-dev` for publishing
only, and `audit-consumer-dev` for consuming only. The runtime consumer SHALL
NOT use administrator credentials. The bootstrap account SHALL NOT be used by
the runtime consumer or synthetic producer. No account SHALL carry the
`impersonator` tag.

#### Scenario: Producer permissions are publish-only

- **WHEN** `audit-producer-dev` attempts to consume from or declare the ingest
  queue
- **THEN** the broker denies the operation
- **AND** the same account can publish to the designated exchange

#### Scenario: Consumer permissions are consume-only

- **WHEN** `audit-consumer-dev` attempts to publish to the exchange, declare
  or delete topology, or call a management write API
- **THEN** the broker or management API denies the operation
- **AND** the same account can passively verify and consume from the ingest
  queue

#### Scenario: Bootstrap is provisioning-only

- **WHEN** the runtime consumer and synthetic producer start
- **THEN** neither uses `audit-bootstrap` credentials
- **AND** only the bootstrap procedure uses the administrative account
- **AND** the runtime environment schema does not declare or read bootstrap,
  management-API or database-bootstrap credentials

#### Scenario: No account carries impersonator

- **WHEN** the three development accounts are inspected
- **THEN** none carries the `impersonator` tag

### Requirement: Runtime rejects administrator broker identities

The runtime `AMQP_CONSUMER_URL` username SHALL be exactly
`audit-consumer-dev`. Startup SHALL reject `audit-bootstrap`,
`RABBITMQ_DEFAULT_USER`, `audit-producer-dev`, any other administrator
identity, or any other username.

#### Scenario: Runtime rejects a non-consumer broker identity

- **WHEN** the runtime `AMQP_CONSUMER_URL` username is not exactly
  `audit-consumer-dev` (including `audit-bootstrap`,
  `RABBITMQ_DEFAULT_USER` or `audit-producer-dev`)
- **THEN** startup fails with a clear configuration error
- **AND** the consumer does not connect with that identity

### Requirement: Static producer registry

The service SHALL load a static registry mapping each broker identity to a
`producerId` and the exact `source.product` and `source.environment` values
it may claim. Missing or invalid registry configuration SHALL fail startup.

#### Scenario: Valid registry loads

- **WHEN** the service starts with a valid registry file
- **THEN** each broker identity resolves to exactly one `producerId` and its
  allowed source values

#### Scenario: Missing registry fails startup

- **WHEN** the configured registry file is missing or unreadable
- **THEN** startup fails with a clear configuration error
- **AND** the consumer does not start

#### Scenario: Invalid registry entry fails startup

- **WHEN** a registry entry has a malformed product, environment or duplicate
  broker identity
- **THEN** startup fails with a clear configuration error

#### Scenario: Registry entries are validated

- **WHEN** the registry is loaded
- **THEN** every product matches the contract's kebab-case rule and every
  environment is one of the contract's supported values

### Requirement: Source authorization

After schema validation, the claimed `source.product` and
`source.environment` MUST match the registry entry for the trusted producer.
A mismatch SHALL be recorded as `PRODUCT_NOT_AUTHORIZED` and acknowledged;
the body's claim SHALL never be used as identity.

#### Scenario: Authorized source is accepted

- **WHEN** the claimed product and environment match the producer's registry
  entry
- **THEN** the event continues to normalization, redaction and persistence

#### Scenario: Unauthorized product is rejected

- **WHEN** the claimed product differs from the producer's registry entry
- **THEN** the delivery is rejected as `PRODUCT_NOT_AUTHORIZED`
- **AND** no event row is stored

#### Scenario: Unauthorized environment is rejected

- **WHEN** the claimed environment is not allowed for the producer
- **THEN** the delivery is rejected as `PRODUCT_NOT_AUTHORIZED`

#### Scenario: A claim cannot grant identity

- **WHEN** a producer claims another product's `source.product`
- **THEN** the claim does not change its trusted `producerId`
- **AND** the event is rejected rather than attributed to the claimed product

### Requirement: Batches are namespaced by trusted producer

Batch identity SHALL be scoped by the trusted `producerId`, never by the
body's `source.product`. Two producers using the same `batchId` SHALL have
independent batches.

#### Scenario: Same batch ID from different producers

- **WHEN** two registered producers publish events with the same `batchId`
- **THEN** the events belong to two independent producer-scoped batches

#### Scenario: Same claimed product, different producers

- **WHEN** two producers claim the same `source.product` but have different
  trusted `producerId` values
- **THEN** their batch positions remain independent

### Requirement: Development-only identity mechanism

M2 SHALL use a development-only validated-`user_id` mechanism with dedicated
producer and consumer broker accounts and no `impersonator` tag. The
production mechanism (T1) remains open, and M2 SHALL fail closed rather than
claim production-grade identity.

#### Scenario: Development accounts cannot impersonate

- **WHEN** the development broker accounts are provisioned
- **THEN** none carries the `impersonator` tag
- **AND** a forged-`user_id` publish is refused

#### Scenario: Production with the development registry fails closed

- **WHEN** the service runs with `NODE_ENV=production` and the registry is
  marked development-only
- **THEN** startup fails with a clear error instead of claiming production
  identity

#### Scenario: A production registry is not implemented

- **WHEN** the configured registry is not marked development-only
- **THEN** startup fails with a clear error that production producer identity
  (T1) is not implemented
- **AND** the service does not claim production authentication

#### Scenario: Development-only status is explicit

- **WHEN** the development registry is loaded
- **THEN** the service records that it is a development-only identity
  mechanism
- **AND** no log or metric claims a production authentication decision
