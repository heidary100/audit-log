import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BadRequestError,
  ForbiddenError,
  RateLimitedError,
  UnauthorizedError,
} from '../api/errors.js';
import { useAuth } from '../auth/AuthContext.js';
import { FilterPanel } from '../components/layout/FilterPanel.js';
import { PageHeader } from '../components/layout/PageHeader.js';
import { AuthFailureState } from '../components/states/AuthFailureState.js';
import { EmptyState } from '../components/states/EmptyState.js';
import { ErrorState } from '../components/states/ErrorState.js';
import { LoadingState } from '../components/states/LoadingState.js';
import { UnauthorizedState } from '../components/states/UnauthorizedState.js';
import { Button } from '../components/ui/Button.js';
import { useLanguage } from '../i18n/LanguageContext.js';
import {
  DEFAULT_EVENT_QUERY,
  parseEventQuery,
  readEventCursor,
  serializeEventQuery,
  withEventCursor,
  type EventFilterName,
  type EventQueryState,
} from '../lib/event-query-state.js';
import { useEventQuery } from '../hooks/useEventQuery.js';
import { useMediaQuery } from '../hooks/useMediaQuery.js';
import { ActiveFilters } from '../features/events/ActiveFilters.js';
import { EventFilterForm } from '../features/events/EventFilterForm.js';
import { EventTable } from '../features/events/EventTable.js';
import { RateLimitedState } from '../features/events/RateLimitedState.js';

function hasActiveFilters(state: EventQueryState): boolean {
  return Object.values(state.filters).some(
    (value) => value !== undefined && value !== '',
  );
}

/**
 * Read-only event explorer. URL filters/order/page size and browser-history
 * cursor pagination are authoritative; the cursor never enters the document
 * URL and no total/page number is invented.
 */
