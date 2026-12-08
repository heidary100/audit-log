import {
  FIXTURE_SCHEMA_VERSION,
  type AuditEventFixture,
  type FixtureAction,
  type FixtureActor,
  type FixtureBatch,
  type FixtureChange,
  type FixtureContext,
  type FixtureEntity,
  type FixtureError,
  type FixtureOutcome,
  type FixturePlan,
  type FixtureRun,
  type ScenarioName,
} from './types.ts';
import { deterministicTraceRef, deterministicUuid, occurredAt } from '../harness/ids.ts';

/**
 * Fixed development producer source. `admin-console-dev` is registered for
 * exactly these source pairs in `config/producer-registry.example.json`.
 */
const SOURCE = {
  product: 'admin-console',
  environment: 'development',
} as const;

const USER_AGENT = 'audit-console-e2e/1.0';
const DEFAULT_IP = '203.0.113.10';

function userActor(run: FixtureRun): FixtureActor {
  return {
    type: 'USER',
    id: deterministicUuid(run.id, 'actor:audit-reader'),
    identifier: 'audit-reader',
    displayName: 'Synthetic Audit Reader',
  };
}

function contextFor(
  run: FixtureRun,
  key: string,
  ipAddress: string = DEFAULT_IP,
): FixtureContext {
  return {
    requestId: deterministicTraceRef(run.id, `${key}:request`),
    correlationId: deterministicTraceRef(run.id, `${key}:correlation`),
    ipAddress,
    userAgent: USER_AGENT,
  };
}

interface EntityEventInput {
  readonly run: FixtureRun;
  readonly key: string;
  readonly offsetSeconds: number;
  readonly action: FixtureAction;
  readonly outcome: FixtureOutcome;
  readonly entity: FixtureEntity;
  readonly change: FixtureChange;
  readonly error?: FixtureError;
  readonly batch?: FixtureBatch;
  readonly metadata?: Record<string, unknown>;
  readonly ipAddress?: string;
}

function entityEvent(input: EntityEventInput): AuditEventFixture {
  return {
    schemaVersion: FIXTURE_SCHEMA_VERSION,
    eventId: deterministicUuid(input.run.id, `${input.key}:event`),
    occurredAt: occurredAt(input.run, input.offsetSeconds),
    source: SOURCE,
    category: 'ENTITY',
    action: input.action,
    outcome: input.outcome,
    actor: userActor(input.run),
    entity: input.entity,
    change: input.change,
    error: input.error ?? null,
    context: contextFor(input.run, input.key, input.ipAddress),
    ...(input.batch === undefined ? {} : { batch: input.batch }),
    ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
  };
}

interface AuthFailureInput {
  readonly run: FixtureRun;
  readonly key: string;
  readonly offsetSeconds: number;
  readonly action: 'LOGIN' | 'LOGOUT';
  readonly error: FixtureError;
  readonly ipAddress?: string;
}

/**
 * A failed authentication event keeps the actor UNRESOLVED. The service
 * removes the claimed identifier and records `/actor/identifier` as a
 * redacted path, which is what the detail-view redaction fixtures exercise.
 */
function authFailureEvent(input: AuthFailureInput): AuditEventFixture {
  return {
    schemaVersion: FIXTURE_SCHEMA_VERSION,
    eventId: deterministicUuid(input.run.id, `${input.key}:event`),
    occurredAt: occurredAt(input.run, input.offsetSeconds),
    source: SOURCE,
    category: 'AUTHENTICATION',
    action: input.action,
    outcome: 'FAILURE',
    actor: {
      type: 'UNRESOLVED',
      id: null,
      identifier: 'unknown.user',
    },
    entity: null,
    change: null,
    error: input.error,
    context: contextFor(input.run, input.key, input.ipAddress),
  };
}

function batchIdFor(run: FixtureRun, scenario: ScenarioName): string {
  return deterministicUuid(run.id, `${scenario}:batch`);
}

function batchFor(batchId: string, sequence: number, total: number): FixtureBatch {
  return { batchId, sequence, total };
}

