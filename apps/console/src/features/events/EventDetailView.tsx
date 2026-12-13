import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { StoredEvent } from '../../api/types.js';
import { Badge, type BadgeVariant } from '../../components/ui/Badge.js';
import { Timestamp } from '../../components/ui/Timestamp.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/dictionaries/en.js';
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
  const { t } = useTranslation();

  if (value === undefined) {
    return <span className="text-muted-foreground">{t('common.notRecorded')}</span>;
  }
  if (value === null) {
    return (
      <span className="text-muted-foreground">{t('common.explicitlyNull')}</span>
    );
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return <span className={mono ? 'font-mono text-xs' : undefined}>{String(value)}</span>;
  }
  return (
    <span className="text-muted-foreground">{t('common.unexpectedValue')}</span>
  );
}

function ActorIdentifier({ value }: { readonly value: unknown }) {
  const { t } = useTranslation();

  if (value === undefined) {
    return <span className="text-muted-foreground">{t('common.notRecorded')}</span>;
  }
  if (value === null) {
    return (
      <span className="text-muted-foreground">{t('common.explicitlyNull')}</span>
    );
  }
  if (value === '[REDACTED]') {
    return (
      <span className="inline-flex items-center gap-1">
        <Badge variant="warning">{t('common.masked')}</Badge>
        <span className="font-mono text-xs text-muted-foreground">[REDACTED]</span>
      </span>
    );
  }
  if (typeof value === 'string') {
    return <span className="break-all">{value}</span>;
  }
  return (
    <span className="text-muted-foreground">{t('common.unexpectedValue')}</span>
  );
}

function ErrorMessage({ value }: { readonly value: unknown }) {
  const { t } = useTranslation();

  if (value === undefined) {
    return (
      <span className="text-muted-foreground">{t('detail.error.noMessage')}</span>
    );
  }
  if (value === null) {
    return (
      <span className="text-muted-foreground">{t('common.explicitlyNull')}</span>
    );
  }
  if (typeof value === 'string') return <span className="break-words">{value}</span>;
  return (
    <span className="text-muted-foreground">{t('common.unexpectedValue')}</span>
  );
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
  const { t } = useTranslation();

  if (actor === undefined) {
    return (
      <Section id="event-actor" title={t('detail.actor.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.actor.absent')}</p>
      </Section>
    );
  }
  if (actor === null) {
    return (
      <Section id="event-actor" title={t('detail.actor.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.actor.null')}</p>
      </Section>
    );
  }
  if (!isRecord(actor)) {
    return (
      <Section id="event-actor" title={t('detail.actor.title')}>
        <p className="text-sm text-muted-foreground">
          {t('detail.actor.unexpected')}
        </p>
      </Section>
    );
  }
  return (
    <Section id="event-actor" title={t('detail.actor.title')}>
      <Fields>
        <Field label={t('detail.field.actorType')}>
          <OptionalValue value={actor['type']} />
        </Field>
        <Field label={t('detail.field.actorId')} mono>
          <OptionalValue value={actor['id']} mono />
        </Field>
        <Field label={t('detail.field.actorIdentifier')}>
          <ActorIdentifier value={actor['identifier']} />
        </Field>
        {typeof actor['displayName'] === 'string' ? (
          <Field label={t('detail.field.displayName')}>{actor['displayName']}</Field>
        ) : null}
      </Fields>
    </Section>
  );
}

function EntitySection({ entity }: { readonly entity: unknown }) {
  const { t } = useTranslation();

  if (entity === undefined) {
    return (
      <Section id="event-entity" title={t('detail.entity.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.entity.absent')}</p>
      </Section>
    );
  }
  if (entity === null) {
    return (
      <Section id="event-entity" title={t('detail.entity.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.entity.null')}</p>
      </Section>
    );
  }
  if (!isRecord(entity)) {
    return (
      <Section id="event-entity" title={t('detail.entity.title')}>
        <p className="text-sm text-muted-foreground">
          {t('detail.entity.unexpected')}
        </p>
      </Section>
    );
  }
  return (
    <Section id="event-entity" title={t('detail.entity.title')}>
      <Fields>
        <Field label={t('detail.field.entityType')}>
          <OptionalValue value={entity['type']} />
        </Field>
        <Field label={t('detail.field.entityId')} mono>
          <OptionalValue value={entity['id']} mono />
        </Field>
        {typeof entity['label'] === 'string' ? (
          <Field label={t('detail.field.entityLabel')}>{entity['label']}</Field>
        ) : null}
      </Fields>
    </Section>
  );
}

