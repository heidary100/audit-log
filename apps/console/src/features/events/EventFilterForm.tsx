import { useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  DEFAULT_EVENT_QUERY,
  type EventQueryState,
} from '../../lib/event-query-state.js';
import { Button } from '../../components/ui/Button.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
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

function LocalTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  readonly label: string;
  readonly htmlFor: string;
  readonly error?: string | undefined;
  readonly hint?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={htmlFor}
        className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
      >
        {label}
      </label>
      {children}
      {hint !== undefined ? (
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      ) : null}
      {error !== undefined ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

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
    // Every text-input filter in the form has a placeholder key; the select
    // filters never call this helper.
    return t(FILTER_PLACEHOLDER_KEYS[name]!);
  }

  return (
    <form
      aria-label={t('filters.formLabel')}
      className="mb-4 rounded-lg border border-border bg-card p-4"
      onSubmit={submit}
      noValidate
    >
      <fieldset className="mb-4">
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t('filters.timeRanges')}
        </legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(['from', 'to', 'receivedFrom', 'receivedTo'] as const).map((name) => (
            <Field
              key={name}
              label={t(FILTER_LABEL_KEYS[name])}
              htmlFor={`${formId}-${name}`}
              error={errorFor(name)}
              hint={t('filters.localTimeHint')}
            >
              <input
                id={`${formId}-${name}`}
                type="datetime-local"
                className={INPUT_CLASS}
                value={draft.values[name]}
                aria-invalid={errorFor(name) !== undefined}
                onChange={(event) => updateValue(name, event.target.value)}
              />
            </Field>
          ))}
        </div>
      </fieldset>

      <fieldset className="mb-4">
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t('filters.classification')}
        </legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {(['category', 'action', 'outcome'] as const).map((name) => (
            <Field
              key={name}
              label={t(FILTER_LABEL_KEYS[name])}
              htmlFor={`${formId}-${name}`}
              error={errorFor(name)}
            >
              <select
                id={`${formId}-${name}`}
                className={INPUT_CLASS}
                value={draft.values[name]}
                aria-invalid={errorFor(name) !== undefined}
                onChange={(event) => updateValue(name, event.target.value)}
              >
                <option value="">{t('common.any')}</option>
                {(FILTER_ENUM_OPTIONS[name] as readonly string[]).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
      </fieldset>

      <details className="mb-4 rounded-md border border-border px-3 py-2" open>
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t('filters.advanced')}
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
                    className={INPUT_CLASS}
                    value={draft.values[name]}
                    placeholder={placeholderFor(name)}
                    aria-invalid={errorFor(name) !== undefined}
                    onChange={(event) => updateValue(name, event.target.value)}
                  />
                ) : (
                  <select
                    id={`${formId}-${name}`}
                    className={INPUT_CLASS}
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

      <div className="flex flex-wrap items-end gap-3">
        <Field
          label={t('filters.ordering')}
          htmlFor={`${formId}-order`}
          error={errorFor('order')}
        >
          <select
            id={`${formId}-order`}
            className={INPUT_CLASS}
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
                {option}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={t('filters.pageSize')}
          htmlFor={`${formId}-limit`}
          error={errorFor('limit')}
          hint={t('filters.limitHint', {
            presets: FILTER_LIMIT_PRESETS.join(', '),
          })}
        >
          <input
            id={`${formId}-limit`}
            type="number"
            min={1}
            max={200}
            list={`${formId}-limit-presets`}
            className={INPUT_CLASS}
            value={draft.limit}
            aria-invalid={errorFor('limit') !== undefined}
            onChange={(event) => {
              setDraft((current) => ({ ...current, limit: event.target.value }));
              setError(null);
            }}
          />
          <datalist id={`${formId}-limit-presets`}>
            {FILTER_LIMIT_PRESETS.map((preset) => (
              <option key={preset} value={preset} />
            ))}
          </datalist>
        </Field>
        <div className="flex items-center gap-2">
          <Button type="submit">{t('filters.apply')}</Button>
          <Button type="button" variant="outline" onClick={reset}>
            {t('filters.clear')}
          </Button>
        </div>
      </div>

      {draft.order === 'receivedAt.asc' ? (
        <p className="mt-3 max-w-3xl text-xs text-muted-foreground">
          {t('filters.receivedAscNote')}
        </p>
      ) : null}

      <p className="mt-3 text-[11px] text-muted-foreground">
        {t('filters.shareNote')}
      </p>
    </form>
  );
}
