import { createRequire } from 'node:module';
import { ExpressAdapter } from '@nestjs/platform-express';

interface ExpressApplication {
  set(setting: string, value: unknown): unknown;
}

type ExpressFactory = () => ExpressApplication;

// Resolve the same `express` instance that @nestjs/platform-express uses.
// `express` is a direct dependency of the adapter package, not of this
// workspace package; creating the instance through the adapter's resolver
// avoids adding a second, potentially divergent Express copy.
const platformRequire = createRequire(
  createRequire(import.meta.url).resolve('@nestjs/platform-express'),
);
const express = platformRequire('express') as ExpressFactory;

/**
 * Build the Express adapter with canonical routing settings before Nest
 * registers any controller.
 *
 * Express 5 routes case-insensitively and treats a trailing slash as
 * equivalent to no slash by default. The settings must be applied to the
 * Express application *before* the adapter constructor registers its request
 * hook, because that hook creates the router. Case-sensitive and strict
 * routing keep mixed-case/trailing-slash aliases from resolving to the real
 * controllers. The guards are independently default-deny, so this is defense
 * in depth.
 */
export function createCanonicalExpressAdapter(): ExpressAdapter {
  const instance = express();
  instance.set('case sensitive routing', true);
  instance.set('strict routing', true);
  return new ExpressAdapter(instance);
}
