/**
 * Test-only helpers for the Keycloak Admin REST unit tests. This file lives
 * under `test/` so it is not part of the production coverage input.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AUDIENCE_MAPPER_NAME,
  CLIENT_ID,
  type JsonObject,
} from '../src/keycloak-admin/representation.js';

export const FIXTURE_PATH = resolve(process.cwd(), '../../infra/keycloak/audit-dev-realm.json');

export function readFixtureRealm(): JsonObject {
  return JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as JsonObject;
}

export function readFixtureClient(): JsonObject {
  const realm = readFixtureRealm();
  const clients = realm['clients'];
  if (!Array.isArray(clients)) {
    throw new Error('fixture clients missing');
  }
  const client = clients.find(
    (entry) =>
      typeof entry === 'object' &&
      entry !== null &&
      (entry as JsonObject)['clientId'] === CLIENT_ID,
  );
  if (client === undefined) {
    throw new Error('fixture audit-console client missing');
  }
  return structuredClone(client as JsonObject);
}

/**
 * A realistic live Admin REST representation: the fixture plus server-generated
 * top-level fields and protocol-mapper ids.
 */
export function currentClient(overrides: JsonObject = {}): JsonObject {
  const client = readFixtureClient();
  const mappers = client['protocolMappers'];
  const protocolMappers = Array.isArray(mappers)
    ? mappers.map((mapper) => ({ ...(mapper as JsonObject), id: 'mapper-id' }))
    : [];
  return {
    ...client,
    id: 'client-id',
    access: { view: true, configure: true, manage: true },
    protocolMappers,
    ...overrides,
  };
}

export function currentMapper(client: JsonObject): JsonObject {
  const mappers = client['protocolMappers'];
  if (!Array.isArray(mappers)) {
    throw new Error('test client has no protocol mappers');
  }
  const mapper = mappers.find(
    (entry) => (entry as JsonObject)['name'] === AUDIENCE_MAPPER_NAME,
  );
  if (mapper === undefined) {
    throw new Error('test client has no audience mapper');
  }
  return mapper as JsonObject;
}

export function jsonResponse(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function tokenResponse(token = 'access-token'): Response {
  return jsonResponse(200, { access_token: token, token_type: 'Bearer' });
}

export function clientListResponse(id = 'client-id'): Response {
  return jsonResponse(200, [{ id, clientId: CLIENT_ID }]);
}

export function errorWithName(name: string, message = 'fetch failed'): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

export type FetchStep = Response | Error;

export interface FetchCall {
  readonly url: string;
  readonly init: RequestInit;
}

/**
 * Deterministic fetch double: returns queued responses (or throws queued
 * errors) and records every call. No network access.
 */
export class ScriptedFetch {
  readonly calls: FetchCall[] = [];
  private readonly queue: FetchStep[];

  constructor(steps: readonly FetchStep[]) {
    this.queue = [...steps];
  }

  readonly fetchFn: typeof fetch = async (input, init) => {
    this.calls.push({ url: String(input), init: init ?? {} });
    const next = this.queue.shift();
    if (next === undefined) {
      throw new Error('unexpected fetch call');
    }
    if (next instanceof Error) {
      throw next;
    }
    return next;
  };

  methods(): string[] {
    return this.calls.map((call) => call.init.method ?? 'GET');
  }
}

export function jsonBody(call: FetchCall): JsonObject {
  return JSON.parse(call.init.body as string) as JsonObject;
}
