import type { ReactNode } from 'react';
import type { BatchResult } from '../../api/types.js';
import { BATCH_INTEGRITY_CODES } from '../../api/types.js';
import type { BadgeVariant } from '../../components/ui/Badge.js';
import { Badge } from '../../components/ui/Badge.js';
import { Timestamp } from '../../components/ui/Timestamp.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/dictionaries/en.js';
import {
  batchInvariantWarningKeys,
  type BatchInvariantWarning,
} from '../../lib/batch-result.js';
import { localTimeZone } from '../../lib/timestamps.js';

export interface BatchResultViewProps {
  readonly result: BatchResult;
  /** Injectable for deterministic tests; defaults to the browser timezone. */
  readonly timeZone?: string;
}

interface StatusPresentation {
  readonly variant: BadgeVariant;
  readonly descriptionKey: TranslationKey;
}

const STATUS: Record<string, StatusPresentation> = {
  IN_PROGRESS: {
    variant: 'info',
    descriptionKey: 'batch.status.IN_PROGRESS.description',
  },
  INCOMPLETE: {
    variant: 'warning',
    descriptionKey: 'batch.status.INCOMPLETE.description',
  },
  COMPLETE: {
    variant: 'success',
    descriptionKey: 'batch.status.COMPLETE.description',
  },
  INTEGRITY_ERROR: {
    variant: 'danger',
    descriptionKey: 'batch.status.INTEGRITY_ERROR.description',
  },
};

const UNKNOWN_STATUS: StatusPresentation = {
  variant: 'neutral',
  descriptionKey: 'batch.status.unknown',
};

const KNOWN_INTEGRITY_CODES = new Set<string>(BATCH_INTEGRITY_CODES);

const WARNING_KEYS: Record<BatchInvariantWarning, TranslationKey> = {
  countsShape: 'batch.warning.countsShape',
  countsSum: 'batch.warning.countsSum',
  nonFinalDeclared: 'batch.warning.nonFinalDeclared',
  nonFinalMissing: 'batch.warning.nonFinalMissing',
  nonFinalOutcome: 'batch.warning.nonFinalOutcome',
  issuesWithoutStatus: 'batch.warning.issuesWithoutStatus',
  completeDeclared: 'batch.warning.completeDeclared',
  completeMissing: 'batch.warning.completeMissing',
  completeOutcome: 'batch.warning.completeOutcome',
  integrityOutcome: 'batch.warning.integrityOutcome',
  integrityIssues: 'batch.warning.integrityIssues',
};

