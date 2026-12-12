import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
} from '@nestjs/common';
import { BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import type { Request, Response } from 'express';
import {
  ProblemDetailsException,
  internalError,
  isV1Path,
  methodNotAllowed,
  serviceUnavailable,
  titleForStatus,
  tooManyRequests,
  type ProblemDocument,
} from './problem-details.js';
import { applyApiSecurityHeaders, suppressEtag } from './security-headers.js';

interface RequestLike {
  readonly path?: string;
  readonly originalUrl?: string;
}

export interface MappedProblem {
  readonly document: ProblemDocument;
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * Map an exception to a sanitized problem document. Known problem-details
 * exceptions keep their fixed detail and headers; framework exceptions map by
 * status only and never echo their message.
 */
export function toProblem(exception: unknown): MappedProblem {
  if (exception instanceof ProblemDetailsException) {
    return {
      document: {
        type: 'about:blank',
        title: exception.title,
        status: exception.status,
        detail: exception.detail,
      },
      headers: exception.headers,
    };
  }

  if (exception instanceof HttpException) {
    const rawStatus = exception.getStatus();
    const status = rawStatus === 422 ? HttpStatus.BAD_REQUEST : rawStatus;
    if (status === HttpStatus.METHOD_NOT_ALLOWED) {
      const mapped = methodNotAllowed();
      return {
        document: {
          type: 'about:blank',
          title: mapped.title,
          status: mapped.status,
          detail: mapped.detail,
        },
        headers: mapped.headers,
      };
    }
    if (status === HttpStatus.TOO_MANY_REQUESTS) {
      const mapped = tooManyRequests(0);
      return {
        document: {
          type: 'about:blank',
          title: mapped.title,
          status: mapped.status,
          detail: mapped.detail,
        },
        headers: mapped.headers,
      };
    }
    if (status === HttpStatus.SERVICE_UNAVAILABLE) {
      const mapped = serviceUnavailable('A required dependency is unavailable.');
      return {
        document: {
          type: 'about:blank',
          title: mapped.title,
          status: mapped.status,
          detail: mapped.detail,
        },
        headers: mapped.headers,
      };
    }
    return {
      document: {
        type: 'about:blank',
        title: titleForStatus(status),
        status,
        detail: `The request could not be processed (HTTP ${status}).`,
      },
      headers: status === HttpStatus.UNAUTHORIZED ? { 'WWW-Authenticate': 'Bearer' } : {},
    };
  }

  const mapped = internalError();
  return {
    document: {
      type: 'about:blank',
      title: mapped.title,
      status: mapped.status,
      detail: mapped.detail,
    },
    headers: mapped.headers,
  };
}

function requestPath(host: ArgumentsHost): string | undefined {
  const request = host.switchToHttp().getRequest<RequestLike>();
  return request.path ?? request.originalUrl;
}

/**
 * `/v1`-scoped problem-details filter. Health, metrics and other unversioned
 * paths are delegated to the Nest base filter so their behavior is unchanged.
 */
@Catch()
export class V1ProblemFilter extends BaseExceptionFilter {
  constructor(private readonly adapterHost: HttpAdapterHost) {
    // Resolve the adapter at catch time. The filter is constructed while the
    // module is being initialized, before HttpAdapterHost has necessarily been
    // attached; capturing it here would leave the unversioned/404 path with an
    // undefined applicationRef and turn a safe 404 into a 500.
    super();
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>();
    const response = host.switchToHttp().getResponse<Response>();
    applyApiSecurityHeaders(response);
    suppressEtag(request, response);

    if (!isV1Path(requestPath(host))) {
      new BaseExceptionFilter(this.adapterHost.httpAdapter).catch(exception, host);
      return;
    }

    const mapped = toProblem(exception);
    response.status(mapped.document.status);
    response.setHeader('Content-Type', 'application/problem+json');
    for (const [name, value] of Object.entries(mapped.headers)) {
      response.setHeader(name, value);
    }
    response.json(mapped.document);
  }
}