function redactedEntityUpdate(run: FixtureRun): FixturePlan {
  const name = 'redacted-entity-update';
  return {
    name,
    batchId: null,
    events: [
      entityEvent({
        run,
        key: name,
        offsetSeconds: 0,
        action: 'UPDATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'user',
          id: deterministicUuid(run.id, `${name}:entity`),
          label: 'Synthetic Redacted User',
        },
        change: {
          before: { status: 'active', password: 'before-secret' },
          after: {
            status: 'suspended',
            password: 'after-secret',
            apiKey: 'synthetic-api-key',
          },
        },
        metadata: {
          initiatedVia: 'e2e-fixture',
          token: 'synthetic-token',
        },
      }),
    ],
  };
}

function failedLogin(run: FixtureRun): FixturePlan {
  const name = 'failed-login-unresolved';
  return {
    name,
    batchId: null,
    events: [
      authFailureEvent({
        run,
        key: name,
        offsetSeconds: 1,
        action: 'LOGIN',
        error: {
          code: 'AUTH_INVALID_CREDENTIALS',
          message: 'Invalid username or password.',
        },
        ipAddress: '2001:db8::7',
      }),
    ],
  };
}

function failedLogout(run: FixtureRun): FixturePlan {
  const name = 'failed-logout-unresolved';
  return {
    name,
    batchId: null,
    events: [
      authFailureEvent({
        run,
        key: name,
        offsetSeconds: 2,
        action: 'LOGOUT',
        error: {
          code: 'AUTH_SESSION_NOT_FOUND',
          message: 'The session is no longer active.',
        },
      }),
    ],
  };
}

function completeSuccessBatch(run: FixtureRun): FixturePlan {
  const name = 'batch-complete-success';
  const batchId = batchIdFor(run, name);
  return {
    name,
    batchId,
    events: [
      entityEvent({
        run,
        key: `${name}:0`,
        offsetSeconds: 10,
        action: 'CREATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'user',
          id: deterministicUuid(run.id, `${name}:0:entity`),
          label: 'Synthetic Batch User One',
        },
        change: {
          before: null,
          after: { username: 'batch-user-one', roles: ['operator'], status: 'active' },
        },
        batch: batchFor(batchId, 0, 2),
      }),
      entityEvent({
        run,
        key: `${name}:1`,
        offsetSeconds: 11,
        action: 'CREATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'role',
          id: deterministicUuid(run.id, `${name}:1:entity`),
          label: 'Synthetic Batch Role Two',
        },
        change: {
          before: null,
          after: { name: 'batch-role-two', permissions: ['read:all'] },
        },
        batch: batchFor(batchId, 1, 2),
      }),
    ],
  };
}

function completePartialBatch(run: FixtureRun): FixturePlan {
  const name = 'batch-complete-partial';
  const batchId = batchIdFor(run, name);
  return {
    name,
    batchId,
    events: [
      entityEvent({
        run,
        key: `${name}:0`,
        offsetSeconds: 20,
        action: 'CREATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'user',
          id: deterministicUuid(run.id, `${name}:0:entity`),
          label: 'Synthetic Partial User One',
        },
        change: {
          before: null,
          after: { username: 'partial-user-one', roles: ['operator'], status: 'active' },
        },
        batch: batchFor(batchId, 0, 3),
      }),
      entityEvent({
        run,
        key: `${name}:1`,
        offsetSeconds: 21,
        action: 'CREATE',
        outcome: 'FAILURE',
        entity: { type: 'user', id: null },
        change: {
          attempted: { username: 'duplicate.name', roles: ['operator'] },
        },
        error: {
          code: 'ENTITY_ALREADY_EXISTS',
          message: 'A user with this username already exists.',
        },
        batch: batchFor(batchId, 1, 3),
      }),
      entityEvent({
        run,
        key: `${name}:2`,
        offsetSeconds: 22,
        action: 'CREATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'user',
          id: deterministicUuid(run.id, `${name}:2:entity`),
          label: 'Synthetic Partial User Three',
        },
        change: {
          before: null,
          after: { username: 'partial-user-three', roles: ['operator'], status: 'active' },
        },
        batch: batchFor(batchId, 2, 3),
      }),
    ],
  };
}

