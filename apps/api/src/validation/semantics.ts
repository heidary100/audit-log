import {
  isCanonicalUuid,
  isEventEnvironment,
  isSupportedSchemaVersion,
  type EventEnvironment,
} from './contract.js';
import { EventValidationError } from './errors.js';
import { isJsonObject, type JsonValue } from './json.js';

function schemaViolation(message: string, path: string, keyword: string): EventValidationError {
  return new EventValidationError('SCHEMA_VIOLATION', message, [{ path, keyword }]);
}

/**
 * Supported-version check, performed after strict parsing and before JSON
 * Schema validation. A missing or non-string `schemaVersion` is a schema
 * violation; a string outside the supported list is an unsupported version.
 */
export function checkSchemaVersion(value: JsonValue): string {
  if (!isJsonObject(value)) {
    throw schemaViolation('Event body must be a JSON object', '/', 'type');
  }

  const version = value['schemaVersion'];
  if (typeof version !== 'string') {
    throw schemaViolation('schemaVersion must be a string', '/schemaVersion', 'type');
  }
  if (!isSupportedSchemaVersion(version)) {
    throw new EventValidationError(
      'UNSUPPORTED_SCHEMA_VERSION',
      'schemaVersion is not supported',
      [{ path: '/schemaVersion', keyword: 'enum' }],
    );
  }
  return version;
}

function requireCanonicalUuid(value: JsonValue | undefined, path: string): void {
  if (typeof value !== 'string' || !isCanonicalUuid(value)) {
    throw schemaViolation('Identifier is not a canonical lowercase UUID', path, 'pattern');
  }
}

function checkBatch(batch: JsonValue): void {
  if (!isJsonObject(batch)) {
    throw schemaViolation('batch must be an object', '/batch', 'type');
  }

  const batchId = batch['batchId'];
  const sequence = batch['sequence'];
  const total = batch['total'];

  if (batchId === undefined || sequence === undefined || total === undefined) {
    throw schemaViolation('batch requires batchId, sequence and total', '/batch', 'required');
  }

  requireCanonicalUuid(batchId, '/batch/batchId');

  if (typeof sequence !== 'number' || !Number.isInteger(sequence) || sequence < 0) {
    throw schemaViolation('batch.sequence must be a non-negative integer', '/batch/sequence', 'type');
  }
  if (typeof total !== 'number' || !Number.isInteger(total) || total < 1) {
    throw schemaViolation('batch.total must be a positive integer', '/batch/total', 'type');
  }
  if (sequence >= total) {
    throw new EventValidationError(
      'BATCH_SEQUENCE_OUT_OF_RANGE',
      'batch.sequence must be less than batch.total',
      [{ path: '/batch/sequence', keyword: 'exclusiveMaximum' }],
    );
  }
}

/**
 * Semantic rules the JSON Schema cannot express: canonical UUID spelling and
 * `batch.sequence < batch.total`, with all batch fields present together.
 */
export function checkEventSemantics(value: JsonValue): void {
  if (!isJsonObject(value)) {
    throw schemaViolation('Event body must be a JSON object', '/', 'type');
  }

  requireCanonicalUuid(value['eventId'], '/eventId');

  const batch = value['batch'];
  if (batch === undefined || batch === null) {
    return;
  }
  checkBatch(batch);
}

/** Extract the untrusted `source` claim; identity comes only from the broker. */
export function readSourceClaim(
  value: JsonValue,
): { product: string; environment: EventEnvironment } | undefined {
  if (!isJsonObject(value)) {
    return undefined;
  }
  const source = value['source'];
  if (!isJsonObject(source)) {
    return undefined;
  }
  const product = source['product'];
  const environment = source['environment'];
  if (
    typeof product !== 'string' ||
    typeof environment !== 'string' ||
    !isEventEnvironment(environment)
  ) {
    return undefined;
  }
  return { product, environment };
}
