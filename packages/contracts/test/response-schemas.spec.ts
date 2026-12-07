import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const openapi = parse(
  readFileSync(resolve(repoRoot, 'docs/schemas/openapi.v1.yaml'), 'utf8'),
) as Record<string, unknown>;
const eventSchema = JSON.parse(
  readFileSync(resolve(repoRoot, 'docs/schemas/event.v1.schema.json'), 'utf8'),
) as Record<string, unknown> & { $id?: string };
eventSchema.$id = 'https://audit.local/event.v1.schema.json';

const ajv = new Ajv2020({ strict: false, allErrors: true });
const addFormats = addFormatsModule as unknown as (instance: Ajv2020) => Ajv2020;
addFormats(ajv);
ajv.addSchema(eventSchema);

function compile(ref: string) {
  return ajv.compile({
    $id: `https://audit.local/openapi-${ref.replace(/[^A-Za-z0-9]/g, '-')}.json`,
    ...openapi,
    $ref: ref,
  });
}

const validateStoredEvent = compile('#/components/schemas/StoredEvent');
const validateEventPage = compile('#/components/schemas/EventPage');
const validateBatchResult = compile('#/components/schemas/BatchResult');

function validEvent(): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    occurredAt: '2026-12-05T09:41:00.000000Z',
    source: { product: 'admin-console', environment: 'production' },
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'SUCCESS',
    actor: { type: 'USER', id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d' },
    entity: { type: 'integration', id: 'int-7' },
    change: { after: { apiKey: '[REDACTED]' } },
  };
}

function storedEvent(): Record<string, unknown> {
  return {
    receivedAt: '2026-12-05T09:43:12.418Z',
    producerId: 'admin-console',
    redactionApplied: true,
    redactedPaths: ['/change/after/apiKey'],
    event: validEvent(),
  };
}

function batchResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    producerId: 'admin-console',
    batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
    status: 'COMPLETE',
    declaredTotal: 3,
    observedCount: 3,
    succeededCount: 2,
    failedCount: 1,
    missingCount: 0,
    overallOutcome: 'PARTIAL',
    integrityIssues: [],
    firstOccurredAt: '2026-12-05T09:50:00Z',
    lastOccurredAt: '2026-12-05T09:50:02Z',
    firstReceivedAt: '2026-12-05T09:50:00.311Z',
    lastReceivedAt: '2026-12-05T09:50:02.950Z',
    ...overrides,
  };
}

function expectValid(validate: ReturnType<typeof compile>, value: unknown): void {
  expect(validate(value), JSON.stringify(validate.errors)).toBe(true);
}

describe('canonical query response schemas', () => {
  it('accepts a representative StoredEvent and EventPage', () => {
    expectValid(validateStoredEvent, storedEvent());
    expectValid(validateEventPage, { items: [storedEvent()], nextCursor: null });
    expectValid(validateEventPage, { items: [], nextCursor: 'opaque-cursor' });
  });

  it('rejects a StoredEvent whose redaction metadata contradicts the paths', () => {
    expect(
      validateStoredEvent({ ...storedEvent(), redactionApplied: false }),
    ).toBe(false);
  });

  it('accepts IN_PROGRESS, COMPLETE and INTEGRITY_ERROR BatchResult shapes', () => {
    expectValid(
      validateBatchResult,
      batchResult({
        status: 'IN_PROGRESS',
        declaredTotal: 150,
        observedCount: 2,
        succeededCount: 2,
        failedCount: 0,
        missingCount: 148,
        overallOutcome: null,
      }),
    );
    expectValid(validateBatchResult, batchResult());
    expectValid(
      validateBatchResult,
      batchResult({
        status: 'INTEGRITY_ERROR',
        declaredTotal: null,
        observedCount: 4,
        succeededCount: 4,
        failedCount: 0,
        missingCount: null,
        overallOutcome: null,
        integrityIssues: [
          { code: 'INCONSISTENT_DECLARED_TOTAL', count: 2 },
          { code: 'DUPLICATE_SEQUENCE', count: 1 },
        ],
      }),
    );
  });

  it('rejects COMPLETE with a non-null missingCount or an integrity issue', () => {
    expect(validateBatchResult(batchResult({ missingCount: 1 }))).toBe(false);
    expect(
      validateBatchResult(
        batchResult({ integrityIssues: [{ code: 'REJECTED_ITEMS', count: 1 }] }),
      ),
    ).toBe(false);
  });

  it('does not expose the deferred actorIdentifier query parameter', () => {
    const raw = readFileSync(resolve(repoRoot, 'docs/schemas/openapi.v1.yaml'), 'utf8');
    expect(raw).not.toMatch(/name: actorIdentifier/);
  });
});
