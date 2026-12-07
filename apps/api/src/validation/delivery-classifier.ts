import type { ProducerRegistry, ProducerRegistryEntry } from '../ingestion/producer-registry.js';
import type { EventSchemaValidator } from './event-schema.js';
import { EventValidationError, type RejectionReason, type ValidationDetail } from './errors.js';
import type { JsonValue } from './json.js';
import { inspectEventPayload } from './limits.js';
import { checkEventSemantics, checkSchemaVersion, readSourceClaim } from './semantics.js';
import { parseStrictJson } from './strict-json.js';
import { normalizeEventOccurredAt } from './timestamp.js';

/**
 * Five-class delivery outcome (docs/messaging.md §5). This slice classifies
 * accepted and permanent-rejection outcomes; persistence adds duplicate,
 * dependency and transient classes.
 */
export type DeliveryOutcome =
  | { readonly class: 'accepted'; readonly producerId: string; readonly event: JsonValue }
  | { readonly class: 'duplicate'; readonly producerId: string }
  | {
      readonly class: 'rejected';
      readonly reason: RejectionReason;
      readonly detail: ValidationDetail[];
      /** Present only when strict parsing produced a value. */
      readonly parsed?: JsonValue | undefined;
      /** Present when identity was resolved before the failure. */
      readonly producerId?: string;
    }
  | { readonly class: 'dependency_unavailable'; readonly cause: string }
  | { readonly class: 'transient_failure'; readonly cause: string };

export interface DeliveryInput {
  /** Broker-validated AMQP `user_id`, if RabbitMQ supplied one. */
  readonly brokerUserId: string | null | undefined;
  readonly body: Uint8Array;
}

export interface DeliveryClassifierDependencies {
  readonly registry: Pick<ProducerRegistry, 'resolve' | 'isSourceAuthorized'>;
  readonly validator: EventSchemaValidator;
  readonly maxPayloadBytes: number;
  readonly maxJsonDepth: number;
}

function rejected(
  error: EventValidationError,
  parsed?: JsonValue,
  producerId?: string,
): DeliveryOutcome {
  return {
    class: 'rejected',
    reason: error.reason,
    detail: error.detail,
    ...(parsed === undefined ? {} : { parsed }),
    ...(producerId === undefined ? {} : { producerId }),
  };
}

function resolveProducer(
  brokerUserId: string | null | undefined,
  registry: Pick<ProducerRegistry, 'resolve'>,
): ProducerRegistryEntry {
  if (brokerUserId === undefined || brokerUserId === null || brokerUserId === '') {
    throw new EventValidationError(
      'MISSING_PRODUCER_IDENTITY',
      'Delivery has no broker-validated user_id',
      [{ path: '/user_id', keyword: 'required' }],
    );
  }

  const entry = registry.resolve(brokerUserId);
  if (entry === undefined) {
    throw new EventValidationError(
      'UNKNOWN_PRODUCER',
      'Broker identity is not registered',
      [{ path: '/user_id', keyword: 'unknownProducer' }],
    );
  }
  return entry;
}

export function assertSourceAuthorized(
  entry: ProducerRegistryEntry,
  value: JsonValue,
  registry: Pick<ProducerRegistry, 'isSourceAuthorized'>,
): void {
  const source = readSourceClaim(value);
  if (source === undefined) {
    throw new EventValidationError(
      'PRODUCT_NOT_AUTHORIZED',
      'Event has no readable source claim',
      [{ path: '/source', keyword: 'authorization' }],
    );
  }
  // The schema already constrains the environment enum; the registry decides
  // whether this producer may claim the exact pair.
  if (!registry.isSourceAuthorized(entry, source)) {
    throw new EventValidationError(
      'PRODUCT_NOT_AUTHORIZED',
      'Producer is not authorized for the claimed source',
      [{ path: '/source', keyword: 'authorization' }],
    );
  }
}

/**
 * Run the documented classification order exactly once:
 * identity -> size -> UTF-8/depth -> strict JSON -> version -> schema ->
 * semantics -> source authorization -> timestamp normalization.
 * The first failure determines the rejection reason and no later stage runs.
 */
export function classifyDelivery(
  input: DeliveryInput,
  dependencies: DeliveryClassifierDependencies,
): DeliveryOutcome {
  let parsed: JsonValue | undefined;
  let entry: ProducerRegistryEntry | undefined;
  try {
    entry = resolveProducer(input.brokerUserId, dependencies.registry);
    const text = inspectEventPayload(
      input.body,
      dependencies.maxPayloadBytes,
      dependencies.maxJsonDepth,
    );
    parsed = parseStrictJson(text);

    checkSchemaVersion(parsed);

    const schemaResult = dependencies.validator.validate(parsed);
    if (!schemaResult.valid) {
      throw new EventValidationError(
        'SCHEMA_VIOLATION',
        'Event does not satisfy the canonical schema',
        schemaResult.detail,
      );
    }

    checkEventSemantics(parsed);
    assertSourceAuthorized(entry, parsed, dependencies.registry);

    return {
      class: 'accepted',
      producerId: entry.producerId,
      event: normalizeEventOccurredAt(parsed),
    };
  } catch (error) {
    if (error instanceof EventValidationError) {
      return rejected(error, parsed, entry?.producerId);
    }
    throw error;
  }
}