export function EventListRoute() {
  const { client, logout, login, isDevelopmentBypass } = useAuth();
  const { direction, t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const search = searchParams.toString();
  const parsed = useMemo(
    () => parseEventQuery(new URLSearchParams(search)),
    [search],
  );
  const queryKey = serializeEventQuery(parsed.state).toString();

  // Equivalent URLs must not hand a fresh state object to the query hook.
  const stableStateRef = useRef({ queryKey, state: parsed.state });
  if (stableStateRef.current.queryKey !== queryKey) {
    stableStateRef.current = { queryKey, state: parsed.state };
  }
  const queryState = stableStateRef.current.state;

  // A cursor belongs to exactly one canonical query and to the current
  // browser-history entry. During Back/Forward React Router can briefly expose
  // the previous entry's `location.state`, so read the authoritative raw
  // `history.state.usr` when it exists (MemoryRouter falls back to location).
  const browserState = window.history.state as { usr?: unknown } | null;
  const cursorState =
    browserState !== null && typeof browserState === 'object' && 'usr' in browserState
      ? browserState.usr
      : location.state;
  const cursor = parsed.cursorInUrl
    ? null
    : readEventCursor(cursorState, queryKey);

  useEffect(() => {
    if (!parsed.isValid) {
      if (parsed.removedParameters.length === 0) return;
      const next = new URLSearchParams(search);
      for (const name of parsed.removedParameters) next.delete(name);
      setSearchParams(next, { replace: true });
      return;
    }
    if (search === queryKey) return;
    setSearchParams(new URLSearchParams(queryKey), { replace: true });
  }, [parsed.isValid, parsed.removedParameters, search, queryKey, setSearchParams]);

  const applyQuery = useCallback(
    (state: EventQueryState): void => {
      const nextQueryKey = serializeEventQuery(state).toString();
      navigate(
        { search: nextQueryKey },
        { state: withEventCursor(location.state, null, nextQueryKey) },
      );
    },
    [location.state, navigate],
  );

  const removeFilter = (name: EventFilterName): void => {
    const filters = { ...parsed.state.filters };
    delete filters[name];
    applyQuery({ ...parsed.state, filters });
  };

  const firstPage = (): void => {
    navigate(
      { search: location.search },
      { state: withEventCursor(location.state, null, queryKey) },
    );
  };

  const nextPage = (): void => {
    // The action is disabled unless the current response has a next cursor.
    const nextCursor = request.page!.nextCursor!;
    navigate(
      { search: location.search },
      { state: withEventCursor(location.state, nextCursor, queryKey) },
    );
  };

  const request = useEventQuery({
    client,
    query: queryState,
    cursor,
    entryKey: location.key,
    enabled: parsed.isValid,
  });

  const hasNext = request.page?.nextCursor !== null && request.page?.nextCursor !== undefined;
  const activeFilters = hasActiveFilters(parsed.state);

  return (
    <section className="mx-auto max-w-6xl">
      <PageHeader
        title={t('events.title')}
        description={t('events.description')}
      />

      <FilterPanel isDesktop={isDesktop}>
        <EventFilterForm
          key={queryKey}
          query={parsed.state}
          onApply={applyQuery}
          onClear={() => applyQuery(DEFAULT_EVENT_QUERY)}
        />
      </FilterPanel>

      <ActiveFilters
        query={parsed.state}
        shown={request.page?.items.length ?? 0}
        hasNext={hasNext}
        onRemove={removeFilter}
        onClear={() => applyQuery(DEFAULT_EVENT_QUERY)}
      />

      {!parsed.isValid ? (
        <ErrorState
          title={t('events.invalidQueryTitle')}
          message={parsed.issues[0]!.message}
        />
      ) : null}

      {parsed.isValid &&
      (request.status === 'idle' || request.status === 'loading') ? (
        <div className="space-y-3">
          <LoadingState label={t('events.loading')} variant="table" />
          {request.status === 'loading' ? (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={request.cancel}>
                {t('common.cancelRequest')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {parsed.isValid && request.status === 'timeout' ? (
        <ErrorState
          title={t('events.timeoutTitle')}
          message={t('events.timeoutMessage')}
          onRetry={request.retry}
        />
      ) : null}

      {parsed.isValid && request.status === 'cancelled' ? (
        <ErrorState
          title={t('events.cancelledTitle')}
          message={t('events.cancelledMessage')}
          onRetry={request.retry}
        />
      ) : null}

      {parsed.isValid &&
      request.status === 'error' &&
      request.error instanceof ForbiddenError ? (
        <UnauthorizedState onRetry={request.retry} onSignOut={logout} />
      ) : null}

      {parsed.isValid &&
      request.status === 'error' &&
      request.error instanceof UnauthorizedError ? (
        <AuthFailureState
          isDevelopmentBypass={isDevelopmentBypass}
          onSignIn={login}
          onSignOut={logout}
        />
      ) : null}

      {parsed.isValid &&
      request.status === 'error' &&
      request.error instanceof RateLimitedError ? (
        <RateLimitedState error={request.error} onRetry={request.retry} />
      ) : null}

      {parsed.isValid &&
      request.status === 'error' &&
      request.error instanceof BadRequestError ? (
        <ErrorState
          title={t('events.badRequestTitle')}
          message={t('events.badRequestMessage', {
            message: request.error.message,
          })}
          onRetry={firstPage}
        />
      ) : null}

      {parsed.isValid &&
      request.status === 'error' &&
      request.error !== null &&
      !(request.error instanceof ForbiddenError) &&
      !(request.error instanceof UnauthorizedError) &&
      !(request.error instanceof RateLimitedError) &&
      !(request.error instanceof BadRequestError) ? (
        <ErrorState
          title={t('events.errorTitle')}
          message={request.error.message}
          onRetry={request.retry}
        />
      ) : null}

      {parsed.isValid &&
      request.status === 'error' &&
      request.error === null ? (
        <ErrorState
          title={t('events.errorTitle')}
          message={t('events.errorUnexpected')}
          onRetry={request.retry}
        />
      ) : null}

      {parsed.isValid &&
      request.status === 'empty' &&
      request.page !== null ? (
        activeFilters ? (
          <EmptyState
            title={t('events.emptyFilteredTitle')}
            description={t('events.emptyFilteredDescription')}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => applyQuery(DEFAULT_EVENT_QUERY)}
              >
                {t('common.clearFilters')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            title={t('events.emptyTitle')}
            description={t('events.emptyDescription')}
          />
        )
      ) : null}

      {parsed.isValid &&
      request.status === 'success' &&
      request.page !== null &&
      request.page.items.length > 0 ? (
        <>
          <EventTable items={request.page.items} />
          <nav
            aria-label={t('events.pagination')}
            className="mt-4 flex flex-wrap items-center justify-end gap-2"
          >
            <Button variant="outline" size="sm" onClick={firstPage}>
              {direction === 'rtl' ? (
                <ChevronsRight width={14} height={14} aria-hidden="true" />
              ) : (
                <ChevronsLeft width={14} height={14} aria-hidden="true" />
              )}
              <span>{t('events.firstPage')}</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={nextPage}
              disabled={!hasNext}
            >
              <span>{t('events.nextPage')}</span>
              {direction === 'rtl' ? (
                <ChevronLeft width={14} height={14} aria-hidden="true" />
              ) : (
                <ChevronRight width={14} height={14} aria-hidden="true" />
              )}
            </Button>
          </nav>
        </>
      ) : null}
    </section>
  );
}
