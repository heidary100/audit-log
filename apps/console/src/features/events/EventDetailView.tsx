import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { StoredEvent } from '../../api/types.js';
import { Badge, type BadgeVariant } from '../../components/ui/Badge.js';
import { CopyButton } from '../../components/ui/CopyButton.js';
import { LtrToken } from '../../components/ui/LtrToken.js';
import { Timestamp } from '../../components/ui/Timestamp.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/dictionaries/en.js';
import { isCanonicalUuid } from '../../lib/event-response.js';
import { localTimeZone } from '../../lib/timestamps.js';
import { cn } from '../../lib/utils.js';
import { JsonViewer, type JsonExpandMode } from './JsonViewer.js';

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

function OutcomeIcon({ outcome }: { readonly outcome: unknown }) {
  if (outcome === 'SUCCESS') {
    return <CheckCircle2 width={12} height={12} aria-hidden="true" />;
  }
  if (outcome === 'FAILURE') {
    return <XCircle width={12} height={12} aria-hidden="true" />;
  }
  return <HelpCircle width={12} height={12} aria-hidden="true" />;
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
    return mono ? (
      <LtrToken className="text-xs">{String(value)}</LtrToken>
    ) : (
      <span>{String(value)}</span>
    );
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
      <span className="inline-flex items-center gap-1.5">
        <Badge variant="warning">{t('common.masked')}</Badge>
        <LtrToken className="text-xs text-warning">[REDACTED]</LtrToken>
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
  actions,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-xl border border-border bg-card p-5 shadow-2xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={id} className="text-sm font-semibold text-foreground">
            {title}
          </h2>
          {description !== undefined ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions !== undefined ? (
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        ) : null}
      </div>
      <div className="mt-3.5">{children}</div>
    </section>
  );
}

function Field({
  label,
  children,
  mono = false,
  className,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly mono?: boolean;
  readonly className?: string | undefined;
}) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <dt className="text-[11px] font-medium text-muted-foreground ltr:uppercase ltr:tracking-wide">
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
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {children}
    </dl>
  );
}

