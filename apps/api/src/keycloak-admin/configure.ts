/**
 * Approved D2 orchestration: read the existing `audit-console` client, apply
 * only the fixture-derived delta in place, verify the post-state and restore
 * the recorded pre-change snapshot if the write or verification fails. It never
 * creates, deletes or recreates the client and never touches other clients or
 * realm settings.
 */
import { loadKeycloakAdminConfig } from './config.js';
import { KeycloakConfigError } from './errors.js';
import { loadAuditConsoleClient } from './fixture.js';
import {
  assertAppliedClient,
  assertRollbackRestored,
  buildDesiredClient,
  clientMatchesDesired,
  CLIENT_ID,
  type JsonObject,
  readExistingMapperIds,
} from './representation.js';
import { KeycloakAdminRestClient } from './rest-client.js';

export interface ConfigureAuditConsoleOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly fixturePath: string;
  readonly fetchFn: typeof fetch;
  readonly timeoutMs: number;
}

export type ConfigureAuditConsoleStatus = 'unchanged' | 'updated';

export interface ConfigureAuditConsoleResult {
  readonly status: ConfigureAuditConsoleStatus;
  readonly clientId: typeof CLIENT_ID;
}

async function rollback(
  rest: KeycloakAdminRestClient,
  token: string,
  clientId: string,
  snapshot: JsonObject,
): Promise<void> {
  try {
    await rest.updateClient(token, clientId, snapshot);
    const restored = await rest.getClient(token, clientId);
    assertRollbackRestored(snapshot, restored);
  } catch {
    throw new KeycloakConfigError(
      'audit-console rollback failed after an unsuccessful update; manual operator intervention is required',
    );
  }
}

export async function configureAuditConsoleClient(
  options: ConfigureAuditConsoleOptions,
): Promise<ConfigureAuditConsoleResult> {
  const config = loadKeycloakAdminConfig(options.env);
  const desired = loadAuditConsoleClient(options.fixturePath);
  const rest = new KeycloakAdminRestClient(config, options.fetchFn, options.timeoutMs);

  const token = await rest.requestToken();
  const clientId = await rest.findClientId(token);
  const current = await rest.getClient(token, clientId);
  const mapperIds = readExistingMapperIds(current);
  const target = buildDesiredClient(desired, mapperIds);

  if (clientMatchesDesired(target, current)) {
    assertAppliedClient(target, current, mapperIds);
    return { status: 'unchanged', clientId: CLIENT_ID };
  }

  const snapshot = structuredClone(current);
  try {
    await rest.updateClient(token, clientId, { ...target, id: clientId });
    const applied = await rest.getClient(token, clientId);
    assertAppliedClient(target, applied, mapperIds);
  } catch (error) {
    await rollback(rest, token, clientId, snapshot);
    throw error;
  }
  return { status: 'updated', clientId: CLIENT_ID };
}
