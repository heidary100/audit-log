import { Filter, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { DateTimePicker } from '../../components/ui/DateTimePicker.js';
import { Button } from '../../components/ui/Button.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { toDateTimeLocalValue } from '../../lib/date-time.js';
import {
  DEFAULT_EVENT_QUERY,
  type EventQueryState,
} from '../../lib/event-query-state.js';
import { cn } from '../../lib/utils.js';
import {
  FILTER_ENUM_OPTIONS,
  FILTER_LABEL_KEYS,
  FILTER_LIMIT_PRESETS,
  FILTER_ORDER_OPTIONS,
  FILTER_PLACEHOLDER_KEYS,
  buildQueryFromDraft,
  draftFromQuery,
  type FilterBuildError,
  type FilterDraft,
} from './filter-fields.js';

export interface EventFilterFormProps {
  readonly query: EventQueryState;
  readonly onApply: (state: EventQueryState) => void;
  readonly onClear: () => void;
  /** Injectable for deterministic tests; defaults to the browser timezone. */
  readonly timeZone?: string;
}

const TIME_PRESETS = [
  { id: '15m', labelKey: 'filters.preset.15m', minutes: 15 },
  { id: '1h', labelKey: 'filters.preset.1h', minutes: 60 },
  { id: '24h', labelKey: 'filters.preset.24h', minutes: 24 * 60 },
  { id: '7d', labelKey: 'filters.preset.7d', minutes: 7 * 24 * 60 },
  { id: 'today', labelKey: 'filters.preset.today', minutes: null },
] as const;

const ADVANCED_FIELDS = [
  'receivedFrom',
  'receivedTo',
  'producerId',
  'sourceProduct',
  'sourceEnvironment',
  'actorType',
  'actorId',
  'entityType',
  'entityId',
  'batchId',
  'requestId',
  'correlationId',
] as const;

function LocalTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function Field({
  label,
  htmlFor,
  error,
  children,
}: {
  readonly label: string;
  readonly htmlFor: string;
  readonly error?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={htmlFor}
        className="text-xs font-medium text-muted-foreground ltr:tracking-tight"
      >
        {label}
      </label>
      {children}
      {error !== undefined ? (
        <p
          id={`${htmlFor}-error`}
          className="text-xs font-medium text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

const CONTROL_CLASS =
  'h-9 w-full rounded-lg border border-input bg-card px-2.5 text-sm text-foreground shadow-2xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

export function EventFilterForm({
  query,
  onApply,
  onClear,
  timeZone = LocalTimeZone(),
}: EventFilterFormProps) {
  const formId = useId();
  const { t } = useTranslation();
  const [draft, setDraft] = useState<FilterDraft>(() =>
    draftFromQuery(query, timeZone),
  );
  const [error, setError] = useState<FilterBuildError | null>(null);

  function updateValue(name: keyof FilterDraft['values'], value: string) {
    setDraft((current) => ({
      ...current,
      values: { ...current.values, [name]: value },
    }));
    setError(null);
  }

  function applyRelativePreset(minutes: number | null) {
    const now = Date.now();
    const toLocal = toDateTimeLocalValue(new Date(now).toISOString(), timeZone);
    const fromLocal =
      minutes === null
        ? `${toLocal.slice(0, 10)}T00:00`
        : toDateTimeLocalValue(
            new Date(now - minutes * 60_000).toISOString(),
            timeZone,
          );
    setDraft((current) => ({
      ...current,
      values: {
        ...current.values,
        from: fromLocal,
        to: toLocal,
      },
    }));
    setError(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = buildQueryFromDraft(draft, timeZone, {
      dstNonexistent: t('filters.error.dstNonexistent'),
      invalidLocalDateTime: t('filters.error.invalidLocalDateTime'),
      invalidLimit: t('filters.error.limit'),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    onApply(result.state);
  }

  function reset() {
    setDraft(draftFromQuery(DEFAULT_EVENT_QUERY, timeZone));
    setError(null);
    onClear();
  }

  function errorFor(field: FilterBuildError['field']): string | undefined {
    return error?.field === field ? error.message : undefined;
  }

  function placeholderFor(name: keyof typeof FILTER_PLACEHOLDER_KEYS): string {
    return t(FILTER_PLACEHOLDER_KEYS[name]!);
  }

  const advancedCount = ADVANCED_FIELDS.reduce(
    (count, name) => (draft.values[name].trim() !== '' ? count + 1 : count),
    0,
  );

  return (
    <form
      aria-label={t('filters.formLabel')}
      className="mb-5 rounded-xl border border-border bg-card p-4 shadow-2xs sm:p-5"
      onSubmit={submit}
      noValidate
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-xs font-semibold text-foreground">
            {t('filters.presetsLabel')}
          </span>
          {TIME_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyRelativePreset(preset.minutes)}
              className="cursor-pointer rounded-full border border-border bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t(preset.labelKey)}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-muted-foreground">
          {t('filters.localTimeHint')}
        </span>
      </div>

      <fieldset className="mb-4">
        <legend className="mb-2.5 text-xs font-semibold text-foreground">
          {t('filters.timeRanges')}
        </legend>
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
          {(['from', 'to'] as const).map((name) => (
            <Field
              key={name}
              label={t(FILTER_LABEL_KEYS[name])}
              htmlFor={`${formId}-${name}`}
              error={errorFor(name)}
            >
              <DateTimePicker
                id={`${formId}-${name}`}
                label={t(FILTER_LABEL_KEYS[name])}
                value={draft.values[name]}
                timeZone={timeZone}
                ariaInvalid={errorFor(name) !== undefined}
                ariaDescribedBy={
                  errorFor(name) !== undefined ? `${formId}-${name}-error` : undefined
                }
                onChange={(next) => updateValue(name, next)}
              />
            </Field>
          ))}

          {(['category', 'action', 'outcome'] as const).map((name) => (
            <Field
              key={name}
              label={t(FILTER_LABEL_KEYS[name])}
              htmlFor={`${formId}-${name}`}
              error={errorFor(name)}
            >
              <select
                id={`${formId}-${name}`}
                className={CONTROL_CLASS}
                value={draft.values[name]}
                aria-invalid={errorFor(name) !== undefined}
                onChange={(event) => updateValue(name, event.target.value)}
              >
                <option value="">{t('common.any')}</option>
                {(FILTER_ENUM_OPTIONS[name] as readonly string[]).map(
                  (option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ),
                )}
              </select>
            </Field>
          ))}
        </div>
      </fieldset>

      <details
        className="mb-4 rounded-xl border border-border bg-surface-elevated/60 px-3.5 py-2.5"
        open
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-foreground">
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal
              width={14}
              height={14}
              className="text-primary"
              aria-hidden="true"
            />
            <span>{t('filters.advanced')}</span>
          </span>
          {advancedCount > 0 ? (
            <span className="rounded-full border border-primary/30 bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-foreground tabular-nums">
              {advancedCount}
            </span>
          ) : null}
        </summary>
        <div className="mt-3.5 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {(['receivedFrom', 'receivedTo'] as const).map((name) => (
            <Field
              key={name}
              label={t(FILTER_LABEL_KEYS[name])}
              htmlFor={`${formId}-${name}`}
              error={errorFor(name)}
            >
              <DateTimePicker
                id={`${formId}-${name}`}
                label={t(FILTER_LABEL_KEYS[name])}
                value={draft.values[name]}
                timeZone={timeZone}
                ariaInvalid={errorFor(name) !== undefined}
                ariaDescribedBy={
                  errorFor(name) !== undefined ? `${formId}-${name}-error` : undefined
                }
                onChange={(next) => updateValue(name, next)}
              />
            </Field>
          ))}

          {(
            [
              'producerId',
              'sourceProduct',
              'sourceEnvironment',
              'actorType',
              'actorId',
              'entityType',
              'entityId',
              'batchId',
              'requestId',
              'correlationId',
            ] as const
          ).map((name) => {
            const options = FILTER_ENUM_OPTIONS[name];
            return (
              <Field
                key={name}
                label={t(FILTER_LABEL_KEYS[name])}
                htmlFor={`${formId}-${name}`}
                error={errorFor(name)}
              >
                {options === undefined ? (
                  <input
                    id={`${formId}-${name}`}
                    type="text"
                    dir="ltr"
                    className={cn(CONTROL_CLASS, 'font-mono text-xs')}
                    value={draft.values[name]}
                    placeholder={placeholderFor(name)}
                    aria-invalid={errorFor(name) !== undefined}
                    onChange={(event) => updateValue(name, event.target.value)}
                  />
                ) : (
                  <select
                    id={`${formId}-${name}`}
                    className={CONTROL_CLASS}
                    value={draft.values[name]}
                    aria-invalid={errorFor(name) !== undefined}
                    onChange={(event) => updateValue(name, event.target.value)}
                  >
                    <option value="">{t('common.any')}</option>
                    {options.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            );
          })}
        </div>
      </details>

      <div className="flex flex-wrap items-end justify-between gap-4 border-t border-border/70 pt-3.5">
        <div className="flex flex-wrap items-end gap-3.5">
          <Field
            label={t('filters.ordering')}
            htmlFor={`${formId}-order`}
            error={errorFor('order')}
          >
            <select
              id={`${formId}-order`}
              className={CONTROL_CLASS}
              value={draft.order}
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  order: event.target.value as FilterDraft['order'],
                }));
                setError(null);
              }}
            >
              {FILTER_ORDER_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option === 'occurredAt.desc'
                    ? t('filters.order.occurredDesc')
                    : t('filters.order.receivedAsc')}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label={t('filters.pageSize')}
            htmlFor={`${formId}-limit`}
            error={errorFor('limit')}
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-border bg-surface-elevated p-0.5">
                {FILTER_LIMIT_PRESETS.map((preset) => {
                  const active = draft.limit.trim() === String(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setDraft((current) => ({
                          ...current,
                          limit: String(preset),
                        }));
                        setError(null);
                      }}
                      className={cn(
                        'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition-colors',
                        active
                          ? 'bg-card text-primary shadow-2xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <input
                id={`${formId}-limit`}
                type="number"
                min={1}
                max={200}
                className={cn(CONTROL_CLASS, 'w-20 font-mono text-xs tabular-nums')}
                value={draft.limit}
                aria-invalid={errorFor('limit') !== undefined}
                onChange={(event) => {
                  setDraft((current) => ({
                    ...current,
                    limit: event.target.value,
                  }));
                  setError(null);
                }}
              />
            </div>
          </Field>
        </div>

        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={reset}>
            <RotateCcw width={14} height={14} aria-hidden="true" />
            <span>{t('filters.clear')}</span>
          </Button>
          <Button type="submit">
            <Filter width={14} height={14} aria-hidden="true" />
            <span>{t('filters.apply')}</span>
          </Button>
        </div>
      </div>

      {draft.order === 'receivedAt.asc' ? (
        <p className="mt-3 rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-xs text-foreground">
          {t('filters.receivedAscNote')}
        </p>
      ) : null}

      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
        {t('filters.shareNote')}
      </p>
    </form>
  );
}
