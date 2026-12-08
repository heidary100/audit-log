import {
  publishAllScenarios,
  publishScenario,
  SCENARIO_NAMES,
  waitForBatchVisible,
  waitForEventVisible,
  type PublishedScenario,
  type ScenarioName,
} from '../harness/index.ts';

const PRODUCER_ID = 'admin-console-dev';

function isScenarioName(value: string): value is ScenarioName {
  return (SCENARIO_NAMES as readonly string[]).includes(value);
}

function usage(): string {
  return [
    'Usage: node e2e/scripts/publish-fixture.ts <scenario|all> [--wait]',
    '',
    'Scenarios:',
    ...SCENARIO_NAMES.map((name) => `  - ${name}`),
    '',
    'Fixtures are written under the git-ignored e2e/.tmp directory and published',
    'through the existing M2 producer CLI as admin-console-dev. Use --wait to poll',
    'the audit API until the events/batches are visible.',
  ].join('\n');
}

async function visibilityFor(
  published: PublishedScenario,
): Promise<Record<string, unknown>> {
  const events = [];
  for (const event of published.events) {
    if (event.expectedRejection) {
      events.push({
        eventId: event.eventId,
        expectedRejection: true,
        note: 'Intentionally rejected by ingestion; verify through the batch integrity result.',
      });
      continue;
    }
    const stored = await waitForEventVisible(event.eventId);
    events.push({
      eventId: event.eventId,
      receivedAt: stored.receivedAt,
      producerId: stored.producerId,
      redactionApplied: stored.redactionApplied,
      redactedPaths: stored.redactedPaths,
    });
  }

  const result: Record<string, unknown> = { events };
  if (published.batchId !== null) {
    const batch = await waitForBatchVisible(PRODUCER_ID, published.batchId);
    result['batch'] = {
      batchId: batch.batchId,
      status: batch.status,
      declaredTotal: batch.declaredTotal,
      observedCount: batch.observedCount,
      succeededCount: batch.succeededCount,
      failedCount: batch.failedCount,
      missingCount: batch.missingCount,
      overallOutcome: batch.overallOutcome,
      integrityIssues: batch.integrityIssues,
    };
  }
  return result;
}

function summary(published: PublishedScenario): Record<string, unknown> {
  return {
    scenario: published.scenario,
    runId: published.runId,
    batchId: published.batchId,
    events: published.events.map((event) => ({
      eventId: event.eventId,
      requestId: event.requestId,
      correlationId: event.correlationId,
      batchId: event.batchId,
      messageId: event.messageId,
      attempts: event.attempts,
      expectedRejection: event.expectedRejection,
    })),
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const wait = args.includes('--wait');
  const targets = args.filter((arg) => !arg.startsWith('--'));
  if (targets.length === 0) {
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 1;
    return;
  }

  const published: PublishedScenario[] = [];
  if (targets.length === 1 && targets[0] === 'all') {
    published.push(...(await publishAllScenarios()));
  } else {
    for (const target of targets) {
      if (!isScenarioName(target)) {
        process.stderr.write(`Unknown scenario: ${target}\n\n${usage()}\n`);
        process.exitCode = 1;
        return;
      }
      published.push(await publishScenario(target));
    }
  }

  const output: Record<string, unknown> = {
    published: published.map(summary),
  };
  if (wait) {
    const visibility: Record<string, unknown> = {};
    for (const entry of published) {
      visibility[entry.scenario] = await visibilityFor(entry);
    }
    output['visibility'] = visibility;
  }

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fixture publish failed: ${message}\n`);
  process.exitCode = 1;
});
