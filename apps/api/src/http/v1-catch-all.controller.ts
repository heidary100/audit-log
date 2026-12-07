import { All, Controller, Req } from '@nestjs/common';
import type { Request } from 'express';
import { methodNotAllowed, notFound } from './problem-details.js';
import { isKnownV1GetPath, normalizePathname } from './route-conventions.js';

/**
 * `/v1` catch-all. Global authentication/authorization guards run before
 * this handler, so an unauthenticated unknown path or unsupported method
 * returns 401 first; an authorized caller sees 404 or 405. The concrete GET
 * controllers are registered by the event/batch implementation tasks and
 * take precedence over this fallback.
 */
@Controller('v1')
export class V1CatchAllController {
  @All()
  root(@Req() request: Request): never {
    throw this.forRequest(request);
  }

  @All('*path')
  unknown(@Req() request: Request): never {
    throw this.forRequest(request);
  }

  private forRequest(request: Request): Error {
    const pathname = normalizePathname(request.path);
    if (request.method !== 'GET' && isKnownV1GetPath(pathname)) {
      return methodNotAllowed();
    }
    return notFound();
  }
}
