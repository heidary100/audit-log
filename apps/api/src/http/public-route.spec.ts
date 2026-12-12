import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { isPublicRoute, Public, PUBLIC_ROUTE_KEY } from './public-route.js';

class PrivateController {
  handler(): void {}
}

class PublicMethodController {
  @Public()
  handler(): void {}
}

class ClassLevelMetadataController {
  handler(): void {}
}
Reflect.defineMetadata(PUBLIC_ROUTE_KEY, true, ClassLevelMetadataController);

function context(handler: object, controller: object): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controller,
  } as unknown as ExecutionContext;
}

describe('public route metadata', () => {
  const reflector = new Reflector();

  it('does not treat an unmarked handler as public', () => {
    expect(
      isPublicRoute(
        reflector,
        context(PrivateController.prototype.handler, PrivateController),
      ),
    ).toBe(false);
  });

  it('recognizes method-level @Public metadata', () => {
    expect(
      isPublicRoute(
        reflector,
        context(PublicMethodController.prototype.handler, PublicMethodController),
      ),
    ).toBe(true);
  });

  it('ignores class-level metadata so it cannot expose private handlers', () => {
    expect(
      isPublicRoute(
        reflector,
        context(
          ClassLevelMetadataController.prototype.handler,
          ClassLevelMetadataController,
        ),
      ),
    ).toBe(false);
  });
});