function outcomeVariant(outcome: string): BadgeVariant {
  if (outcome === 'SUCCESS') return 'success';
  if (outcome === 'PARTIAL') return 'warning';
  if (outcome === 'FAILURE') return 'danger';
  return 'neutral';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function CountValue({
  value,
  nullable,
}: {
  readonly value: unknown;
  readonly nullable: boolean;
}) {
  const { t } = useTranslation();

  if (nullable && (value === null || value === undefined)) {
    return (
      <span className="text-muted-foreground">{t('common.notDetermined')}</span>
    );
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return <span className="font-mono text-xs">{String(value)}</span>;
  }
  return (
    <span className="text-destructive">{t('common.unexpectedValue')}</span>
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

function Outcome({ result }: { readonly result: BatchResult }) {
  const { t } = useTranslation();

  if (result.status === 'INTEGRITY_ERROR') {
    return (
      <p className="text-sm text-muted-foreground">
        {t('batch.outcome.integritySuppressed')}
      </p>
    );
  }
  if (result.status === 'IN_PROGRESS' || result.status === 'INCOMPLETE') {
    return (
      <p className="text-sm text-muted-foreground">
        {t('batch.outcome.notDefined')}
      </p>
    );
  }
  if (result.status !== 'COMPLETE') {
    return (
      <p className="text-sm text-muted-foreground">
        {t('batch.outcome.unrecognized')}
      </p>
    );
  }
  const outcome: unknown = result.overallOutcome;
  if (outcome === null || outcome === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('batch.outcome.missing')}
      </p>
    );
  }
  if (typeof outcome !== 'string') {
    return (
      <p className="text-sm text-muted-foreground">
        {t('batch.outcome.unexpected')}
      </p>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Badge variant={outcomeVariant(outcome)}>{outcome}</Badge>
      <span className="text-sm text-muted-foreground">
        {t('batch.outcome.label')}
      </span>
    </span>
  );
}

function IntegrityIssue({ issue }: { readonly issue: unknown }) {
  const { t } = useTranslation();
  const record = isRecord(issue) ? issue : {};
  const rawCode = record['code'];
  const code = typeof rawCode === 'string' ? rawCode : null;
  const count = record['count'];
  const detail = record['detail'];
  const known = code !== null && KNOWN_INTEGRITY_CODES.has(code);
  return (
    <li className="rounded-md border border-border/60 bg-background p-2">
      <div className="flex flex-wrap items-center gap-2">
        {code === null ? (
          <span className="text-sm text-muted-foreground">
            {t('batch.integrity.unrecognized')}
          </span>
        ) : (
          <Badge variant={known ? 'info' : 'neutral'}>
            {known ? code : t('batch.integrity.unrecognizedCode', { code })}
          </Badge>
        )}
        <span className="text-xs text-muted-foreground">
          {t('batch.integrity.count')}{' '}
          <CountValue value={count} nullable={false} />
        </span>
      </div>
      {typeof detail === 'string' ? (
        <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
      ) : null}
    </li>
  );
}

/**
 * Read-only derived batch result. Counts and outcomes are displayed exactly as
 * returned; only `COMPLETE` batches show an overall outcome, and no total or
 * rejection payload is invented.
 */
export function BatchResultView({ result, timeZone }: BatchResultViewProps) {
  const { t } = useTranslation();
  const zone = timeZone ?? localTimeZone();
  const status = Object.hasOwn(STATUS, result.status)
    ? STATUS[result.status]!
    : UNKNOWN_STATUS;
  const warnings = batchInvariantWarningKeys(result).map((code) =>
    t(WARNING_KEYS[code]),
  );

  return (
    <div className="space-y-4">
      <Section
        id="batch-identity"
        title={t('batch.identity.title')}
        description={t('batch.identity.description')}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={status.variant}>{result.status}</Badge>
          <p className="text-sm text-muted-foreground">
            {t(status.descriptionKey)}
          </p>
        </div>
        <div className="mt-3">
          <Fields>
            <Field label={t('detail.field.producer')} mono>
              {typeof result.producerId === 'string' && result.producerId.length > 0
                ? result.producerId
                : t('common.unexpectedValue')}
            </Field>
            <Field label={t('detail.field.batchId')} mono>
              {typeof result.batchId === 'string' && result.batchId.length > 0
                ? result.batchId
                : t('common.unexpectedValue')}
            </Field>
          </Fields>
        </div>
      </Section>

      {warnings.length > 0 ? (
        <div
          role="alert"
          className="rounded-lg border border-warning/40 bg-warning/10 p-3"
        >
          <p className="text-sm font-medium text-foreground">
            {t('batch.warnings.title')}
          </p>
          <ul className="mt-1 list-disc space-y-1 ps-5 text-xs text-muted-foreground">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('batch.warnings.note')}
          </p>
        </div>
      ) : null}

      <Section id="batch-outcome" title={t('batch.outcome.title')}>
        <Outcome result={result} />
      </Section>

      <Section
        id="batch-counts"
        title={t('batch.counts.title')}
        description={t('batch.counts.description')}
      >
        <Fields>
          <Field label={t('batch.count.declaredTotal')}>
            <CountValue value={result.declaredTotal} nullable />
          </Field>
          <Field label={t('batch.count.observedCount')}>
            <CountValue value={result.observedCount} nullable={false} />
          </Field>
          <Field label={t('batch.count.succeededCount')}>
            <CountValue value={result.succeededCount} nullable={false} />
          </Field>
          <Field label={t('batch.count.failedCount')}>
            <CountValue value={result.failedCount} nullable={false} />
          </Field>
          <Field label={t('batch.count.missingCount')}>
            <CountValue value={result.missingCount} nullable />
          </Field>
        </Fields>
      </Section>

      <Section
        id="batch-integrity"
        title={t('batch.integrity.title')}
        description={t('batch.integrity.description')}
      >
        {result.integrityIssues.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('batch.integrity.none')}
          </p>
        ) : (
          <ul className="space-y-2">
            {result.integrityIssues.map((issue, index) => (
              <IntegrityIssue key={index} issue={issue} />
            ))}
          </ul>
        )}
      </Section>

      <Section
        id="batch-timestamps"
        title={t('batch.timestamps.title')}
        description={t('batch.timestamps.description')}
      >
        <Fields>
          <Field label={t('batch.timestamps.firstOccurredAt')}>
            <Timestamp value={result.firstOccurredAt} timeZone={zone} />
          </Field>
          <Field label={t('batch.timestamps.lastOccurredAt')}>
            <Timestamp value={result.lastOccurredAt} timeZone={zone} />
          </Field>
          <Field label={t('batch.timestamps.firstReceivedAt')}>
            <Timestamp value={result.firstReceivedAt} timeZone={zone} />
          </Field>
          <Field label={t('batch.timestamps.lastReceivedAt')}>
            <Timestamp value={result.lastReceivedAt} timeZone={zone} />
          </Field>
        </Fields>
      </Section>
    </div>
  );
}
