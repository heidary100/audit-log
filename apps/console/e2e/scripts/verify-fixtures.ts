import assert from 'node:assert/strict';
import {
  publishAllScenarios,
  waitForBatchVisible,
  waitForEventVisible,
  type BatchResultResponse,
  type PublishedScenario,
  type ScenarioName,
  type StoredEventResponse,
} from '../harness/index.ts';

/**
 * Publish and assert the full M4 fixture matrix through the existing M2
 * producer CLI and the read-only REST API.
 *
 * This is a dedicated command (`pnpm -C apps/console fixtures:verify`), not
 * part of the normal Playwright suite, because it waits for consumer
 * processing. It uses only synthetic development identifiers and never logs a
 * token or an audit payload.
 *
 * Assertions cover:
 * - redaction paths and `[REDACTED]` values for the entity-update fixture;
 * - failed-authentication actor-identifier masking;
 * - COMPLETE / SUCCESS, COMPLETE / PARTIAL, COMPLETE / FAILURE batches;
 * - the partial-batch counts/status (IN_PROGRESS, missingCount 1);
 * - the DUPLICATE_SEQUENCE INTEGRITY_ERROR batch.
 */

const PRODUCER_ID = 'admin-console-dev';
const REDACTED = '[REDACTED]';
const REDACTION_TIMEOUT_MS = 30_000;

interface ExpectedBatch {
  readonly status: string;
  readonly overallOutcome: string | null;
  readonly declaredTotal: number | null;
  readonly observedCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly missingCount: number | null;
}

function byName(
  published: readonly PublishedScenario[],
): Map<ScenarioName, PublishedScenario> {
  return new Map(published.map((entry) => [entry.scenario, entry]));
}

