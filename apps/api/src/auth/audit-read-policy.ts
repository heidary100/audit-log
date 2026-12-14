import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveFromRepositoryRoot } from '../config/paths.js';
import { isProductIdentifier } from '../validation/contract.js';

export interface AuditReadRoleMapping {
  readonly role: string;
  readonly allowedProducerIds: readonly string[];
}

export interface AuditReadPolicy {
  readonly version: 1;
  readonly roleMappings: readonly AuditReadRoleMapping[];
  resolveAllowedProducers(roles: readonly string[]): readonly string[];
}

const ROOT_KEYS = ['version', 'roleMappings'] as const;
const MAPPING_KEYS = ['role', 'allowedProducerIds'] as const;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function assertExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  context: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new Error(`Audit read policy ${context} has unknown fields: ${unknown.join(', ')}`);
  }
}

function parseRoleName(value: unknown, context: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.trim() !== value) {
    throw new Error(`Audit read policy ${context}.role must be a trimmed non-empty string`);
  }
  if (value.includes('*')) {
    throw new Error(`Audit read policy ${context}.role must not contain wildcard characters`);
  }
  return value;
}

function parseMapping(value: unknown, index: number): AuditReadRoleMapping {
  const context = `roleMappings[${index}]`;
  const mapping = asRecord(value);
  if (mapping === undefined) {
    throw new Error(`Audit read policy ${context} must be an object`);
  }
  assertExactKeys(mapping, MAPPING_KEYS, context);

  const role = parseRoleName(mapping['role'], context);

  const rawProducers = mapping['allowedProducerIds'];
  if (!Array.isArray(rawProducers) || rawProducers.length === 0) {
    throw new Error(`Audit read policy ${context}.allowedProducerIds must be a non-empty array`);
  }

  const allowedProducerIds: string[] = [];
  const seenProducers = new Set<string>();
  for (let i = 0; i < rawProducers.length; i += 1) {
    const rawId = rawProducers[i];
    if (typeof rawId !== 'string' || !isProductIdentifier(rawId)) {
      throw new Error(
        `Audit read policy ${context}.allowedProducerIds[${i}] must be lowercase kebab-case`,
      );
    }
    if (seenProducers.has(rawId)) {
      throw new Error(
        `Audit read policy ${context}.allowedProducerIds contains duplicate producerId: ${rawId}`,
      );
    }
    seenProducers.add(rawId);
    allowedProducerIds.push(rawId);
  }

  return { role, allowedProducerIds };
}

function readPolicyFile(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    throw new Error(`Audit read policy file is missing or unreadable: ${filePath}`);
  }
}

function parsePolicyJson(source: string, filePath: string): unknown {
  try {
    return JSON.parse(source) as unknown;
  } catch {
    throw new Error(`Audit read policy file is not valid JSON: ${filePath}`);
  }
}

/** Validate a parsed role-to-producer policy and build a deterministic resolver. */
export function createAuditReadPolicy(raw: unknown): AuditReadPolicy {
  const root = asRecord(raw);
  if (root === undefined) {
    throw new Error('Audit read policy root must be an object');
  }
  assertExactKeys(root, ROOT_KEYS, 'root');

  if (root['version'] !== 1) {
    throw new Error('Audit read policy version must be 1');
  }

  const rawMappings = root['roleMappings'];
  if (!Array.isArray(rawMappings) || rawMappings.length === 0) {
    throw new Error('Audit read policy roleMappings must be a non-empty array');
  }

  const roleMappings = rawMappings.map((entry, index) => parseMapping(entry, index));
  const byRole = new Map<string, readonly string[]>();
  for (const mapping of roleMappings) {
    if (byRole.has(mapping.role)) {
      throw new Error(`Audit read policy has duplicate role: ${mapping.role}`);
    }
    byRole.set(mapping.role, mapping.allowedProducerIds);
  }

  return {
    version: 1,
    roleMappings,
    resolveAllowedProducers(roles: readonly string[]): readonly string[] {
      const allowed = new Set<string>();
      for (const role of roles) {
        const producers = byRole.get(role);
        if (producers !== undefined) {
          for (const producerId of producers) {
            allowed.add(producerId);
          }
        }
      }
      return [...allowed].sort();
    },
  };
}

/** Resolve a policy path anchored at the repository root unless absolute. */
export function resolveAuditReadPolicyPath(filePath: string): string {
  return resolveFromRepositoryRoot(dirname(fileURLToPath(import.meta.url)), filePath);
}

/** Load, parse, and validate the scoped read-authorization policy file. */
export function loadAuditReadPolicy(filePath: string): AuditReadPolicy {
  const resolvedPath = resolveAuditReadPolicyPath(filePath);
  const raw = parsePolicyJson(readPolicyFile(resolvedPath), resolvedPath);
  return createAuditReadPolicy(raw);
}
