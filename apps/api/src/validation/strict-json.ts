import {
  parse,
  type ArrayNode,
  type BooleanNode,
  type NumberNode,
  type ObjectNode,
  type StringNode,
  type ValueNode,
} from '@humanwhocodes/momoa';
import { EventValidationError } from './errors.js';
import { createJsonObject, type JsonObject, type JsonValue } from './json.js';

function malformed(message: string): EventValidationError {
  return new EventValidationError('MALFORMED_JSON', message);
}

function requireWellFormed(value: string, description: string): string {
  // Node 24 provides String.prototype.isWellFormed; the cast keeps the
  // project's es2023 library target without weakening the runtime check.
  const wellFormed = (value as unknown as { isWellFormed(): boolean }).isWellFormed();
  if (!wellFormed) {
    throw malformed(`${description} contains a lone surrogate`);
  }
  return value;
}

function materializeObject(node: ObjectNode): JsonObject {
  const result = createJsonObject();
  const seen = new Set<string>();

  for (const member of node.members) {
    // mode: 'json' restricts member names to String nodes. The cast is
    // deliberate and avoids an untestable JSON5 identifier branch.
    const key = requireWellFormed((member.name as StringNode).value, 'Object key');
    if (seen.has(key)) {
      throw malformed('Duplicate object key');
    }
    seen.add(key);
    result[key] = materializeJsonNode(member.value);
  }

  return result;
}

function materializeArray(node: ArrayNode): JsonValue[] {
  return node.elements.map((element) => materializeJsonNode(element.value));
}

function materializeString(node: StringNode): string {
  return requireWellFormed(node.value, 'String value');
}

function materializeNumber(node: NumberNode): number {
  if (!Number.isFinite(node.value)) {
    throw malformed('Numeric literal is not finite');
  }
  return node.value;
}

function materializeBoolean(node: BooleanNode): boolean {
  return node.value;
}

/**
 * Materialize a Momoa value node into a prototype-safe JSON value, rejecting
 * duplicate keys at any depth, lone surrogates and non-finite numbers before
 * the value can reach the canonicalizer.
 */
export function materializeJsonNode(node: ValueNode): JsonValue {
  switch (node.type) {
    case 'Object':
      return materializeObject(node);
    case 'Array':
      return materializeArray(node);
    case 'String':
      return materializeString(node);
    case 'Number':
      return materializeNumber(node);
    case 'Boolean':
      return materializeBoolean(node);
    case 'Null':
      return null;
    default:
      // JSON mode cannot produce identifiers or non-finite literals. Reaching
      // this branch means the parser contract changed; fail closed.
      throw malformed('Unsupported JSON value');
  }
}

/**
 * Strict JSON parse. `@humanwhocodes/momoa` is used in `mode: 'json'` with
 * trailing commas disallowed; plain `JSON.parse` is never the validator.
 */
export function parseStrictJson(text: string): JsonValue {
  let body: ValueNode;
  try {
    body = parse(text, { mode: 'json' }).body;
  } catch {
    throw malformed('Invalid JSON syntax');
  }
  return materializeJsonNode(body);
}
