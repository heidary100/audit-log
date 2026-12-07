import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ApiError,
  ForbiddenError,
  NotFoundError,
} from '../api/errors.js';
import type { StoredEvent } from '../api/types.js';
import { useAuth } from '../auth/AuthContext.js';
import { PageHeader } from '../components/layout/PageHeader.js';
import { EmptyState } from '../components/states/EmptyState.js';
import { ErrorState } from '../components/states/ErrorState.js';
import { LoadingState } from '../components/states/LoadingState.js';
import { UnauthorizedState } from '../components/states/UnauthorizedState.js';
import { Badge, type BadgeVariant } from '../components/ui/Badge.js';

const OUTCOME_VARIANTS: Record<string, BadgeVariant> = {
  SUCCESS: 'success',
  FAILURE: 'danger',
  PARTIAL: 'warning',
};

function outcomeVariant(outcome: string): BadgeVariant {
  return OUTCOME_VARIANTS[outcome] ?? 'neutral';
}

type DetailState =
  | { status: 'loading' }
  | { status: 'forbidden' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'ready'; stored: StoredEvent };

/**
 * Scaffold detail view: shows the stored-event envelope and redaction
 * indicators. Structured before/after change rendering is M4.
 */
export function EventDetailRoute() {
  const { eventId } = useParams<{ eventId: string }>();
  const { client, logout } = useAuth();
  const [state, setState] = useState<DetailState>({ status: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (eventId === undefined) return;
    const controller = new AbortController();
    setState({ status: 'loading' });

    client
      .getEvent(eventId, controller.signal)
      .then((stored) => {
        if (!controller.signal.aborted) setState({ status: 'ready', stored });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ForbiddenError) {
          setState({ status: 'forbidden' });
          return;
        }
        if (error instanceof NotFoundError) {
          setState({ status: 'not-found' });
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
  }, [client, eventId, reloadKey]);

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);

  if (eventId === undefined) {
    return (
      <EmptyState
        title="No event selected"
        description="Choose an event from the audit event list."
      />
    );
  }

  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title="Event detail"
        description="Stored-event envelope. Read-only."
        badge={
          <Link
            to="/events"
            className="rounded border border-border bg-card px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
          >
            ← Back to events
          </Link>
        }
      />

      {state.status === 'loading' ? (
        <LoadingState label="Loading event…" />
      ) : null}

      {state.status === 'forbidden' ? (
        <UnauthorizedState onRetry={retry} onSignOut={logout} />
      ) : null}

      {state.status === 'not-found' ? (
        <EmptyState
          title="Event not found"
          description="This event is not in hot storage, or the identifier is unknown."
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
        <EventEnvelope stored={state.stored} />
      ) : null}
    </section>
  );
}

function EventEnvelope({ stored }: { stored: StoredEvent }) {
  const { event } = stored;
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-card p-4">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Field label="Event ID" mono>{event.eventId}</Field>
          <Field label="Occurred at" mono>{event.occurredAt}</Field>
          <Field label="Received at" mono>{stored.receivedAt}</Field>
          <Field label="Producer" mono>{stored.producerId}</Field>
          <Field label="Category">{event.category}</Field>
          <Field label="Action">{event.action}</Field>
          <Field label="Outcome">
            <Badge variant={outcomeVariant(event.outcome)}>
              {event.outcome}
            </Badge>
          </Field>
          <Field label="Source">
            {event.source.product} / {event.source.environment}
          </Field>
          <Field label="Actor">
            {event.actor?.identifier ?? event.actor?.id ?? event.actor?.type ?? '—'}
          </Field>
          <Field label="Entity">
            {event.entity !== undefined ? `${event.entity.type} · ${event.entity.id}` : '—'}
          </Field>
        </dl>
      </div>

      <div className="rounded-lg border border-border bg-card p-4">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">Redaction</h2>
          <Badge variant={stored.redactionApplied ? 'warning' : 'neutral'}>
            {stored.redactionApplied ? 'Redaction applied' : 'No redaction'}
          </Badge>
        </div>
        {stored.redactedPaths.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {stored.redactedPaths.map((path) => (
              <li key={path} className="font-mono text-xs text-muted-foreground">
                {path}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            No values were masked in this event.
          </p>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        Scaffold preview — structured before/after change rendering and the full
        redaction overlay arrive in M4.
      </p>
    </div>
  );
}

function Field({
  label,
  mono = false,
  children,
}: {
  label: string;
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className={mono ? 'font-mono text-xs text-foreground' : 'text-sm text-foreground'}>
        {children}
      </dd>
    </div>
  );
}
