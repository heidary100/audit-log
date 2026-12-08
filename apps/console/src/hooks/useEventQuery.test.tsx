import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ForbiddenError,
  NetworkError,
  RateLimitedError,
  UnauthorizedError,
} from '../api/errors.js';
import type { EventPage, ListEventsParams } from '../api/types.js';
import {
  DATA_REQUEST_TIMEOUT_MS,
  useEventQuery,
  type EventQueryClient,
  type UseEventQueryOptions,
} from './useEventQuery.js';
import type { EventQueryState } from '../lib/event-query-state.js';

const QUERY_A: EventQueryState = {
  filters: { category: 'ENTITY' },
  order: 'occurredAt.desc',
  limit: 50,
};

const QUERY_B: EventQueryState = {
  filters: { category: 'AUTHENTICATION' },
  order: 'occurredAt.desc',
  limit: 25,
};

function page(ids: string[], nextCursor: string | null = null): EventPage {
  return {
    items: ids.map((id) => ({
      receivedAt: '2026-12-05T09:50:00.311Z',
      producerId: 'admin-console',
      redactionApplied: false,
      redactedPaths: [],
      event: {
        schemaVersion: '1.0',
        eventId: id,
        occurredAt: '2026-12-05T09:50:00.000Z',
        source: { product: 'admin-console', environment: 'development' },
        category: 'ENTITY',
        action: 'UPDATE',
        outcome: 'SUCCESS',
      },
    })),
    nextCursor,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface ClientHarness {
  readonly client: EventQueryClient;
  readonly listEvents: ReturnType<typeof vi.fn>;
}

function makeClient(
  implementation: (
    params?: ListEventsParams,
    signal?: AbortSignal,
  ) => Promise<EventPage>,
): ClientHarness {
  const listEvents = vi.fn(implementation);
  return {
    client: { listEvents } as unknown as EventQueryClient,
    listEvents,
  };
}

function options(
  client: EventQueryClient,
  overrides: Partial<UseEventQueryOptions> = {},
): UseEventQueryOptions {
  return {
    client,
    query: QUERY_A,
    cursor: null,
    entryKey: 'entry-1',
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('useEventQuery', () => {
  it('loads a non-empty page', async () => {
    const response = deferred<EventPage>();
    const { client, listEvents } = makeClient(() => response.promise);
    const { result } = renderHook(() => useEventQuery(options(client)));

    expect(result.current.status).toBe('loading');
    expect(result.current.isFetching).toBe(true);

    await act(async () => {
      response.resolve(page(['event-1']));
      await response.promise;
    });

    expect(result.current.status).toBe('success');
    expect(result.current.page?.items).toHaveLength(1);
    expect(result.current.error).toBeNull();
    expect(listEvents).toHaveBeenCalledTimes(1);
    expect(listEvents.mock.calls[0]?.[0]).toEqual({
      category: 'ENTITY',
      order: 'occurredAt.desc',
      limit: 50,
    });
  });

  it('reports an empty page distinctly', async () => {
    const response = deferred<EventPage>();
    const { client } = makeClient(() => response.promise);
    const { result } = renderHook(() => useEventQuery(options(client)));

    await act(async () => {
      response.resolve(page([]));
      await response.promise;
    });

    expect(result.current.status).toBe('empty');
    expect(result.current.page).toEqual({ items: [], nextCursor: null });
  });

  it('preserves typed 401, 403 and 429 errors for later UI', async () => {
    for (const typed of [
      new UnauthorizedError(),
      new ForbiddenError(),
      new RateLimitedError(null, 30),
    ]) {
      const { client } = makeClient(() => Promise.reject(typed));
      const { result } = renderHook(() => useEventQuery(options(client)));

      await waitFor(() => {
        expect(result.current.status).toBe('error');
      });
      expect(result.current.error).toBe(typed);
    }
  });

  it('maps a non-API failure to an error state without leaking it', async () => {
    const { client } = makeClient(() =>
      Promise.reject(new Error('raw internal detail')),
    );
    const { result } = renderHook(() => useEventQuery(options(client)));

    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    expect(result.current.error).toBeNull();
  });

  it('keeps only the current page when responses arrive out of order', async () => {
    const first = deferred<EventPage>();
    const second = deferred<EventPage>();
    const { client } = makeClient((params) =>
      params?.category === 'AUTHENTICATION' ? second.promise : first.promise,
    );
    const { result, rerender } = renderHook(
      (props: UseEventQueryOptions) => useEventQuery(props),
      { initialProps: options(client) },
    );

    rerender(
      options(client, {
        query: QUERY_B,
        entryKey: 'entry-2',
      }),
    );

    await act(async () => {
      second.resolve(page(['event-new']));
      await second.promise;
    });
    expect(result.current.page?.items[0]?.event.eventId).toBe('event-new');

    await act(async () => {
      first.resolve(page(['event-stale']));
      await first.promise;
    });
    expect(result.current.page?.items[0]?.event.eventId).toBe('event-new');
    expect(result.current.status).toBe('success');
  });

  it('requests the next page with the cursor and history-entry identity', async () => {
    const response = deferred<EventPage>();
    const { client, listEvents } = makeClient(() => response.promise);
    const { result, rerender } = renderHook(
      (props: UseEventQueryOptions) => useEventQuery(props),
      { initialProps: options(client) },
    );

    rerender(
      options(client, {
        cursor: 'opaque-next',
        entryKey: 'entry-2',
      }),
    );

    expect(listEvents).toHaveBeenCalledTimes(2);
    expect(listEvents.mock.calls[1]?.[0]).toMatchObject({
      cursor: 'opaque-next',
      limit: 50,
    });
    await act(async () => {
      response.resolve(page(['event-2'], 'opaque-next'));
      await response.promise;
    });
    expect(result.current.page?.nextCursor).toBe('opaque-next');
  });

  it('aborts the request on unmount', async () => {
    const response = deferred<EventPage>();
    let signal: AbortSignal | undefined;
    const { client } = makeClient((_params, requestSignal) => {
      signal = requestSignal;
      return response.promise;
    });
    const { unmount } = renderHook(() => useEventQuery(options(client)));

    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('times out a hung request with the approved 15-second bound', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const { client } = makeClient(
      (_params, requestSignal) =>
        new Promise<EventPage>((_resolve, reject) => {
          signal = requestSignal;
          requestSignal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    const { result } = renderHook(() => useEventQuery(options(client)));

    expect(DATA_REQUEST_TIMEOUT_MS).toBe(15_000);
    expect(result.current.status).toBe('loading');

    await act(async () => {
      vi.advanceTimersByTime(DATA_REQUEST_TIMEOUT_MS);
      await Promise.resolve();
    });

    expect(signal?.aborted).toBe(true);
    expect(result.current.status).toBe('timeout');
    expect(result.current.page).toBeNull();
  });

  it('ignores a late success after the timeout', async () => {
    vi.useFakeTimers();
    const response = deferred<EventPage>();
    const { client } = makeClient(() => response.promise);
    const { result } = renderHook(() => useEventQuery(options(client)));

    await act(async () => {
      vi.advanceTimersByTime(DATA_REQUEST_TIMEOUT_MS);
      await Promise.resolve();
    });
    expect(result.current.status).toBe('timeout');

    await act(async () => {
      response.resolve(page(['late-event']));
      await response.promise;
    });
    expect(result.current.status).toBe('timeout');
    expect(result.current.page).toBeNull();
  });

  it('retries after a failure and replaces the result', async () => {
    const second = deferred<EventPage>();
    let call = 0;
    const { client, listEvents } = makeClient(() => {
      call += 1;
      return call === 1 ? Promise.reject(new NetworkError()) : second.promise;
    });
    const { result } = renderHook(() => useEventQuery(options(client)));

    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    expect(result.current.error).toBeInstanceOf(NetworkError);

    act(() => {
      result.current.retry();
    });
    await act(async () => {
      second.resolve(page(['event-retried']));
      await second.promise;
    });

    expect(listEvents).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('success');
    expect(result.current.page?.items[0]?.event.eventId).toBe('event-retried');
  });

  it('prevents duplicate retries while a request is in flight', async () => {
    const response = deferred<EventPage>();
    const { client, listEvents } = makeClient(() => response.promise);
    const { result } = renderHook(() => useEventQuery(options(client)));

    act(() => {
      result.current.retry();
      result.current.retry();
    });

    expect(listEvents).toHaveBeenCalledTimes(1);
    await act(async () => {
      response.resolve(page([]));
      await response.promise;
    });
  });

  it('does not restart when equivalent query/cursor objects are recreated', async () => {
    const response = deferred<EventPage>();
    const { client, listEvents } = makeClient(() => response.promise);
    const { result, rerender } = renderHook(
      (props: UseEventQueryOptions) => useEventQuery(props),
      {
        initialProps: options(client, {
          query: QUERY_A,
          cursor: 'opaque-next',
        }),
      },
    );

    const firstCall = listEvents.mock.calls[0];
    const firstSignal = firstCall?.[1] as AbortSignal | undefined;

    rerender(
      options(client, {
        query: {
          filters: { ...QUERY_A.filters },
          order: QUERY_A.order,
          limit: QUERY_A.limit,
        },
        cursor: 'opaque-next',
      }),
    );

    expect(listEvents).toHaveBeenCalledTimes(1);
    expect(listEvents.mock.calls[0]).toBe(firstCall);
    expect(firstSignal?.aborted).toBe(false);
    expect(result.current.status).toBe('loading');

    await act(async () => {
      response.resolve(page(['event-stable']));
      await response.promise;
    });
    expect(result.current.status).toBe('success');
    expect(result.current.page?.items[0]?.event.eventId).toBe('event-stable');
  });

  it('cancels a request and can retry afterwards', async () => {
    const second = deferred<EventPage>();
    let call = 0;
    const { client } = makeClient((_params, signal) => {
      call += 1;
      if (call === 1) {
        return new Promise<EventPage>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return second.promise;
    });
    const { result } = renderHook(() => useEventQuery(options(client)));

    act(() => {
      result.current.cancel();
    });
    expect(result.current.status).toBe('cancelled');
    expect(result.current.page).toBeNull();

    act(() => {
      result.current.retry();
    });
    await act(async () => {
      second.resolve(page(['event-after-cancel']));
      await second.promise;
    });
    expect(result.current.status).toBe('success');
  });

  it('never transitions a cancelled request to timeout', async () => {
    vi.useFakeTimers();
    const response = deferred<EventPage>();
    let signal: AbortSignal | undefined;
    const { client, listEvents } = makeClient((_params, requestSignal) => {
      signal = requestSignal;
      return response.promise;
    });
    const { result } = renderHook(() => useEventQuery(options(client)));

    expect(result.current.status).toBe('loading');

    await act(async () => {
      result.current.cancel();
      await Promise.resolve();
    });
    expect(result.current.status).toBe('cancelled');
    expect(signal?.aborted).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(DATA_REQUEST_TIMEOUT_MS);
      await Promise.resolve();
    });

    expect(result.current.status).toBe('cancelled');
    expect(result.current.page).toBeNull();
    expect(result.current.error).toBeNull();

    // A client that ignores the abort must not overwrite the cancelled state.
    await act(async () => {
      response.resolve(page(['stale-after-cancel']));
      await response.promise;
    });

    expect(result.current.status).toBe('cancelled');
    expect(result.current.page).toBeNull();
    expect(result.current.error).toBeNull();
    expect(listEvents).toHaveBeenCalledTimes(1);
  });

  it('does nothing when cancelled while idle', () => {
    const { client, listEvents } = makeClient(() => Promise.resolve(page([])));
    const { result } = renderHook(() =>
      useEventQuery(options(client, { enabled: false })),
    );

    act(() => {
      result.current.cancel();
    });

    expect(result.current.status).toBe('idle');
    expect(listEvents).not.toHaveBeenCalled();
  });

  it('stays idle and does not request while disabled', () => {
    const { client, listEvents } = makeClient(() => Promise.resolve(page([])));
    const { result } = renderHook(() =>
      useEventQuery(options(client, { enabled: false })),
    );

    expect(result.current.status).toBe('idle');
    expect(result.current.isFetching).toBe(false);
    expect(listEvents).not.toHaveBeenCalled();
  });
});
