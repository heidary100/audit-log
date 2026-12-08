import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  buildFixturePlan,
  SCENARIO_NAMES,
} from '../fixtures/scenarios.ts';
import type {
  AuditEventFixture,
  FixturePlan,
  FixtureRun,
  ScenarioName,
} from '../fixtures/types.ts';
import { createFixtureRun } from './ids.ts';

const execFileAsync = promisify(execFile);

/** `apps/console` (the workspace package root). */
const CONSOLE_ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** `apps/api` (the existing M2 producer CLI lives here). */
const API_ROOT = fileURLToPath(new URL('../../../api', import.meta.url));
/** Git-ignored temporary fixture directory; never part of the bundle. */
const TEMP_FIXTURE_ROOT = fileURLToPath(new URL('../.tmp/fixtures/', import.meta.url));

const PUBLISH_LINE = /^Published eventId=(\S+) messageId=(\S+) attempts=(\d+)$/m;

export interface PublishedEvent {
  readonly eventId: string;
  readonly messageId: string;
  readonly attempts: number;
  /** Server-side temporary file path; never served or committed. */
  readonly fixturePath: string;
  readonly requestId: string | null;
  readonly correlationId: string | null;
  readonly batchId: string | null;
  /** True for an item intentionally rejected by ingestion (duplicate sequence). */
  readonly expectedRejection: boolean;
}

export interface PublishedScenario {
  readonly scenario: ScenarioName;
  readonly runId: string;
  readonly batchId: string | null;
  readonly events: readonly PublishedEvent[];
}

export interface PublishOptions {
  readonly run?: FixtureRun;
  readonly seed?: string;
}

function safeRunSegment(runId: string): string {
  return runId.replace(/[^A-Za-z0-9._-]/g, '_');
}

function sanitizeProcessOutput(value: string | Buffer | undefined): string {
  if (value === undefined) return '';
  const text = value.toString().trim();
  return text.length > 2_000 ? `${text.slice(0, 2_000)}…` : text;
}

function publishedLine(stdout: string): {
  eventId: string;
  messageId: string;
  attempts: number;
} {
  const match = PUBLISH_LINE.exec(stdout);
  if (match === null) {
    throw new Error(
      'The M2 producer CLI did not report a published event. ' +
        `Output: ${sanitizeProcessOutput(stdout) || '<empty>'}`,
    );
  }
  const [, eventId, messageId, attemptsText] = match;
  if (eventId === undefined || messageId === undefined || attemptsText === undefined) {
    throw new Error('The M2 producer CLI returned an incomplete publish result.');
  }
  return {
    eventId,
    messageId,
    attempts: Number.parseInt(attemptsText, 10),
  };
}

/**
 * Publish one canonical event through the existing M2 producer CLI. The CLI
 * reads `AMQP_PRODUCER_URL` from the repository `.env`; broker credentials are
 * never read by console source or the browser. This module only runs in the
 * Node-based E2E harness.
 */
async function publishEvent(
  event: AuditEventFixture,
  plan: FixturePlan,
  run: FixtureRun,
  index: number,
  expectedRejection: boolean,
): Promise<PublishedEvent> {
  const fixturePath = join(
    TEMP_FIXTURE_ROOT,
    safeRunSegment(run.id),
    `${plan.name}-${String(index)}.json`,
  );
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, `${JSON.stringify(event, null, 2)}\n`, 'utf8');

  let stdout: string;
  try {
    const result = await execFileAsync(
      'pnpm',
      ['-C', API_ROOT, 'producer:send', fixturePath],
      {
        cwd: CONSOLE_ROOT,
        env: process.env,
        timeout: 30_000,
        maxBuffer: 1_000_000,
      },
    );
    stdout = result.stdout;
  } catch (error: unknown) {
    const stdoutText =
      typeof error === 'object' && error !== null && 'stdout' in error
        ? sanitizeProcessOutput((error as { stdout?: string | Buffer }).stdout)
        : '';
    const stderrText =
      typeof error === 'object' && error !== null && 'stderr' in error
        ? sanitizeProcessOutput((error as { stderr?: string | Buffer }).stderr)
        : '';
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to publish fixture ${plan.name}[${String(index)}] through the M2 producer CLI. ` +
        `Ensure PostgreSQL, RabbitMQ, the producer account and the repository .env are available. ` +
        `Cause: ${message}` +
        (stderrText.length > 0 ? `\nstderr: ${stderrText}` : '') +
        (stdoutText.length > 0 ? `\nstdout: ${stdoutText}` : ''),
    );
  }

  const published = publishedLine(stdout);
  if (published.eventId !== event.eventId) {
    throw new Error(
      `The producer CLI reported eventId ${published.eventId} but the fixture eventId was ${event.eventId}.`,
    );
  }

  return {
    eventId: event.eventId,
    messageId: published.messageId,
    attempts: published.attempts,
    fixturePath,
    requestId: event.context?.requestId ?? null,
    correlationId: event.context?.correlationId ?? null,
    batchId: event.batch?.batchId ?? null,
    expectedRejection,
  };
}

/** Build and publish every event of one named scenario. */
export async function publishScenario(
  name: ScenarioName,
  options: PublishOptions = {},
): Promise<PublishedScenario> {
  const run = options.run ?? createFixtureRun(options.seed);
  const plan = buildFixturePlan(name, run);
  const events: PublishedEvent[] = [];
  for (const [index, event] of plan.events.entries()) {
    // The second item of the duplicate-sequence scenario is deliberately
    // rejected by ingestion (same producer/batch/sequence), so it never
    // becomes a stored event.
    const expectedRejection =
      name === 'batch-duplicate-sequence' && index === plan.events.length - 1;
    events.push(await publishEvent(event, plan, run, index, expectedRejection));
  }
  return {
    scenario: name,
    runId: run.id,
    batchId: plan.batchId,
    events,
  };
}

/** Publish every scenario; useful for a one-shot local fixture seed. */
export async function publishAllScenarios(
  options: PublishOptions = {},
): Promise<readonly PublishedScenario[]> {
  const run = options.run ?? createFixtureRun(options.seed);
  const published: PublishedScenario[] = [];
  for (const name of SCENARIO_NAMES) {
    published.push(await publishScenario(name, { run }));
  }
  return published;
}

export { SCENARIO_NAMES };
