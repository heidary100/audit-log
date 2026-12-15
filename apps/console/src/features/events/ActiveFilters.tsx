import { X } from 'lucide-react';
import { Button } from '../../components/ui/Button.js';
import { LtrToken } from '../../components/ui/LtrToken.js';
import { useLanguage } from '../../i18n/LanguageContext.js';
import type { Language } from '../../i18n/language.js';
import {
  EVENT_FILTER_PARAM_NAMES,
  type EventFilterName,
  type EventQueryState,
} from '../../lib/event-query-state.js';
import { formatTimestamp, localTimeZone } from '../../lib/timestamps.js';
import { FILTER_LABEL_KEYS } from './filter-fields.js';

export interface ActiveFiltersProps {
  readonly query: EventQueryState;
  readonly shown: number;
  readonly hasNext: boolean;
  readonly onRemove: (name: EventFilterName) => void;
  readonly onClear: () => void;
  readonly timeZone?: string;
}

const LOCALES: Record<Language, string> = {
  fa: 'fa-IR',
  en: 'en-US',
};

const DATE_FILTER_NAMES = new Set<EventFilterName>([
  'from',
  'to',
  'receivedFrom',
  'receivedTo',
]);

export function ActiveFilters({
  query,
  shown,
  hasNext,
  onRemove,
  onClear,
  timeZone,
}: ActiveFiltersProps) {
  const { language, t } = useLanguage();
  const zone = timeZone ?? localTimeZone();
  const active = EVENT_FILTER_PARAM_NAMES.filter((name) => {
    const value = query.filters[name];
    return value !== undefined && value.length > 0;
  });

  return (
    <section
      aria-label={t('activeFilters.label')}
      className="mb-4 rounded-xl border border-border bg-card px-4 py-3 shadow-2xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-foreground">
          {t('activeFilters.title')}
        </span>
        {active.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            {t('activeFilters.none')}
          </span>
        ) : (
          active.map((name) => {
            const value = query.filters[name] as string;
            const label = t(FILTER_LABEL_KEYS[name]);
            const isDateFilter = DATE_FILTER_NAMES.has(name);
            const displayValue = isDateFilter
              ? formatTimestamp(value, zone, LOCALES[language])
              : value;

            return (
              <span
                key={name}
                title={isDateFilter ? value : undefined}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-surface-elevated px-2.5 py-1 text-[11px] text-foreground"
              >
                <span className="truncate">
                  {label}:{' '}
                  {isDateFilter ? (
                    <span className="font-medium tabular-nums">
                      {displayValue}
                    </span>
                  ) : (
                    <LtrToken className="text-[11px]">{displayValue}</LtrToken>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={t('activeFilters.remove', { label })}
                  className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onRemove(name)}
                >
                  <X width={11} height={11} aria-hidden="true" />
                </button>
              </span>
            );
          })
        )}
        {active.length > 0 ? (
          <Button variant="ghost" size="sm" onClick={onClear}>
            {t('activeFilters.clearAll')}
          </Button>
        ) : null}
      </div>
      <div
        role="status"
        aria-live="polite"
        data-testid="event-query-status"
        className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 pt-2 text-xs text-muted-foreground tabular-nums"
      >
        <span>
          {t('activeFilters.showingPrefix')}{' '}
          <strong className="font-semibold text-foreground">{shown}</strong>{' '}
          {shown === 1
            ? t('activeFilters.eventSingular')
            : t('activeFilters.eventPlural')}
        </span>
        <span>
          {t('activeFilters.order')}:{' '}
          <LtrToken className="text-xs text-foreground">{query.order}</LtrToken>
        </span>
        <span>
          {t('activeFilters.pageSize')}:{' '}
          <LtrToken className="text-xs text-foreground">{query.limit}</LtrToken>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={
              hasNext
                ? 'h-1.5 w-1.5 rounded-full bg-primary'
                : 'h-1.5 w-1.5 rounded-full bg-muted-foreground/50'
            }
          />
          {hasNext ? t('activeFilters.more') : t('activeFilters.last')}
        </span>
      </div>
    </section>
  );
}