function firstEvent(entry: PublishedScenario): string {
  const event = entry.events[0];
  assert.ok(event !== undefined, `${entry.scenario} produced no event`);
  return event.eventId;
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

function assertRedactedEntityUpdate(stored: StoredEventResponse): void {
  assert.equal(stored.redactionApplied, true, 'redactionApplied must be true');
  assert.deepEqual(
    sorted(stored.redactedPaths),
    sorted([
      '/change/before/password',
      '/change/after/password',
      '/change/after/apiKey',
      '/metadata/token',
    ]),
    'redactedPaths must match the fixture sensitive keys',
  );

  const event = stored.event as {
    change?: {
      before?: Record<string, unknown>;
      after?: Record<string, unknown>;
    };
    metadata?: Record<string, unknown>;
  };
  assert.equal(event.change?.before?.['password'], REDACTED);
  assert.equal(event.change?.after?.['password'], REDACTED);
  assert.equal(event.change?.after?.['apiKey'], REDACTED);
  assert.equal(event.metadata?.['token'], REDACTED);
  assert.equal(event.change?.before?.['status'], 'active');
  assert.equal(event.change?.after?.['status'], 'suspended');
}

function assertFailedAuthMasking(
  scenario: string,
  stored: StoredEventResponse,
): void {
  assert.equal(stored.redactionApplied, true, `${scenario}: redactionApplied`);
  assert.ok(
    stored.redactedPaths.includes('/actor/identifier'),
    `${scenario}: /actor/identifier must be a redacted path`,
  );
  const event = stored.event as { actor?: Record<string, unknown> };
  assert.equal(event.actor?.['type'], 'UNRESOLVED');
  assert.equal(
    Object.prototype.hasOwnProperty.call(event.actor ?? {}, 'identifier'),
    false,
    `${scenario}: the claimed identifier must be removed`,
  );
  assert.equal(
    JSON.stringify(stored.event).includes('unknown.user'),
    false,
    `${scenario}: no plaintext claimed identifier may be stored`,
  );
}

async function assertBatch(
  scenario: ScenarioName,
  batchId: string | null,
  expected: ExpectedBatch,
): Promise<BatchResultResponse> {
  assert.ok(batchId !== null, `${scenario} must have a batch id`);
  const batch = await waitForBatchVisible(PRODUCER_ID, batchId, {
    timeoutMs: REDACTION_TIMEOUT_MS,
    until: (value) =>
      value.status === expected.status &&
      value.observedCount >= expected.observedCount,
  });
  assert.equal(batch.status, expected.status, `${scenario}: status`);
  assert.equal(
    batch.overallOutcome,
    expected.overallOutcome,
    `${scenario}: overallOutcome`,
  );
  assert.equal(
    batch.declaredTotal,
    expected.declaredTotal,
    `${scenario}: declaredTotal`,
  );
  assert.equal(batch.observedCount, expected.observedCount, `${scenario}: observed`);
  assert.equal(
    batch.succeededCount,
    expected.succeededCount,
    `${scenario}: succeeded`,
  );
  assert.equal(batch.failedCount, expected.failedCount, `${scenario}: failed`);
  assert.equal(batch.missingCount, expected.missingCount, `${scenario}: missing`);
  return batch;
}

async function run(): Promise<void> {
  const published = byName(await publishAllScenarios());
  const scenarios = [...published.keys()];

  // Redaction and failed-authentication masking.
  const redacted = published.get('redacted-entity-update');
  assert.ok(redacted !== undefined);
  const redactedEvent = await waitForEventVisible(firstEvent(redacted), {
    timeoutMs: REDACTION_TIMEOUT_MS,
  });
  assertRedactedEntityUpdate(redactedEvent);

  for (const scenario of [
    'failed-login-unresolved',
    'failed-logout-unresolved',
  ] as const) {
    const entry = published.get(scenario);
    assert.ok(entry !== undefined);
    const stored = await waitForEventVisible(firstEvent(entry), {
      timeoutMs: REDACTION_TIMEOUT_MS,
    });
    assertFailedAuthMasking(scenario, stored);
  }

  // Complete batches and outcomes.
  await assertBatch('batch-complete-success', published.get('batch-complete-success')?.batchId ?? null, {
    status: 'COMPLETE',
    overallOutcome: 'SUCCESS',
    declaredTotal: 2,
    observedCount: 2,
    succeededCount: 2,
    failedCount: 0,
    missingCount: 0,
  });
  await assertBatch(
    'batch-complete-partial',
    published.get('batch-complete-partial')?.batchId ?? null,
    {
      status: 'COMPLETE',
      overallOutcome: 'PARTIAL',
      declaredTotal: 3,
      observedCount: 3,
      succeededCount: 2,
      failedCount: 1,
      missingCount: 0,
    },
  );
  await assertBatch(
    'batch-complete-failure',
    published.get('batch-complete-failure')?.batchId ?? null,
    {
      status: 'COMPLETE',
      overallOutcome: 'FAILURE',
      declaredTotal: 2,
      observedCount: 2,
      succeededCount: 0,
      failedCount: 2,
      missingCount: 0,
    },
  );

  // Partial batch counts/status.
  await assertBatch('batch-partial', published.get('batch-partial')?.batchId ?? null, {
    status: 'IN_PROGRESS',
    overallOutcome: null,
    declaredTotal: 3,
    observedCount: 2,
    succeededCount: 2,
    failedCount: 0,
    missingCount: 1,
  });

  // Duplicate sequence derives an integrity error.
  const duplicate = published.get('batch-duplicate-sequence');
  assert.ok(duplicate !== undefined);
  const duplicateBatch = await assertBatch(
    'batch-duplicate-sequence',
    duplicate.batchId,
    {
      status: 'INTEGRITY_ERROR',
      overallOutcome: null,
      declaredTotal: 2,
      observedCount: 1,
      succeededCount: 1,
      failedCount: 0,
      missingCount: 1,
    },
  );
  assert.ok(
    duplicateBatch.integrityIssues.some(
      (issue) => issue.code === 'DUPLICATE_SEQUENCE' && issue.count >= 1,
    ),
    'batch-duplicate-sequence must report DUPLICATE_SEQUENCE',
  );

  process.stdout.write(
    `${JSON.stringify(
      {
        message: 'M4 fixture matrix verified through the M2 producer and REST API.',
        producerId: PRODUCER_ID,
        scenarios,
        checked: {
          redactionPaths: true,
          failedAuthMasking: true,
          completeOutcomes: ['SUCCESS', 'PARTIAL', 'FAILURE'],
          partialBatch: 'IN_PROGRESS',
          duplicateSequence: 'INTEGRITY_ERROR',
        },
      },
      null,
      2,
    )}\n`,
  );
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fixture verification failed: ${message}\n`);
  process.exitCode = 1;
});
