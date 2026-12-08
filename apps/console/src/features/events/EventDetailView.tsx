import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { StoredEvent } from '../../api/types.js';
import { Badge, type BadgeVariant } from '../../components/ui/Badge.js';
import { Timestamp } from '../../components/ui/Timestamp.js';
import { isCanonicalUuid } from '../../lib/event-response.js';
import { localTimeZone } from '../../lib/timestamps.js';
import { JsonViewer } from './JsonViewer.js';

export interface EventDetailViewProps {
  readonly stored: StoredEvent;
  /** Injectable for deterministic tests; defaults to the browser timezone. */
  readonly timeZone?: string;
}

function eventOutcomeVariant(outcome: unknown): BadgeVariant {
  if (outcome === 'SUCCESS') return 'success';
  if (outcome === 'FAILURE') return 'danger';
  // PARTIAL is batch-only; every unknown event outcome stays neutral.
  return 'neutral';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/** Explicit absent/null/unexpected handling for optional scalar fields. */
function OptionalValue({
  value,
  mono = false,
}: {
  readonly value: unknown;
  readonly mono?: boolean;
}) {
  if (value === undefined) {
    return <span className="text-muted-foreground">Not recorded</span>;
  }
  if (value === null) {
    return <span className="text-muted-foreground">Explicitly null</span>;
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return <span className={mono ? 'font-mono text-xs' : undefined}>{String(value)}</span>;
  }
  return <span className="text-muted-foreground">Unexpected value</span>;
}

function ActorIdentifier({ value }: { readonly value: unknown }) {
  if (value === undefined) {
    return <span className="text-muted-foreground">Not recorded</span>;
  }
  if (value === null) {
    return <span className="text-muted-foreground">Explicitly null</span>;
  }
  if (value === '[REDACTED]') {
    return (
      <span className="inline-flex items-center gap-1">
        <Badge variant="warning">masked</Badge>
        <span className="font-mono text-xs text-muted-foreground">[REDACTED]</span>
      </span>
    );
  }
  if (typeof value === 'string') {
    return <span className="break-all">{value}</span>;
  }
  return <span className="text-muted-foreground">Unexpected value</span>;
}

function ErrorMessage({ value }: { readonly value: unknown }) {
  if (value === undefined) {
    return <span className="text-muted-foreground">No message provided</span>;
  }
  if (value === null) {
    return <span className="text-muted-foreground">Explicitly null</span>;
  }
  if (typeof value === 'string') return <span className="break-words">{value}</span>;
  return <span className="text-muted-foreground">Unexpected value</span>;
}

function Section({
  id,
  title,
  description,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-lg border border-border bg-card p-4"
    >
      <h2 id={id} className="text-sm font-semibold text-foreground">
        {title}
      </h2>
      {description !== undefined ? (
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      ) : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Field({
  label,
  children,
  mono = false,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly mono?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd
        className={
          mono
            ? 'break-all font-mono text-xs text-foreground'
            : 'break-words text-sm text-foreground'
        }
      >
        {children}
      </dd>
    </div>
  );
}

function Fields({ children }: { readonly children: ReactNode }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
      {children}
    </dl>
  );
}

function ActorSection({ actor }: { readonly actor: unknown }) {
  if (actor === undefined) {
    return (
      <Section id="event-actor" title="Actor">
        <p className="text-sm text-muted-foreground">
          The actor was not recorded for this event.
        </p>
      </Section>
    );
  }
  if (actor === null) {
    return (
      <Section id="event-actor" title="Actor">
        <p className="text-sm text-muted-foreground">
          The actor is explicitly null for this event.
        </p>
      </Section>
    );
  }
  if (!isRecord(actor)) {
    return (
      <Section id="event-actor" title="Actor">
        <p className="text-sm text-muted-foreground">
          The actor has an unexpected shape.
        </p>
      </Section>
    );
  }
  return (
    <Section id="event-actor" title="Actor">
      <Fields>
        <Field label="Actor type">
          <OptionalValue value={actor['type']} />
        </Field>
        <Field label="Actor ID" mono>
          <OptionalValue value={actor['id']} mono />
        </Field>
        <Field label="Actor identifier">
          <ActorIdentifier value={actor['identifier']} />
        </Field>
        {typeof actor['displayName'] === 'string' ? (
          <Field label="Display name">{actor['displayName']}</Field>
        ) : null}
      </Fields>
    </Section>
  );
}

function EntitySection({ entity }: { readonly entity: unknown }) {
  if (entity === undefined) {
    return (
      <Section id="event-entity" title="Entity">
        <p className="text-sm text-muted-foreground">
          The entity was not recorded for this event.
        </p>
      </Section>
    );
  }
  if (entity === null) {
    return (
      <Section id="event-entity" title="Entity">
        <p className="text-sm text-muted-foreground">
          The entity is explicitly null for this event.
        </p>
      </Section>
    );
  }
  if (!isRecord(entity)) {
    return (
      <Section id="event-entity" title="Entity">
        <p className="text-sm text-muted-foreground">
          The entity has an unexpected shape.
        </p>
      </Section>
    );
  }
  return (
    <Section id="event-entity" title="Entity">
      <Fields>
        <Field label="Entity type">
          <OptionalValue value={entity['type']} />
        </Field>
        <Field label="Entity ID" mono>
          <OptionalValue value={entity['id']} mono />
        </Field>
        {typeof entity['label'] === 'string' ? (
          <Field label="Entity label">{entity['label']}</Field>
        ) : null}
      </Fields>
    </Section>
  );
}

function ErrorSection({ error }: { readonly error: unknown }) {
  if (error === undefined) {
    return (
      <Section id="event-error" title="Error">
        <p className="text-sm text-muted-foreground">
          The error was not recorded for this event.
        </p>
      </Section>
    );
  }
  if (error === null) {
    return (
      <Section id="event-error" title="Error">
        <p className="text-sm text-muted-foreground">
          The error is explicitly null for this event.
        </p>
      </Section>
    );
  }
  if (!isRecord(error)) {
    return (
      <Section id="event-error" title="Error">
        <p className="text-sm text-muted-foreground">
          The error has an unexpected shape.
        </p>
      </Section>
    );
  }
  return (
    <Section id="event-error" title="Error">
      <Fields>
        <Field label="Error code" mono>
          <OptionalValue value={error['code']} mono />
        </Field>
        <Field label="Error message">
          <ErrorMessage value={error['message']} />
        </Field>
      </Fields>
    </Section>
  );
}

function JsonSection({
  id,
  title,
  description,
  value,
  absentText,
  nullText,
}: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly value: unknown;
  readonly absentText: string;
  readonly nullText: string;
}) {
  if (value === undefined) {
    return (
      <Section id={id} title={title} description={description}>
        <p className="text-sm text-muted-foreground">{absentText}</p>
      </Section>
    );
  }
  if (value === null) {
    return (
      <Section id={id} title={title} description={description}>
        <p className="text-sm text-muted-foreground">{nullText}</p>
      </Section>
    );
  }
  return (
    <Section id={id} title={title} description={description}>
      <div className="max-h-80 overflow-auto rounded-md border border-border/60 bg-background p-2">
        <JsonViewer value={value} />
      </div>
    </Section>
  );
}

const CHANGE_LABELS = {
  before: 'Before',
  after: 'After',
  attempted: 'Attempted',
} as const;

function ChangeSection({ change }: { readonly change: unknown }) {
  if (change === undefined) {
    return (
      <Section id="event-change" title="Change">
        <p className="text-sm text-muted-foreground">
          No change was recorded for this event.
        </p>
      </Section>
    );
  }
  if (change === null) {
    return (
      <Section id="event-change" title="Change">
        <p className="text-sm text-muted-foreground">
          The change is explicitly null for this event.
        </p>
      </Section>
    );
  }
  if (!isRecord(change)) {
    return (
      <Section id="event-change" title="Change">
        <p className="text-sm text-muted-foreground">
          The change has an unexpected shape.
        </p>
      </Section>
    );
  }
  const present = (['before', 'after', 'attempted'] as const).filter((key) =>
    hasOwn(change, key),
  );
  return (
    <Section
      id="event-change"
      title="Change"
      description="Structured before/after/attempted snapshots. Nested values are read-only."
    >
      {present.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          A change object was returned without before, after or attempted values.
        </p>
      ) : (
        <div className="space-y-3">
          {present.map((key) => (
            <div key={key}>
              <h3 className="mb-1 text-xs font-medium text-foreground">
                {CHANGE_LABELS[key]}
              </h3>
              <div className="max-h-80 overflow-auto rounded-md border border-border/60 bg-background p-2">
                <JsonViewer value={change[key]} label={key} />
              </div>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function BatchSection({
  batch,
  producerId,
}: {
  readonly batch: unknown;
  readonly producerId: string;
}) {
  if (batch === undefined || batch === null) {
    return (
      <Section id="event-batch" title="Batch">
        <p className="text-sm text-muted-foreground">
          This event is not part of a batch.
        </p>
      </Section>
    );
  }
  if (!isRecord(batch)) {
    return (
      <Section id="event-batch" title="Batch">
        <p className="text-sm text-muted-foreground">
          The batch reference has an unexpected shape.
        </p>
      </Section>
    );
  }
  const batchId = batch['batchId'];
  const hasNavigation = typeof batchId === 'string' && isCanonicalUuid(batchId);
  return (
    <Section id="event-batch" title="Batch">
      <Fields>
        <Field label="Batch ID" mono>
          <OptionalValue value={batchId} mono />
        </Field>
        <Field label="Batch sequence">
          <OptionalValue value={batch['sequence']} />
        </Field>
        <Field label="Batch total">
          <OptionalValue value={batch['total']} />
        </Field>
      </Fields>
      {hasNavigation ? (
        <p className="mt-3 text-sm">
          <Link
            to={`/batches/${encodeURIComponent(producerId)}/${batchId}`}
            className="text-primary underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open the derived batch result
          </Link>
        </p>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          No usable batch reference was returned, so no batch link is offered.
        </p>
      )}
    </Section>
  );
}

/**
 * Read-only stored-event detail. Envelope metadata is separated from the
 * canonical event, every optional field has an explicit absent/null state, and
 * payload values are rendered only through {@link JsonViewer}.
 */
export function EventDetailView({ stored, timeZone }: EventDetailViewProps) {
  const zone = timeZone ?? localTimeZone();
  const event = stored.event;
  const eventRecord: Record<string, unknown> = isRecord(event) ? event : {};
  const source: unknown = eventRecord['source'];
  const sourceProduct = isRecord(source) ? source['product'] : undefined;
  const sourceEnvironment = isRecord(source) ? source['environment'] : undefined;

  return (
    <div className="space-y-4">
      <Section
        id="event-envelope"
        title="Stored envelope"
        description="Server envelope fields, separate from the event payload."
      >
        <Fields>
          <Field label="Public event ID" mono>
            <OptionalValue value={eventRecord['eventId']} mono />
          </Field>
          <Field label="Received at">
            <Timestamp value={stored.receivedAt} timeZone={zone} />
          </Field>
          <Field label="Producer" mono>
            <OptionalValue value={stored.producerId} mono />
          </Field>
          <Field label="Redaction">
            <Badge variant={stored.redactionApplied ? 'warning' : 'neutral'}>
              {stored.redactionApplied ? 'Redaction applied' : 'No redaction applied'}
            </Badge>
            <p className="mt-1 text-xs text-muted-foreground">
              {stored.redactionApplied
                ? 'Sensitive payload values were masked before storage. Original values are not retained.'
                : 'Payload values were not masked; this is service-processed data, not a claim of full secrecy.'}
            </p>
          </Field>
        </Fields>
        <div className="mt-3">
          <h3 className="text-xs font-medium text-foreground">Redacted paths</h3>
          {stored.redactedPaths.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {stored.redactionApplied
                ? 'No redacted paths were returned.'
                : 'No values were masked in this event.'}
            </p>
          ) : (
            <ul className="mt-1 space-y-1">
              {stored.redactedPaths.map((path) => (
                <li
                  key={path}
                  className="break-all font-mono text-xs text-muted-foreground"
                >
                  {path}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Section>

      <Section
        id="event-classification"
        title="Classification"
        description="Canonical event classification, before the structured payload."
      >
        <Fields>
          <Field label="Schema version" mono>
            <OptionalValue value={eventRecord['schemaVersion']} mono />
          </Field>
          <Field label="Source product">
            <OptionalValue value={sourceProduct} />
          </Field>
          <Field label="Source environment">
            <OptionalValue value={sourceEnvironment} />
          </Field>
          <Field label="Category">
            <OptionalValue value={eventRecord['category']} />
          </Field>
          <Field label="Action">
            <OptionalValue value={eventRecord['action']} />
          </Field>
          <Field label="Outcome">
            <Badge variant={eventOutcomeVariant(eventRecord['outcome'])}>
              <OptionalValue value={eventRecord['outcome']} />
            </Badge>
          </Field>
        </Fields>
      </Section>

      <ActorSection actor={eventRecord['actor']} />
      <EntitySection entity={eventRecord['entity']} />
      <ChangeSection change={eventRecord['change']} />
      <ErrorSection error={eventRecord['error']} />

      <JsonSection
        id="event-context"
        title="Context"
        description="Safe JSON view; values are escaped and never executed."
        value={eventRecord['context']}
        absentText="The context was not recorded for this event."
        nullText="The context is explicitly null for this event."
      />
      <JsonSection
        id="event-metadata"
        title="Metadata"
        description="Safe JSON view; values are escaped and never executed."
        value={eventRecord['metadata']}
        absentText="The metadata was not recorded for this event."
        nullText="The metadata is explicitly null for this event."
      />

      <BatchSection
        batch={eventRecord['batch']}
        producerId={stored.producerId}
      />
    </div>
  );
}
