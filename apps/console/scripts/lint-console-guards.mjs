import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * First-party lint guard for API-base configuration.
 *
 * The console may only talk to a same-origin API base (decision D-M4-08):
 * an empty base or a root-relative path. Any absolute base is validated at
 * runtime against the exact console origin; the development loopback API is
 * reached through the same-origin `/v1` Vite/ production-gateway proxy, never
 * as a direct absolute base.
 */
const consoleRoot = fileURLToPath(new URL('..', import.meta.url));
const srcRoot = join(consoleRoot, 'src');

const ALLOWED_API_BASES = new Set(['']);
const FORBIDDEN_SERVER_MODULES = [
  'pg',
  'amqplib',
  '@prisma/client',
  '@playwright/test',
  'playwright',
  'playwright-core',
];
const MODULE_SPECIFIER_PATTERN =
  /(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
const API_BASE_PATTERNS = [
  {
    regex: /DEFAULT_API_BASE_URL\s*=\s*['"]([^'"]*)['"]/g,
    label: 'DEFAULT_API_BASE_URL',
  },
  {
    regex: /\bbaseUrl\s*:\s*['"]([^'"]*)['"]/g,
    label: 'baseUrl',
  },
];

function isAllowedApiBase(value) {
  if (ALLOWED_API_BASES.has(value)) return true;
  return (
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/\\')
  );
}

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) return walk(fullPath);
    return [fullPath];
  });
}

let failed = false;

function report(file, label, value) {
  failed = true;
  console.error(
    `${relative(consoleRoot, file)}: non-same-origin API base (${label}) "${value}" is not allowed. Use an empty or root-relative base and reach the API through the same-origin /v1 proxy.`,
  );
}

function reportBoundary(file, specifier, reason) {
  failed = true;
  console.error(
    `${relative(consoleRoot, file)}: ${reason} ("${specifier}") is not allowed in browser source. The E2E harness lives outside src/dist and must never enter the Vite bundle.`,
  );
}

const sourceFiles = walk(srcRoot).filter(
  (file) =>
    /\.(ts|tsx)$/.test(file) && !/\.(test|spec)\./.test(file),
);

for (const file of sourceFiles) {
  const contents = readFileSync(file, 'utf8');
  for (const { regex, label } of API_BASE_PATTERNS) {
    for (const match of contents.matchAll(regex)) {
      const value = match[1];
      if (!isAllowedApiBase(value)) report(file, label, value);
    }
  }
  for (const match of contents.matchAll(MODULE_SPECIFIER_PATTERN)) {
    const specifier = match[1];
    if (specifier === undefined) continue;
    if (
      specifier === 'e2e' ||
      specifier.startsWith('e2e/') ||
      specifier.includes('/e2e/') ||
      specifier.startsWith('../e2e')
    ) {
      reportBoundary(file, specifier, 'E2E harness import');
    }
    if (
      FORBIDDEN_SERVER_MODULES.some(
        (moduleName) =>
          specifier === moduleName || specifier.startsWith(`${moduleName}/`),
      )
    ) {
      reportBoundary(file, specifier, 'Server-only module');
    }
  }
}

const envExample = join(consoleRoot, '.env.example');
try {
  const contents = readFileSync(envExample, 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const match = /^\s*VITE_API_BASE_URL\s*=\s*(.*)\s*$/.exec(line);
    if (match === null) continue;
    const value = match[1].trim();
    if (!isAllowedApiBase(value)) report(envExample, 'VITE_API_BASE_URL', value);
  }
} catch {
  // The example file is optional for this guard.
}

if (failed) {
  process.exitCode = 1;
}
