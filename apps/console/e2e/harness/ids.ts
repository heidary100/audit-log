import { createHash, randomBytes } from 'node:crypto';
import type { FixtureRun } from '../fixtures/types.ts';

/**
 * Fixed occurredAt anchor. Using a stable anchor keeps fixture chronology and
 * date-filter fixtures reproducible; only the run identifier changes between
 * invocations so event/batch/trace identifiers stay unique.
 */
export const FIXTURE_OCCURRED_AT_BASE = '2026-12-08T12:00:00.000Z';

/** Create a run whose identifiers are unique but derived deterministically. */
export function createFixtureRun(seed?: string): FixtureRun {
  const configured = seed ?? process.env['E2E_RUN_ID'];
  const id =
    configured !== undefined && configured.length > 0
      ? configured
      : `m4-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  return { id, occurredAtBase: FIXTURE_OCCURRED_AT_BASE };
}

/**
 * Derive a canonical lowercase UUID from a run id and a stable fixture key.
 * The version/variant nibbles are set so the value is a valid UUID; the rest
 * comes from SHA-256, which makes it deterministic for a given run.
 */
export function deterministicUuid(runId: string, key: string): string {
  const raw = createHash('sha256')
    .update(`${runId}:${key}`)
    .digest('hex')
    .slice(0, 32);
  const timeLow = raw.slice(0, 8);
  const timeMid = raw.slice(8, 12);
  const timeHi = `4${raw.slice(13, 16)}`;
  const variant =
    ((Number.parseInt(raw.slice(16, 17), 16) & 0x3) | 0x8).toString(16) +
    raw.slice(17, 20);
  const node = raw.slice(20, 32);
  return `${timeLow}-${timeMid}-${timeHi}-${variant}-${node}`;
}

/** Derive a short request/correlation/trace reference (max 128 chars). */
export function deterministicTraceRef(runId: string, key: string): string {
  return `e2e-${runId}-${key}`.slice(0, 128);
}

/** RFC 3339 UTC timestamp offset from the run's fixed occurredAt anchor. */
export function occurredAt(run: FixtureRun, offsetSeconds: number): string {
  return new Date(
    Date.parse(run.occurredAtBase) + offsetSeconds * 1000,
  ).toISOString();
}
