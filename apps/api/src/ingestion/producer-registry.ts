import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NodeEnv } from '../config/env.validation.js';
import { resolveFromRepositoryRoot } from '../config/paths.js';
import {
  isEventEnvironment,
  isProductIdentifier,
  type EventEnvironment,
} from '../validation/contract.js';

export interface AllowedSource {
  readonly product: string;
  readonly environment: EventEnvironment;
}

export interface ProducerRegistryEntry {
  readonly brokerUserId: string;
  readonly producerId: string;
  readonly allowedSources: readonly AllowedSource[];
}

export interface ProducerRegistry {
  readonly developmentOnly: boolean;
  readonly entries: readonly ProducerRegistryEntry[];
  resolve(brokerUserId: string): ProducerRegistryEntry | undefined;
  isSourceAuthorized(entry: ProducerRegistryEntry, source: AllowedSource): boolean;
}

const ROOT_KEYS = ['developmentOnly', 'producers'] as const;
const ENTRY_KEYS = ['brokerUserId', 'producerId', 'allowedSources'] as const;
const SOURCE_KEYS = ['product', 'environment'] as const;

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
    throw new Error(`Producer registry ${context} has unknown fields: ${unknown.join(', ')}`);
  }
}

function requireNonEmptyString(value: unknown, context: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Producer registry ${context} must be a non-empty string`);
  }
  return value;
}

function parseSource(value: unknown, context: string): AllowedSource {
  const source = asRecord(value);
  if (source === undefined) {
    throw new Error(`Producer registry ${context} must be an object`);
  }
  assertExactKeys(source, SOURCE_KEYS, context);

  const product = requireNonEmptyString(source['product'], `${context}.product`);
  if (!isProductIdentifier(product)) {
    throw new Error(`Producer registry ${context}.product must be lowercase kebab-case`);
  }

  const environment = requireNonEmptyString(source['environment'], `${context}.environment`);
  if (!isEventEnvironment(environment)) {
    throw new Error(
      `Producer registry ${context}.environment must be production, staging or development`,
    );
  }

  return { product, environment };
}

function parseEntry(value: unknown, index: number): ProducerRegistryEntry {
  const context = `producers[${index}]`;
  const entry = asRecord(value);
  if (entry === undefined) {
    throw new Error(`Producer registry ${context} must be an object`);
  }
  assertExactKeys(entry, ENTRY_KEYS, context);

  const brokerUserId = requireNonEmptyString(entry['brokerUserId'], `${context}.brokerUserId`);
  const producerId = requireNonEmptyString(entry['producerId'], `${context}.producerId`);
  if (!isProductIdentifier(producerId)) {
    throw new Error(`Producer registry ${context}.producerId must be lowercase kebab-case`);
  }

  const rawSources = entry['allowedSources'];
  if (!Array.isArray(rawSources) || rawSources.length === 0) {
    throw new Error(`Producer registry ${context}.allowedSources must be a non-empty array`);
  }
  const allowedSources = rawSources.map((source, sourceIndex) =>
    parseSource(source, `${context}.allowedSources[${sourceIndex}]`),
  );

  const seenSources = new Set<string>();
  for (const source of allowedSources) {
    const key = `${source.product}\u0000${source.environment}`;
    if (seenSources.has(key)) {
      throw new Error(`Producer registry ${context} has a duplicate allowed source`);
    }
    seenSources.add(key);
  }

  return { brokerUserId, producerId, allowedSources };
}

function readRegistryFile(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    throw new Error(`Producer registry file is missing or unreadable: ${filePath}`);
  }
}

function parseRegistryJson(source: string, filePath: string): unknown {
  try {
    return JSON.parse(source) as unknown;
  } catch {
    throw new Error(`Producer registry file is not valid JSON: ${filePath}`);
  }
}

function isDevelopmentBrokerUser(brokerUserId: string): boolean {
  const lower = brokerUserId.toLowerCase();
  return (
    brokerUserId === 'audit-producer-dev' ||
    lower.endsWith('-dev') ||
    lower.includes('change_me') ||
    lower.includes('local-dev') ||
    lower.includes('example.invalid')
  );
}

/**
 * Validate a parsed registry and build lookup helpers. Startup fails closed
 * when `NODE_ENV=production` is paired with a development-only registry or
 * development broker users/environments.
 */
export function createProducerRegistry(raw: unknown, nodeEnv: NodeEnv): ProducerRegistry {
  const root = asRecord(raw);
  if (root === undefined) {
    throw new Error('Producer registry root must be an object');
  }
  assertExactKeys(root, ROOT_KEYS, 'root');

  const developmentOnly = root['developmentOnly'];
  if (typeof developmentOnly !== 'boolean') {
    throw new Error('Producer registry developmentOnly must be a boolean');
  }
  if (nodeEnv === 'production' && developmentOnly) {
    throw new Error(
      'NODE_ENV=production cannot use a developmentOnly: true producer registry',
    );
  }

  const rawProducers = root['producers'];
  if (!Array.isArray(rawProducers) || rawProducers.length === 0) {
    throw new Error('Producer registry producers must be a non-empty array');
  }

  const entries = rawProducers.map((producer, index) => parseEntry(producer, index));

  const brokerUsers = new Set<string>();
  const producerIds = new Set<string>();
  for (const entry of entries) {
    if (brokerUsers.has(entry.brokerUserId)) {
      throw new Error(`Producer registry has duplicate brokerUserId: ${entry.brokerUserId}`);
    }
    if (producerIds.has(entry.producerId)) {
      throw new Error(`Producer registry has duplicate producerId: ${entry.producerId}`);
    }
    if (nodeEnv === 'production') {
      if (isDevelopmentBrokerUser(entry.brokerUserId)) {
        throw new Error(
          `Producer registry cannot use development/placeholder brokerUserId in production: ${entry.brokerUserId}`,
        );
      }
      if (entry.allowedSources.some((source) => source.environment === 'development')) {
        throw new Error(
          `Producer registry cannot authorize development source environments in production (${entry.producerId})`,
        );
      }
    }
    brokerUsers.add(entry.brokerUserId);
    producerIds.add(entry.producerId);
  }

  const byBrokerUserId = new Map(entries.map((entry) => [entry.brokerUserId, entry]));

  return {
    developmentOnly,
    entries,
    resolve(brokerUserId: string): ProducerRegistryEntry | undefined {
      return byBrokerUserId.get(brokerUserId);
    },
    isSourceAuthorized(entry: ProducerRegistryEntry, source: AllowedSource): boolean {
      return entry.allowedSources.some(
        (allowed) =>
          allowed.product === source.product && allowed.environment === source.environment,
      );
    },
  };
}

/**
 * Resolve a configured registry path. Relative paths are anchored at the
 * repository root (independent of the process CWD); absolute paths are used
 * unchanged. The module-relative depth is the same for dist/src and
 * dist-test/src.
 */
export function resolveProducerRegistryPath(filePath: string): string {
  return resolveFromRepositoryRoot(dirname(fileURLToPath(import.meta.url)), filePath);
}

/** Load, validate and register the static producer registry at startup. */
export function loadProducerRegistry(filePath: string, nodeEnv: NodeEnv): ProducerRegistry {
  const resolvedPath = resolveProducerRegistryPath(filePath);
  const raw = parseRegistryJson(readRegistryFile(resolvedPath), resolvedPath);
  return createProducerRegistry(raw, nodeEnv);
}
