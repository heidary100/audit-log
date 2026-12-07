import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, ForbiddenError } from '../api/errors.js';
import type { EventPage, StoredEvent } from '../api/types.js';
import { useAuth } from '../auth/AuthContext.js';
import { PageHeader } from '../components/layout/PageHeader.js';
import { EmptyState } from '../components/states/EmptyState.js';
import { ErrorState } from '../components/states/ErrorState.js';
import { LoadingState } from '../components/states/LoadingState.js';
import { UnauthorizedState } from '../components/states/UnauthorizedState.js';
import { Badge, type BadgeVariant } from '../components/ui/Badge.js';

type ListState =
  | { status: 'loading' }
  | { status: 'forbidden' }
  | { status: 'error'; message: string }
  | { status: 'ready'; page: EventPage };

const OUTCOME_VARIANTS: Record<string, BadgeVariant> = {
  SUCCESS: 'success',
  FAILURE: 'danger',
  PARTIAL: 'warning',
};

function outcomeVariant(outcome: string): BadgeVariant {
  return OUTCOME_VARIANTS[outcome] ?? 'neutral';
}

function actorLabel(event: StoredEvent): string {
  const actor = event.event.actor;
  if (actor === undefined) return '—';
  return actor.identifier ?? actor.id ?? actor.type;
}

/**
 * Scaffold list view. It fetches the newest page (no filters, no cursor
 * controls) purely to exercise the typed client and the loading / empty /
 * error / authorization-denied states. The full explorer with filters and
 * cursor pagination is M4.
 */
export function EventListRoute() {
  const { client, logout } = useAuth();
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });

    client
      .listEvents({ limit: 50 }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setState({ status: 'ready', page });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ForbiddenError) {
          setState({ status: 'forbidden' });
          return;
        }
        setState({
          status: 'error',
          message:
            error instanceof ApiError
              ? error.message
              : 'Unexpected error while loading audit events.',
        });
      });

    return () => controller.abort();
  }, [client, reloadKey]);

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);

  return (
    <section className="mx-auto max-w-6xl">
      <PageHeader
        title="Audit Events"
        description="Newest stored events. Read-only."
        badge={
          <span className="rounded border border-border bg-card px-2 py-1 text-[11px] text-muted-foreground">
            Scaffold · filters &amp; pagination in M4
          </span>
        }
      />

      {state.status === 'loading' ? (
        <LoadingState label="Loading audit events…" />
      ) : null}

      {state.status === 'forbidden' ? (
        <UnauthorizedState onRetry={retry} onSignOut={logout} />
      ) : null}

      {state.status === 'error' ? (
        <ErrorState
          title="Could not load audit events"
          message={state.message}
          onRetry={retry}
        />
      ) : null}

      {state.status === 'ready' && state.page.items.length === 0 ? (
        <EmptyState
          title="No audit events yet"
          description="Once producers publish events and ingestion stores them, they will appear here."
        />
      ) : null}

      {state.status === 'ready' && state.page.items.length > 0 ? (
        <EventTable items={state.page.items} />
      ) : null}
    </section>
  );
}

function EventTable({ items }: { items: StoredEvent[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">
          Most recent stored audit events. Selecting an event opens its detail.
        </caption>
        <thead>
          <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
            <th scope="col" className="px-3 py-2 font-medium">Occurred</th>
            <th scope="col" className="px-3 py-2 font-medium">Category</th>
            <th scope="col" className="px-3 py-2 font-medium">Action</th>
            <th scope="col" className="px-3 py-2 font-medium">Outcome</th>
            <th scope="col" className="px-3 py-2 font-medium">Actor</th>
            <th scope="col" className="px-3 py-2 font-medium">Event ID</th>
          </tr>
        </thead>
        <tbody>
          {items.map((stored) => (
            <tr
              key={stored.event.eventId}
              className="border-b border-border/60 last:border-b-0 hover:bg-muted/50"
            >
              <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-muted-foreground">
                {stored.event.occurredAt}
              </td>
              <td className="px-3 py-2">{stored.event.category}</td>
              <td className="px-3 py-2">{stored.event.action}</td>
              <td className="px-3 py-2">
                <Badge variant={outcomeVariant(stored.event.outcome)}>
                  {stored.event.outcome}
                </Badge>
              </td>
              <td className="max-w-[12rem] truncate px-3 py-2 text-muted-foreground">
                {actorLabel(stored)}
              </td>
              <td className="px-3 py-2">
                <Link
                  to={`/events/${stored.event.eventId}`}
                  className="font-mono text-xs text-primary underline-offset-2 hover:underline"
                >
                  {stored.event.eventId}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