function JsonToolbar({
  value,
  onExpandChange,
}: {
  readonly value: unknown;
  readonly onExpandChange: (mode: JsonExpandMode) => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <button
        type="button"
        onClick={() => onExpandChange('all')}
        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronDown width={12} height={12} aria-hidden="true" />
        <span>{t('json.expandAll')}</span>
      </button>
      <button
        type="button"
        onClick={() => onExpandChange('none')}
        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronUp width={12} height={12} aria-hidden="true" />
        <span>{t('json.collapseAll')}</span>
      </button>
      <CopyButton
        value={JSON.stringify(value, null, 2)}
        label={t('json.copy')}
        copiedLabel={t('common.copied', { label: 'JSON' })}
      />
    </>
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
  const [expandMode, setExpandMode] = useState<JsonExpandMode>('default');
  const [renderVersion, setRenderVersion] = useState(0);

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
    <Section
      id={id}
      title={title}
      description={description}
      actions={
        <JsonToolbar
          value={value}
          onExpandChange={(mode) => {
            setExpandMode(mode);
            setRenderVersion((v) => v + 1);
          }}
        />
      }
    >
      <div
        dir="ltr"
        className="max-h-80 overflow-auto rounded-lg border border-border/80 bg-surface-elevated p-3 text-start"
      >
        <JsonViewer
          key={`${id}-${expandMode}-${renderVersion}`}
          value={value}
          expandMode={expandMode}
        />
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
  const [expandMode, setExpandMode] = useState<JsonExpandMode>('default');
  const [renderVersion, setRenderVersion] = useState(0);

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
  const sideBySide =
    hasOwn(change, 'before') && hasOwn(change, 'after');

  return (
    <Section
      id="event-change"
      title={t('detail.change.title')}
      description={t('detail.change.description')}
      actions={
        present.length > 0 ? (
          <JsonToolbar
            value={change}
            onExpandChange={(mode) => {
              setExpandMode(mode);
              setRenderVersion((v) => v + 1);
            }}
          />
        ) : undefined
      }
    >
      {present.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('detail.change.empty')}
        </p>
      ) : (
        <div
          className={cn(
            'grid gap-3.5',
            sideBySide ? 'lg:grid-cols-2' : 'grid-cols-1',
          )}
        >
          {present.map((key) => (
            <div
              key={key}
              className={cn(
                'rounded-lg border border-border bg-surface-elevated p-3',
                key === 'after' && 'border-t-2 border-t-primary',
                key === 'before' && 'border-t-2 border-t-border-strong',
                key === 'attempted' && 'border-t-2 border-t-warning',
              )}
            >
              <h3 className="mb-2 text-xs font-semibold text-foreground">
                {t(CHANGE_LABEL_KEYS[key])}
              </h3>
              <div dir="ltr" className="max-h-80 overflow-auto text-start">
                <JsonViewer
                  key={`change-${key}-${expandMode}-${renderVersion}`}
                  value={change[key]}
                  label={key}
                  expandMode={expandMode}
                />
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
        <p className="mt-3.5">
          <Link
            to={`/batches/${encodeURIComponent(producerId)}/${batchId}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>{t('detail.batch.open')}</span>
            <ExternalLink width={13} height={13} aria-hidden="true" />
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
  const publicEventId = eventRecord['eventId'];

  return (
    <div className="space-y-4">
      <Section
        id="event-classification"
        title={t('detail.classification.title')}
        description={t('detail.classification.description')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={eventOutcomeVariant(eventRecord['outcome'])}>
              <OutcomeIcon outcome={eventRecord['outcome']} />
              <OptionalValue value={eventRecord['outcome']} />
            </Badge>
            <Badge variant={stored.redactionApplied ? 'warning' : 'neutral'}>
              {stored.redactionApplied ? (
                <ShieldAlert width={12} height={12} aria-hidden="true" />
              ) : (
                <ShieldCheck width={12} height={12} aria-hidden="true" />
              )}
              <span>
                {stored.redactionApplied
                  ? t('detail.redaction.applied')
                  : t('detail.redaction.none')}
              </span>
            </Badge>
            {typeof publicEventId === 'string' ? (
              <CopyButton
                value={publicEventId}
                label={t('common.copy', { label: t('detail.field.publicEventId') })}
                copiedLabel={t('common.copied', {
                  label: t('detail.field.publicEventId'),
                })}
              />
            ) : null}
          </div>
        }
      >
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <Field
            label={t('detail.field.occurredAt')}
            className="sm:col-span-2 lg:col-span-2"
          >
            <Timestamp value={eventRecord['occurredAt']} timeZone={zone} />
          </Field>
          <Field label={t('detail.field.category')}>
            <OptionalValue value={eventRecord['category']} />
          </Field>
          <Field label={t('detail.field.action')}>
            <OptionalValue value={eventRecord['action']} />
          </Field>
          <Field label={t('detail.field.sourceProduct')}>
            <OptionalValue value={sourceProduct} />
          </Field>
          <Field label={t('detail.field.sourceEnvironment')}>
            <OptionalValue value={sourceEnvironment} />
          </Field>
        </dl>
      </Section>

      {stored.redactionApplied ? (
        <section
          aria-labelledby="event-redaction-banner"
          className="rounded-xl border border-warning/50 bg-warning/10 p-4 shadow-2xs"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert
              width={18}
              height={18}
              className="mt-0.5 shrink-0 text-warning"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p
                id="event-redaction-banner"
                className="text-xs font-medium leading-relaxed text-foreground"
              >
                {t('detail.redaction.appliedNote')}
              </p>
              <h3 className="mt-2.5 text-[11px] font-semibold text-foreground">
                {t('detail.redactedPaths')}
              </h3>
              {stored.redactedPaths.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('detail.redactedNoneApplied')}
                </p>
              ) : (
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {stored.redactedPaths.map((path) => (
                    <li key={path}>
                      <LtrToken className="rounded-md border border-warning/40 bg-card px-2 py-0.5 text-[11px] text-foreground">
                        {path}
                      </LtrToken>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          id="event-envelope"
          title={t('detail.envelope.title')}
          description={t('detail.envelope.description')}
        >
          <Fields>
            <Field label={t('detail.field.publicEventId')} mono>
              <OptionalValue value={publicEventId} mono />
            </Field>
            <Field label={t('detail.field.receivedAt')}>
              <Timestamp value={stored.receivedAt} timeZone={zone} />
            </Field>
            <Field label={t('detail.field.producer')} mono>
              <OptionalValue value={stored.producerId} mono />
            </Field>
            <Field label={t('detail.field.schemaVersion')} mono>
              <OptionalValue value={eventRecord['schemaVersion']} mono />
            </Field>
          </Fields>

          {!stored.redactionApplied ? (
            <div className="mt-4 rounded-lg border border-border bg-surface-elevated p-3">
              <p className="text-xs leading-relaxed text-foreground/90">
                {t('detail.redaction.noneNote')}
              </p>
              <h3 className="mt-2.5 text-[11px] font-semibold text-foreground">
                {t('detail.redactedPaths')}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('detail.redactedNone')}
              </p>
            </div>
          ) : null}
        </Section>

        <ActorSection actor={eventRecord['actor']} />
      </div>

      <EntitySection entity={eventRecord['entity']} />

      <ChangeSection change={eventRecord['change']} />
      <ErrorSection error={eventRecord['error']} />

      <div className="grid gap-4 lg:grid-cols-2">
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
      </div>

      <BatchSection
        batch={eventRecord['batch']}
        producerId={stored.producerId}
      />
    </div>
  );
}
