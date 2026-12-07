import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import { parse } from 'yaml';

const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as (ajv: Ajv2020) => Ajv2020;

const repoRoot = resolve(process.cwd(), '../..');
const openapi = parse(
  readFileSync(resolve(repoRoot, 'docs/schemas/openapi.v1.yaml'), 'utf8'),
) as Record<string, unknown>;
const eventSchema = JSON.parse(
  readFileSync(resolve(repoRoot, 'docs/schemas/event.v1.schema.json'), 'utf8'),
) as Record<string, unknown> & { $id?: string };
eventSchema.$id = 'https://audit.local/event.v1.schema.json';

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(eventSchema);

function compile(ref: string): ValidateFunction {
  return ajv.compile({
    $id: `https://audit.local/openapi-${ref.replace(/[^A-Za-z0-9]/g, '-')}.json`,
    ...openapi,
    $ref: ref,
  });
}

const storedEvent = compile('#/components/schemas/StoredEvent');
const eventPage = compile('#/components/schemas/EventPage');

export function assertStoredEventSchema(value: unknown): void {
  if (!storedEvent(value)) {
    throw new Error(`StoredEvent violates the canonical OpenAPI schema: ${ajv.errorsText(storedEvent.errors)}`);
  }
}

export function assertEventPageSchema(value: unknown): void {
  if (!eventPage(value)) {
    throw new Error(`EventPage violates the canonical OpenAPI schema: ${ajv.errorsText(eventPage.errors)}`);
  }
}
