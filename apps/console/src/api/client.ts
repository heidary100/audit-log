import { getApiBaseUrl } from '../lib/config.js';
import {
  ApiError,
  BadRequestError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
  type ProblemDetails,
} from './errors.js';
import type {
  BatchResult,
  EventPage,
  ListEventsParams,
  StoredEvent,
} from './types.js';

export type TokenProvider = () => string | null | Promise<string | null>;

export interface ApiClientOptions {
  /** Base URL of the API. Defaults to VITE_API_BASE_URL / 127.0.0.1:3100. */
  baseUrl?: string;
  /** Returns the current bearer token, or null when signed out. */
  getToken?: TokenProvider;
  /** Called when a request returns 401, so the auth layer can trigger login. */
  onUnauthorized?: (error: UnauthorizedError) => void;
  /** Injectable fetch, primarily for tests. */
  fetchFn?: typeof fetch;
}

function buildQuery(params: Record<string, unknown> | undefined): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query.length > 0 ? `?${query}` : '';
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
  private readonly baseUrl: string;
  private readonly getToken: TokenProvider;
  private readonly onUnauthorized: ((error: UnauthorizedError) => void) | undefined;
  private readonly fetchFn: typeof fetch;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? getApiBaseUrl()).replace(/\/+$/, '');
    this.getToken = options.getToken ?? (() => null);
    this.onUnauthorized = options.onUnauthorized;
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  private async request<T>(path: string, signal?: AbortSignal): Promise<T> {
    const token = await this.getToken();
    const headers = new Headers({ Accept: 'application/json' });
    if (token !== null && token.length > 0) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    let response: Response;
    try {
      const init: RequestInit = { method: 'GET', headers };
      if (signal !== undefined) init.signal = signal;
      response = await this.fetchFn(`${this.baseUrl}${path}`, init);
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
        this.onUnauthorized?.(error);
        throw error;
      }
      case 403:
        throw new ForbiddenError(problem);
      case 404:
        throw new NotFoundError(problem);
      case 400:
        throw new BadRequestError(problem);
      case 429:
        throw new RateLimitedError(problem);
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
    const query = buildQuery(params as Record<string, unknown> | undefined);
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