function completeFailureBatch(run: FixtureRun): FixturePlan {
  const name = 'batch-complete-failure';
  const batchId = batchIdFor(run, name);
  return {
    name,
    batchId,
    events: [
      entityEvent({
        run,
        key: `${name}:0`,
        offsetSeconds: 30,
        action: 'CREATE',
        outcome: 'FAILURE',
        entity: { type: 'user', id: null },
        change: { attempted: { username: 'blocked.user.one' } },
        error: {
          code: 'POLICY_VIOLATION',
          message: 'The requested user violates the synthetic policy.',
        },
        batch: batchFor(batchId, 0, 2),
      }),
      entityEvent({
        run,
        key: `${name}:1`,
        offsetSeconds: 31,
        action: 'CREATE',
        outcome: 'FAILURE',
        entity: { type: 'user', id: null },
        change: { attempted: { username: 'blocked.user.two' } },
        error: {
          code: 'POLICY_VIOLATION',
          message: 'The requested user violates the synthetic policy.',
        },
        batch: batchFor(batchId, 1, 2),
      }),
    ],
  };
}

function partialBatch(run: FixtureRun): FixturePlan {
  const name = 'batch-partial';
  const batchId = batchIdFor(run, name);
  return {
    name,
    batchId,
    events: [
      entityEvent({
        run,
        key: `${name}:0`,
        offsetSeconds: 40,
        action: 'CREATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'user',
          id: deterministicUuid(run.id, `${name}:0:entity`),
          label: 'Synthetic Incomplete User One',
        },
        change: {
          before: null,
          after: { username: 'incomplete-user-one', roles: ['operator'], status: 'active' },
        },
        batch: batchFor(batchId, 0, 3),
      }),
      entityEvent({
        run,
        key: `${name}:1`,
        offsetSeconds: 41,
        action: 'CREATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'user',
          id: deterministicUuid(run.id, `${name}:1:entity`),
          label: 'Synthetic Incomplete User Two',
        },
        change: {
          before: null,
          after: { username: 'incomplete-user-two', roles: ['operator'], status: 'active' },
        },
        batch: batchFor(batchId, 1, 3),
      }),
    ],
  };
}

/**
 * Two valid items claim the same (producerId, batchId, sequence). The first is
 * stored; the second is rejected as DUPLICATE_BATCH_SEQUENCE and attributed to
 * the batch, so the derived result is INTEGRITY_ERROR with a
 * DUPLICATE_SEQUENCE issue.
 */
function duplicateSequenceBatch(run: FixtureRun): FixturePlan {
  const name = 'batch-duplicate-sequence';
  const batchId = batchIdFor(run, name);
  return {
    name,
    batchId,
    events: [
      entityEvent({
        run,
        key: `${name}:first`,
        offsetSeconds: 50,
        action: 'CREATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'user',
          id: deterministicUuid(run.id, `${name}:first:entity`),
          label: 'Synthetic Duplicate First',
        },
        change: {
          before: null,
          after: { username: 'duplicate-first', roles: ['operator'], status: 'active' },
        },
        batch: batchFor(batchId, 0, 2),
      }),
      entityEvent({
        run,
        key: `${name}:second`,
        offsetSeconds: 51,
        action: 'CREATE',
        outcome: 'SUCCESS',
        entity: {
          type: 'user',
          id: deterministicUuid(run.id, `${name}:second:entity`),
          label: 'Synthetic Duplicate Second',
        },
        change: {
          before: null,
          after: { username: 'duplicate-second', roles: ['operator'], status: 'active' },
        },
        batch: batchFor(batchId, 0, 2),
      }),
    ],
  };
}

const BUILDERS: Record<ScenarioName, (run: FixtureRun) => FixturePlan> = {
  'redacted-entity-update': redactedEntityUpdate,
  'failed-login-unresolved': failedLogin,
  'failed-logout-unresolved': failedLogout,
  'batch-complete-success': completeSuccessBatch,
  'batch-complete-partial': completePartialBatch,
  'batch-complete-failure': completeFailureBatch,
  'batch-partial': partialBatch,
  'batch-duplicate-sequence': duplicateSequenceBatch,
};

export const SCENARIO_NAMES = Object.keys(BUILDERS) as ScenarioName[];

export function buildFixturePlan(
  name: ScenarioName,
  run: FixtureRun,
): FixturePlan {
  return BUILDERS[name](run);
}