function ErrorSection({ error }: { readonly error: unknown }) {
  const { t } = useTranslation();

  if (error === undefined) {
    return (
      <Section id="event-error" title={t('detail.error.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.error.absent')}</p>
      </Section>
    );
  }
  if (error === null) {
    return (
      <Section id="event-error" title={t('detail.error.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.error.null')}</p>
      </Section>
    );
  }
  if (!isRecord(error)) {
    return (
      <Section id="event-error" title={t('detail.error.title')}>
        <p className="text-sm text-muted-foreground">
          {t('detail.error.unexpected')}
        </p>
      </Section>
    );
  }
  return (
    <Section id="event-error" title={t('detail.error.title')}>
      <Fields>
        <Field label={t('detail.error.code')} mono>
          <OptionalValue value={error['code']} mono />
        </Field>
        <Field label={t('detail.error.message')}>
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

const CHANGE_LABEL_KEYS: Record<'before' | 'after' | 'attempted', TranslationKey> = {
  before: 'detail.change.before',
  after: 'detail.change.after',
  attempted: 'detail.change.attempted',
};

function ChangeSection({ change }: { readonly change: unknown }) {
  const { t } = useTranslation();

  if (change === undefined) {
    return (
      <Section id="event-change" title={t('detail.change.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.change.absent')}</p>
      </Section>
    );
  }
  if (change === null) {
    return (
      <Section id="event-change" title={t('detail.change.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.change.null')}</p>
      </Section>
    );
  }
  if (!isRecord(change)) {
    return (
      <Section id="event-change" title={t('detail.change.title')}>
        <p className="text-sm text-muted-foreground">
          {t('detail.change.unexpected')}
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
      title={t('detail.change.title')}
      description={t('detail.change.description')}
    >
      {present.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('detail.change.empty')}
        </p>
      ) : (
        <div className="space-y-3">
          {present.map((key) => (
            <div key={key}>
              <h3 className="mb-1 text-xs font-medium text-foreground">
                {t(CHANGE_LABEL_KEYS[key])}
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
  const { t } = useTranslation();

  if (batch === undefined || batch === null) {
    return (
      <Section id="event-batch" title={t('detail.batch.title')}>
        <p className="text-sm text-muted-foreground">{t('detail.batch.none')}</p>
      </Section>
    );
  }
  if (!isRecord(batch)) {
    return (
      <Section id="event-batch" title={t('detail.batch.title')}>
        <p className="text-sm text-muted-foreground">
          {t('detail.batch.unexpected')}
        </p>
      </Section>
    );
  }
  const batchId = batch['batchId'];
  const hasNavigation = typeof batchId === 'string' && isCanonicalUuid(batchId);
  return (
    <Section id="event-batch" title={t('detail.batch.title')}>
      <Fields>
        <Field label={t('detail.field.batchId')} mono>
          <OptionalValue value={batchId} mono />
        </Field>
        <Field label={t('detail.field.batchSequence')}>
          <OptionalValue value={batch['sequence']} />
        </Field>
        <Field label={t('detail.field.batchTotal')}>
          <OptionalValue value={batch['total']} />
        </Field>
      </Fields>
      {hasNavigation ? (
        <p className="mt-3 text-sm">
          <Link
            to={`/batches/${encodeURIComponent(producerId)}/${batchId}`}
            className="text-primary underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('detail.batch.open')}
          </Link>
        </p>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          {t('detail.batch.noLink')}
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
  const { t } = useTranslation();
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
        title={t('detail.envelope.title')}
        description={t('detail.envelope.description')}
      >
        <Fields>
          <Field label={t('detail.field.publicEventId')} mono>
            <OptionalValue value={eventRecord['eventId']} mono />
          </Field>
          <Field label={t('detail.field.receivedAt')}>
            <Timestamp value={stored.receivedAt} timeZone={zone} />
          </Field>
          <Field label={t('detail.field.producer')} mono>
            <OptionalValue value={stored.producerId} mono />
          </Field>
          <Field label={t('detail.field.redaction')}>
            <Badge variant={stored.redactionApplied ? 'warning' : 'neutral'}>
              {stored.redactionApplied
                ? t('detail.redaction.applied')
                : t('detail.redaction.none')}
            </Badge>
            <p className="mt-1 text-xs text-muted-foreground">
              {stored.redactionApplied
                ? t('detail.redaction.appliedNote')
                : t('detail.redaction.noneNote')}
            </p>
          </Field>
        </Fields>
        <div className="mt-3">
          <h3 className="text-xs font-medium text-foreground">
            {t('detail.redactedPaths')}
          </h3>
          {stored.redactedPaths.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {stored.redactionApplied
                ? t('detail.redactedNoneApplied')
                : t('detail.redactedNone')}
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
        title={t('detail.classification.title')}
        description={t('detail.classification.description')}
      >
        <Fields>
          <Field label={t('detail.field.schemaVersion')} mono>
            <OptionalValue value={eventRecord['schemaVersion']} mono />
          </Field>
          <Field label={t('detail.field.sourceProduct')}>
            <OptionalValue value={sourceProduct} />
          </Field>
          <Field label={t('detail.field.sourceEnvironment')}>
            <OptionalValue value={sourceEnvironment} />
          </Field>
          <Field label={t('detail.field.category')}>
            <OptionalValue value={eventRecord['category']} />
          </Field>
          <Field label={t('detail.field.action')}>
            <OptionalValue value={eventRecord['action']} />
          </Field>
          <Field label={t('detail.field.outcome')}>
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
        title={t('detail.context.title')}
        description={t('detail.context.description')}
        value={eventRecord['context']}
        absentText={t('detail.context.absent')}
        nullText={t('detail.context.null')}
      />
      <JsonSection
        id="event-metadata"
        title={t('detail.metadata.title')}
        description={t('detail.metadata.description')}
        value={eventRecord['metadata']}
        absentText={t('detail.metadata.absent')}
        nullText={t('detail.metadata.null')}
      />

      <BatchSection
        batch={eventRecord['batch']}
        producerId={stored.producerId}
      />
    </div>
  );
}
