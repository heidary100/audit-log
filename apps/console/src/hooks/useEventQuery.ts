/**
 * Query execution for the read-only event explorer.
 *
 * The hook owns one abortable request per request identity (serialized query +
 * cursor + history entry), ignores superseded responses, prevents duplicate
 * submissions and bounds a hung request with the approved 15-second
 * development timeout (T9 final). It never reuses another query's data.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/client.js';
import { ApiError } from '../api/errors.js';
import { serializeListEventsQuery } from '../api/query.js';
import type { EventPage } from '../api/types.js';
import {
  toListEventsParams,
  type EventQueryState,
} from '../lib/event-query-state.js';

/** Approved development/browser request timeout (T9 final). */
export const DATA_REQUEST_TIMEOUT_MS = 15_000;

export type EventQueryClient = Pick<ApiClient, 'listEvents'>;

export type EventQueryStatus =
  | 'idle'
  | 'loading'
  | 'success'
  | 'empty'
  | 'error'
  | 'cancelled'
  | 'timeout';

export interface UseEventQueryOptions {
  readonly client: EventQueryClient;
  readonly query: EventQueryState;
  /** Cursor from the current browser-history entry, never from the URL. */
  readonly cursor: string | null;
  /** React Router location key identifying the history entry. */
  readonly entryKey: string;
  /** When false no request starts (for example invalid local filters). */
  readonly enabled?: boolean;
  readonly timeoutMs?: number;
}

export interface EventQueryResult {
  readonly status: EventQueryStatus;
  readonly page: EventPage | null;
  /** Typed API error for later 401/403/429 presentation. */
  readonly error: ApiError | null;
  readonly isFetching: boolean;
  readonly cancel: () => void;
  readonly retry: () => void;
}

interface InternalState {
  readonly status: EventQueryStatus;
  readonly page: EventPage | null;
  readonly error: ApiError | null;
}

const IDLE_STATE: InternalState = {
  status: 'idle',
  page: null,
  error: null,
};

export function useEventQuery({
  client,
  query,
  cursor,
  entryKey,
  enabled = true,
  timeoutMs = DATA_REQUEST_TIMEOUT_MS,
}: UseEventQueryOptions): EventQueryResult {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<InternalState>(IDLE_STATE);
  const sequenceRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRef = useRef<EventQueryStatus>('idle');
  statusRef.current = state.status;

  const params = toListEventsParams(query, cursor);
  const identity = `${serializeListEventsQuery(params)}\u0000${cursor ?? ''}\u0000${entryKey}`;
  // Keep the latest params for the serialized identity. Recreated but
  // equivalent query/cursor objects must not restart the request.
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      sequenceRef.current += 1;
      clearTimer();
      controllerRef.current?.abort();
      controllerRef.current = null;
      setState(IDLE_STATE);
      return;
    }

    const requestId = sequenceRef.current + 1;
    sequenceRef.current = requestId;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ status: 'loading', page: null, error: null });

    let timedOut = false;
    timerRef.current = setTimeout(() => {
      timedOut = true;
      timerRef.current = null;
      controllerRef.current = null;
      controller.abort();
      setState({ status: 'timeout', page: null, error: null });
    }, timeoutMs);

    const settle = (): void => {
      clearTimer();
      controllerRef.current = null;
    };

    client
      .listEvents(paramsRef.current, controller.signal)
      .then((page) => {
        if (sequenceRef.current !== requestId || timedOut) return;
        settle();
        setState({
          status: page.items.length === 0 ? 'empty' : 'success',
          page,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (sequenceRef.current !== requestId || timedOut) return;
        settle();
        setState({
          status: 'error',
          page: null,
          error: error instanceof ApiError ? error : null,
        });
      });

    return () => {
      clearTimer();
      controller.abort();
      if (sequenceRef.current === requestId) sequenceRef.current += 1;
      controllerRef.current = null;
    };
    // The request identity is the serialized query/cursor/history entry. The
    // live `query`/`cursor` objects are read through `paramsRef` so a parent
    // re-render that recreates equivalent objects does not issue a request.
  }, [client, identity, enabled, attempt, timeoutMs, clearTimer]);

  const cancel = useCallback(() => {
    const controller = controllerRef.current;
    if (controller === null) return;
    sequenceRef.current += 1;
    clearTimer();
    controller.abort();
    controllerRef.current = null;
    setState({ status: 'cancelled', page: null, error: null });
  }, [clearTimer]);

  const retry = useCallback(() => {
    if (statusRef.current === 'loading') return;
    setAttempt((value) => value + 1);
  }, []);

  return {
    status: state.status,
    page: state.page,
    error: state.error,
    isFetching: state.status === 'loading',
    cancel,
    retry,
  };
}
