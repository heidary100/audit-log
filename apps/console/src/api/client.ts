import { getApiBaseUrl, resolveApiBaseUrl } from '../lib/config.js';
import {
  ApiError,
  BadRequestError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  parseRetryAfterSeconds,
  RateLimitedError,
  UnauthorizedError,
  type ProblemDetails,
} from './errors.js';
import { serializeListEventsQuery } from './query.js';
import type {
  BatchResult,
  EventPage,
  ListEventsParams,
  StoredEvent,
} from './types.js';

export type TokenProvider = () => string | null | Promise<string | null>;

export interface ApiClientOptions {
  /**
   * Base URL of the API. Defaults to VITE_API_BASE_URL (empty = same-origin).
   * An explicit value is still validated against the console origin.
   */
  baseUrl?: string;
  /** Returns the current bearer token, or null when signed out. */
  getToken?: TokenProvider;
  /**
   * Called on 401. Return `true` when the caller refreshed/validated the
   * session and the request should be retried exactly once; return `false`
   * (or throw) to surface the 401 without a retry.
   */
  onUnauthorized?: (
    error: UnauthorizedError,
  ) => boolean | Promise<boolean>;
  /**
   * Called when a 401 persists after the single retry. The auth layer starts
   * sign-in; the client never retries again.
   */
  onAuthenticationFailure?: (error: UnauthorizedError) => void;
  /** Injectable fetch, primarily for tests. */
  fetchFn?: typeof fetch;
}

async function readProblem(response: Response): Promise<ProblemDetails | null> {
  const contentType = response.headers.get('content-type') ?? '';
  const looksJson =
    contentType.includes('application/problem+json') ||
    contentType.includes('application/json');
  if (!looksJson) return null;
  try {
    const body: unknown = await response.json();
    if (body !== null && typeof body === 'object') {
      return body as ProblemDetails;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Thin typed wrapper around `fetch` for the read-only audit query API.
 *
 * - Attaches the current bearer token from the auth adapter.
 * - Maps HTTP statuses to distinct error types: 401 (sign in) and 403
 *   (authorization denied) are handled separately from generic failures.
 * - Parses RFC 9457 problem details for a user-facing message.
 */
export class ApiClient {
  private readonly resolveBaseUrl: () => string;
  private readonly getToken: TokenProvider;
  private readonly onUnauthorized:
    | ((error: UnauthorizedError) => boolean | Promise<boolean>)
    | undefined;
  private readonly onAuthenticationFailure:
    | ((error: UnauthorizedError) => void)
    | undefined;
  private readonly fetchFn: typeof fetch;

  constructor(options: ApiClientOptions = {}) {
    const configuredBaseUrl = options.baseUrl;
    this.resolveBaseUrl =
      configuredBaseUrl === undefined
        ? () => getApiBaseUrl()
        : () => resolveApiBaseUrl(configuredBaseUrl, window.location.origin);
    this.getToken = options.getToken ?? (() => null);
    this.onUnauthorized = options.onUnauthorized;
    this.onAuthenticationFailure = options.onAuthenticationFailure;
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  private async request<T>(
    path: string,
    signal?: AbortSignal,
    retried = false,
  ): Promise<T> {
    // Validate the same-origin rule before any request or token is sent.
    const baseUrl = this.resolveBaseUrl();
    const token = await this.getToken();
    const headers = new Headers({ Accept: 'application/json' });
    if (token !== null && token.length > 0) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    let response: Response;
    try {
      const init: RequestInit = {
        method: 'GET',
        headers,
        credentials: 'omit',
      };
      if (signal !== undefined) init.signal = signal;
      response = await this.fetchFn(`${baseUrl}${path}`, init);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw error;
      }
      throw new NetworkError();
    }

    if (response.ok) {
      return (await response.json()) as T;
    }

    const problem = await readProblem(response);
    switch (response.status) {
      case 401: {
        const error = new UnauthorizedError(problem);
        if (retried) {
          this.onAuthenticationFailure?.(error);
          throw error;
        }
        let retry = false;
        try {
          retry = (await this.onUnauthorized?.(error)) === true;
        } catch {
          retry = false;
        }
        if (retry) {
          return this.request<T>(path, signal, true);
        }
        throw error;
      }
      case 403:
        throw new ForbiddenError(problem);
      case 404:
        throw new NotFoundError(problem);
      case 400:
        throw new BadRequestError(problem);
      case 429:
        throw new RateLimitedError(
          problem,
          parseRetryAfterSeconds(response.headers.get('retry-after')),
        );
      default:
        throw new ApiError({
          kind: 'server',
          message:
            problem?.detail ?? `The audit API returned an unexpected ${response.status}.`,
          status: response.status,
          problem,
        });
    }
  }

  listEvents(params?: ListEventsParams, signal?: AbortSignal): Promise<EventPage> {
    const query = serializeListEventsQuery(params);
    return this.request<EventPage>(`/v1/events${query}`, signal);
  }

  getEvent(eventId: string, signal?: AbortSignal): Promise<StoredEvent> {
    return this.request<StoredEvent>(
      `/v1/events/${encodeURIComponent(eventId)}`,
      signal,
    );
  }

  getBatchResult(
    producerId: string,
    batchId: string,
    signal?: AbortSignal,
  ): Promise<BatchResult> {
    return this.request<BatchResult>(
      `/v1/producers/${encodeURIComponent(producerId)}/batches/${encodeURIComponent(batchId)}`,
      signal,
    );
  }
}
