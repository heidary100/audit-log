/**
 * Canonical audit-event fixture types used by the isolated E2E fixture harness.
 *
 * These types mirror the subset of `docs/schemas/event.v1.schema.json` the
 * harness generates. They live outside `apps/console/src` and are never
 * imported by browser code or the Vite bundle. The harness publishes through
 * the existing M2 synthetic producer CLI; it never writes to PostgreSQL or
 * RabbitMQ directly.
 */

export const FIXTURE_SCHEMA_VERSION = '1.0' as const;

export type FixtureEnvironment = 'development' | 'staging';
export type FixtureCategory = 'ENTITY' | 'AUTHENTICATION';
export type FixtureAction = 'CREATE' | 'UPDATE' | 'DELETE' | 'LOGIN' | 'LOGOUT';
export type FixtureOutcome = 'SUCCESS' | 'FAILURE';
export type FixtureActorType = 'USER' | 'SERVICE' | 'UNRESOLVED';

export interface FixtureActor {
  type: FixtureActorType;
  id?: string | null;
  identifier?: string;
  displayName?: string;
}

export interface FixtureEntity {
  type: string;
  id?: string | null;
  label?: string;
}

export interface FixtureChange {
  before?: unknown;
  after?: unknown;
  attempted?: unknown;
}

export interface FixtureError {
  code: string;
  message?: string;
}

export interface FixtureContext {
  requestId?: string;
  correlationId?: string;
  traceId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface FixtureBatch {
  batchId: string;
  sequence: number;
  total: number;
}

/** A canonical event body accepted by the M2 ingestion path. */
export interface AuditEventFixture {
  schemaVersion: typeof FIXTURE_SCHEMA_VERSION;
  eventId: string;
  occurredAt: string;
  source: {
    product: string;
    environment: FixtureEnvironment;
  };
  category: FixtureCategory;
  action: FixtureAction;
  outcome: FixtureOutcome;
  actor: FixtureActor;
  entity?: FixtureEntity | null;
  change?: FixtureChange | null;
  error?: FixtureError | null;
  context?: FixtureContext;
  batch?: FixtureBatch | null;
  metadata?: Record<string, unknown>;
}

export interface FixtureRun {
  /** Unique run identifier; deterministic UUIDs and trace refs derive from it. */
  readonly id: string;
  /** Fixed occurredAt anchor keeps fixture chronology reproducible. */
  readonly occurredAtBase: string;
}

export type ScenarioName =
  | 'redacted-entity-update'
  | 'failed-login-unresolved'
  | 'failed-logout-unresolved'
  | 'batch-complete-success'
  | 'batch-complete-partial'
  | 'batch-complete-failure'
  | 'batch-partial'
  | 'batch-duplicate-sequence';

export interface FixturePlan {
  readonly name: ScenarioName;
  /** Present only for batch scenarios; namespaced by the fixed producer. */
  readonly batchId: string | null;
  readonly events: readonly AuditEventFixture[];
}
