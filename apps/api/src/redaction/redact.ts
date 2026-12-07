import { isJsonObject, type JsonObject, type JsonValue } from '../validation/json.js';
import { isDeniedKey } from './deny-list.js';

export const REDACTED_VALUE = '[REDACTED]';

export interface AcceptedRedactionResult {
  readonly event: JsonObject;
  readonly redactedPaths: string[];
}

export interface RejectionRedactionResult {
  /** `null` means hash-only: a scalar, unparseable, oversized or too-deep body. */
  readonly redactedPayload: JsonObject | JsonValue[] | null;
  readonly paths: string[];
}

/** RFC 6901 pointer segment escaping. */
export function escapePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function childPath(parent: string, segment: string): string {
  return `${parent}/${escapePointerSegment(segment)}`;
}

function cloneJson(value: JsonValue): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => cloneJson(item));
  }
  if (isJsonObject(value)) {
    const clone = Object.create(null) as JsonObject;
    for (const key of Object.keys(value)) {
      clone[key] = cloneJson(value[key] as JsonValue);
    }
    return clone;
  }
  return value;
}

function maskValue(value: JsonValue, path: string, paths: string[]): JsonValue {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      value[index] = maskValue(value[index] as JsonValue, childPath(path, String(index)), paths);
    }
    return value;
  }

  if (isJsonObject(value)) {
    for (const key of Object.keys(value)) {
      const pointer = childPath(path, key);
      if (isDeniedKey(key)) {
        value[key] = REDACTED_VALUE;
        paths.push(pointer);
      } else {
        value[key] = maskValue(value[key] as JsonValue, pointer, paths);
      }
    }
  }

  return value;
}

function maskFreeFormScope(
  container: JsonObject,
  scope: string,
  basePath: string,
  paths: string[],
): void {
  const value = container[scope];
  if (!isJsonObject(value) && !Array.isArray(value)) {
    return;
  }
  container[scope] = maskValue(value, childPath(basePath, scope), paths);
}

function removeUnresolvedIdentifier(event: JsonObject, paths: string[]): void {
  const actor = event['actor'];
  if (!isJsonObject(actor) || actor['type'] !== 'UNRESOLVED') {
    return;
  }
  if (Object.prototype.hasOwnProperty.call(actor, 'identifier')) {
    delete actor['identifier'];
    paths.push('/actor/identifier');
  }
}

/**
 * Mandatory accepted-event redaction. Masks the free-form `change.*` and
 * `metadata` scopes, removes an UNRESOLVED actor identifier (no HMAC is read
 * or written), and returns the new event plus RFC 6901 pointers. The input is
 * never mutated.
 */
export function redactAcceptedEvent(event: JsonValue): AcceptedRedactionResult {
  if (!isJsonObject(event)) {
    throw new Error('Accepted event must be a JSON object');
  }

  const clone = cloneJson(event) as JsonObject;
  const redactedPaths: string[] = [];

  const change = clone['change'];
  if (isJsonObject(change)) {
    maskFreeFormScope(change, 'before', '/change', redactedPaths);
    maskFreeFormScope(change, 'after', '/change', redactedPaths);
    maskFreeFormScope(change, 'attempted', '/change', redactedPaths);
  }

  maskFreeFormScope(clone, 'metadata', '', redactedPaths);
  removeUnresolvedIdentifier(clone, redactedPaths);

  return { event: clone, redactedPaths };
}

function maskActorIdentifiers(value: JsonValue, path: string, paths: string[]): void {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      maskActorIdentifiers(
        value[index] as JsonValue,
        childPath(path, String(index)),
        paths,
      );
    }
    return;
  }
  if (!isJsonObject(value)) {
    return;
  }

  const actor = value['actor'];
  if (isJsonObject(actor)) {
    const actorType = actor['type'];
    const established = actorType === 'USER' || actorType === 'SERVICE';
    if (
      !established &&
      Object.prototype.hasOwnProperty.call(actor, 'identifier')
    ) {
      actor['identifier'] = REDACTED_VALUE;
      paths.push(childPath(childPath(path, 'actor'), 'identifier'));
    }
  }

  for (const key of Object.keys(value)) {
    maskActorIdentifiers(value[key] as JsonValue, childPath(path, key), paths);
  }
}

/**
 * Rejections keep only a masked object/array payload. Scalar, malformed,
 * oversized and too-deep bodies are hash-only. Recursive deny-list masking is
 * applied across the entire payload, followed by R-01 protection for every
 * nested `actor.identifier` whose actor is UNRESOLVED or indeterminate. A
 * USER/SERVICE-labelled identifier is a documented R-01 residual and remains
 * unchanged.
 */
export function redactRejectionPayload(payload: JsonValue | undefined): RejectionRedactionResult {
  if (payload === undefined || (!isJsonObject(payload) && !Array.isArray(payload))) {
    return { redactedPayload: null, paths: [] };
  }

  const clone = cloneJson(payload) as JsonObject | JsonValue[];
  const paths: string[] = [];
  const masked = maskValue(clone, '', paths);
  maskActorIdentifiers(masked, '', paths);

  return { redactedPayload: masked as JsonObject | JsonValue[], paths };
}
