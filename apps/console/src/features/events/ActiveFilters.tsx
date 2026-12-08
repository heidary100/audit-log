import { Button } from '../../components/ui/Button.js';
import {
  EVENT_FILTER_PARAM_NAMES,
  type EventFilterName,
  type EventQueryState,
} from '../../lib/event-query-state.js';
import { FILTER_LABELS } from './filter-fields.js';

export interface ActiveFiltersProps {
  readonly query: EventQueryState;
  readonly shown: number;
  readonly hasNext: boolean;
  readonly onRemove: (name: EventFilterName) => void;
  readonly onClear: () => void;
}

export function ActiveFilters({
  query,
  shown,
  hasNext,
  onRemove,
  onClear,
}: ActiveFiltersProps) {
  const active = EVENT_FILTER_PARAM_NAMES.filter((name) => {
    const value = query.filters[name];
    return value !== undefined && value.length > 0;
  });

  return (
    <section
      aria-label="Active event query"
      className="mb-4 rounded-lg border border-border bg-card px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Active query
        </span>
        {active.length === 0 ? (
          <span className="text-xs text-muted-foreground">No filters</span>
        ) : (
          active.map((name) => {
            const value = query.filters[name] as string;
            return (
              <span
                key={name}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted px-2 py-1 text-[11px] text-foreground"
              >
                <span className="truncate">
                  {FILTER_LABELS[name]}: <span className="font-mono">{value}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${FILTER_LABELS[name]} filter`}
                  className="rounded-full px-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onRemove(name)}
                >
                  ×
                </button>
              </span>
            );
          })
        )}
        {active.length > 0 ? (
          <Button variant="ghost" size="sm" onClick={onClear}>
            Clear all filters
          </Button>
        ) : null}
      </div>
      <div
        role="status"
        aria-live="polite"
        data-testid="event-query-status"
        className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
      >
        <span>
          Showing <strong className="text-foreground">{shown}</strong>{' '}
          {shown === 1 ? 'event' : 'events'}
        </span>
        <span>
          Order: <span className="font-mono text-foreground">{query.order}</span>
        </span>
        <span>
          Page size: <span className="font-mono text-foreground">{query.limit}</span>
        </span>
        <span>{hasNext ? 'More results available' : 'Last page'}</span>
      </div>
    </section>
  );
}
