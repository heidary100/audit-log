import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ApiError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
} from '../api/errors.js';
import type { StoredEvent } from '../api/types.js';
import { useAuth } from '../auth/AuthContext.js';
import { PageHeader } from '../components/layout/PageHeader.js';
import { AuthFailureState } from '../components/states/AuthFailureState.js';
import { EmptyState } from '../components/states/EmptyState.js';
import { ErrorState } from '../components/states/ErrorState.js';
import { LoadingState } from '../components/states/LoadingState.js';
import { UnauthorizedState } from '../components/states/UnauthorizedState.js';
import { EventDetailView } from '../features/events/EventDetailView.js';
import { RateLimitedState } from '../features/events/RateLimitedState.js';
import { isCanonicalUuid, isStoredEventResponse } from '../lib/event-response.js';

type DetailState =
  | { status: 'loading' }
  | { status: 'forbidden' }
  | { status: 'unauthorized' }
  | { status: 'not-found' }
  | { status: 'rate-limited'; error: RateLimitedError }
  | { status: 'malformed' }
  | { status: 'error'; message: string }
  | { status: 'ready'; stored: StoredEvent };

function BackToEvents() {
  return (
    <Link
      to="/events"
      className="rounded border border-border bg-card px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      ← Back to events
    </Link>
  );
}

/**
 * Read-only event detail. The public event ID is validated locally before any
 * request; the loader remounts per ID so a previous event is never shown as the
 * current result.
 */
export function EventDetailRoute() {
  const { eventId } = useParams<{ eventId: string }>();
  const valid = eventId !== undefined && isCanonicalUuid(eventId);

  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title="Event detail"
        description="Stored event envelope and canonical payload. Read-only."
        badge={<BackToEvents />}
      />

      {valid ? (
        <EventDetailLoader key={eventId} eventId={eventId} />
      ) : (
        <EmptyState
          title="Invalid event identifier"
          description="The event identifier in this URL is not a canonical UUID, so no request was sent to the audit API."
          action={<BackToEvents />}
        />
      )}
    </section>
  );
}

function EventDetailLoader({ eventId }: { eventId: string }) {
  const { client, logout, login, isDevelopmentBypass, dataEpoch } = useAuth();
  const [state, setState] = useState<DetailState>({ status: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });

    client
      .getEvent(eventId, controller.signal)
      .then((value: unknown) => {
        if (controller.signal.aborted) return;
        if (!isStoredEventResponse(value)) {
          setState({ status: 'malformed' });
          return;
        }
        setState({ status: 'ready', stored: value });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ForbiddenError) {
          setState({ status: 'forbidden' });
          return;
        }
        if (error instanceof UnauthorizedError) {
          setState({ status: 'unauthorized' });
          return;
        }
        if (error instanceof NotFoundError) {
          setState({ status: 'not-found' });
          return;
        }
        if (error instanceof RateLimitedError) {
          setState({ status: 'rate-limited', error });
          return;
        }
        setState({
          status: 'error',
          message:
            error instanceof ApiError
              ? error.message
              : 'Unexpected error while loading the event.',
        });
      });

    return () => controller.abort();
  }, [client, eventId, reloadKey, dataEpoch]);

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);

  return (
    <>
      {state.status === 'loading' ? (
        <LoadingState label="Loading event…" />
      ) : null}

      {state.status === 'forbidden' ? (
        <UnauthorizedState onRetry={retry} onSignOut={logout} />
      ) : null}

      {state.status === 'unauthorized' ? (
        <AuthFailureState
          isDevelopmentBypass={isDevelopmentBypass}
          onSignIn={login}
          onSignOut={logout}
        />
      ) : null}

      {state.status === 'not-found' ? (
        <EmptyState
          title="Event not found"
          description="This event is not in hot storage, or the identifier is unknown."
          action={<BackToEvents />}
        />
      ) : null}

      {state.status === 'rate-limited' ? (
        <RateLimitedState error={state.error} onRetry={retry} />
      ) : null}

      {state.status === 'malformed' ? (
        <ErrorState
          title="Unexpected event response"
          message="The audit API returned a response that is not a stored event. No event data was displayed."
          onRetry={retry}
        />
      ) : null}

      {state.status === 'error' ? (
        <ErrorState
          title="Could not load the event"
          message={state.message}
          onRetry={retry}
        />
      ) : null}

      {state.status === 'ready' ? (
        <EventDetailView stored={state.stored} />
      ) : null}
    </>
  );
}
