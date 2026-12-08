import { useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  DEFAULT_EVENT_QUERY,
  type EventQueryState,
} from '../../lib/event-query-state.js';
import { Button } from '../../components/ui/Button.js';
import {
  FILTER_ENUM_OPTIONS,
  FILTER_LABELS,
  FILTER_LIMIT_PRESETS,
  FILTER_ORDER_OPTIONS,
  FILTER_PLACEHOLDERS,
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
    const result = buildQueryFromDraft(draft, timeZone);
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

  return (
    <form
      aria-label="Audit event filters"
      className="mb-4 rounded-lg border border-border bg-card p-4"
      onSubmit={submit}
      noValidate
    >
      <fieldset className="mb-4">
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Time ranges
        </legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(['from', 'to', 'receivedFrom', 'receivedTo'] as const).map((name) => (
            <Field
              key={name}
              label={FILTER_LABELS[name]}
              htmlFor={`${formId}-${name}`}
              error={errorFor(name)}
              hint="Local time; sent as RFC 3339 UTC"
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
          Classification
        </legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {(['category', 'action', 'outcome'] as const).map((name) => (
            <Field
              key={name}
              label={FILTER_LABELS[name]}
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
                <option value="">Any</option>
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
          Advanced filters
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
                label={FILTER_LABELS[name]}
                htmlFor={`${formId}-${name}`}
                error={errorFor(name)}
              >
                {options === undefined ? (
                  <input
                    id={`${formId}-${name}`}
                    type="text"
                    className={INPUT_CLASS}
                    value={draft.values[name]}
                    placeholder={FILTER_PLACEHOLDERS[name]}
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
                    <option value="">Any</option>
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
        <Field label="Ordering" htmlFor={`${formId}-order`} error={errorFor('order')}>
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
          label="Page size"
          htmlFor={`${formId}-limit`}
          error={errorFor('limit')}
          hint={`Presets: ${FILTER_LIMIT_PRESETS.join(', ')}; custom 1–200`}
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
          <Button type="submit">Apply filters</Button>
          <Button type="button" variant="outline" onClick={reset}>
            Clear filters
          </Button>
        </div>
      </div>

      {draft.order === 'receivedAt.asc' ? (
        <p className="mt-3 max-w-3xl text-xs text-muted-foreground">
          Newest events appear after the ingestion visibility lag; this ordering
          is not real-time.
        </p>
      ) : null}

      <p className="mt-3 text-[11px] text-muted-foreground">
        Filters and page size are shareable in the URL. The opaque pagination
        cursor stays in this browser history entry, never in the URL.
      </p>
    </form>
  );
}
