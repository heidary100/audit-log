import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { BatchResult } from '../../api/types.js';
import { BATCH_INTEGRITY_CODES } from '../../api/types.js';
import type { BadgeVariant } from '../../components/ui/Badge.js';
import { Badge } from '../../components/ui/Badge.js';
import { CopyButton } from '../../components/ui/CopyButton.js';
import { LtrToken } from '../../components/ui/LtrToken.js';
import { Timestamp } from '../../components/ui/Timestamp.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/dictionaries/en.js';
import {
  batchInvariantWarningKeys,
  type BatchInvariantWarning,
} from '../../lib/batch-result.js';
import { localTimeZone } from '../../lib/timestamps.js';
import { cn } from '../../lib/utils.js';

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

function StatusIcon({ status }: { readonly status: string }) {
  if (status === 'COMPLETE') {
    return <CheckCircle2 width={13} height={13} aria-hidden="true" />;
  }
  if (status === 'INTEGRITY_ERROR') {
    return <ShieldAlert width={13} height={13} aria-hidden="true" />;
  }
  if (status === 'INCOMPLETE') {
    return <Clock width={13} height={13} aria-hidden="true" />;
  }
  if (status === 'IN_PROGRESS') {
    return <Loader2 width={13} height={13} aria-hidden="true" />;
  }
  return <HelpCircle width={13} height={13} aria-hidden="true" />;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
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
      <span className="text-xs font-normal text-muted-foreground">
        {t('common.notDetermined')}
      </span>
    );
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return (
      <span className="font-mono text-2xl font-bold text-foreground tabular-nums">
        {String(value)}
      </span>
    );
  }
  return (
    <span className="text-xs font-medium text-destructive">
      {t('common.unexpectedValue')}
    </span>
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
      className="rounded-xl border border-border bg-card p-5 shadow-2xs"
    >
      <h2 id={id} className="text-sm font-semibold text-foreground">
        {title}
      </h2>
      {description !== undefined ? (
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      ) : null}
      <div className="mt-3.5">{children}</div>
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
    <div className="flex flex-col gap-1">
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

function Outcome({ result }: { readonly result: BatchResult }) {
  const { t } = useTranslation();

  if (result.status === 'INTEGRITY_ERROR') {
    return (
      <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground">
        {t('batch.outcome.integritySuppressed')}
      </p>
    );
  }
  if (result.status === 'IN_PROGRESS' || result.status === 'INCOMPLETE') {
    return (
      <p className="rounded-lg border border-border bg-surface-elevated px-3.5 py-2.5 text-sm text-muted-foreground">
        {t('batch.outcome.notDefined')}
      </p>
    );
  }
  if (result.status !== 'COMPLETE') {
    return (
      <p className="rounded-lg border border-border bg-surface-elevated px-3.5 py-2.5 text-sm text-muted-foreground">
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
    <div className="inline-flex items-center gap-2.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2">
      <Badge variant={outcomeVariant(outcome)}>{outcome}</Badge>
      <span className="text-xs font-medium text-muted-foreground">
        {t('batch.outcome.label')}
      </span>
    </div>
  );
}

function PartitionBar({ result }: { readonly result: BatchResult }) {
  const { t } = useTranslation();

  if (
    !isFiniteNonNegative(result.observedCount) ||
    !isFiniteNonNegative(result.succeededCount) ||
    !isFiniteNonNegative(result.failedCount)
  ) {
    return null;
  }

  const denominator = isFiniteNonNegative(result.declaredTotal)
    ? Math.max(result.declaredTotal, result.observedCount)
    : result.observedCount;
  if (denominator <= 0) {
    return null;
  }

  const succeededPct = Math.min(100, (result.succeededCount / denominator) * 100);
  const failedPct = Math.min(
    100 - succeededPct,
    (result.failedCount / denominator) * 100,
  );
  const missingVal = isFiniteNonNegative(result.missingCount)
    ? result.missingCount
    : 0;
  const missingPct = Math.min(
    100 - succeededPct - failedPct,
    (missingVal / denominator) * 100,
  );

  return (
    <div className="mt-4">
      <div
        role="img"
        aria-label={t('batch.partitionLabel')}
        data-testid="batch-partition-bar"
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
      >
        {succeededPct > 0 ? (
          <div
            className="h-full bg-success"
            style={{ width: `${String(succeededPct)}%` }}
          />
        ) : null}
        {failedPct > 0 ? (
          <div
            className="h-full bg-destructive"
            style={{ width: `${String(failedPct)}%` }}
          />
        ) : null}
        {missingPct > 0 ? (
          <div
            className="h-full bg-warning"
            style={{ width: `${String(missingPct)}%` }}
          />
        ) : null}
      </div>
    </div>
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
    <li className="rounded-lg border border-border bg-surface-elevated p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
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
          {typeof count === 'number' && Number.isFinite(count) ? (
            <span className="font-mono font-semibold text-foreground tabular-nums">
              {String(count)}
            </span>
          ) : (
            <span className="text-destructive">
              {t('common.unexpectedValue')}
            </span>
          )}
        </span>
      </div>
      {typeof detail === 'string' ? (
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {detail}
        </p>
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
  const validProducer =
    typeof result.producerId === 'string' && result.producerId.length > 0;
  const validBatch =
    typeof result.batchId === 'string' && result.batchId.length > 0;

  return (
    <div className="space-y-4">
      <Section
        id="batch-identity"
        title={t('batch.identity.title')}
        description={t('batch.identity.description')}
      >
        <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-border bg-surface-elevated p-3.5">
          <Badge variant={status.variant}>
            <StatusIcon status={result.status} />
            <span>{result.status}</span>
          </Badge>
          <p className="text-sm text-muted-foreground">
            {t(status.descriptionKey)}
          </p>
        </div>
        <div className="mt-4">
          <Fields>
            <Field label={t('detail.field.producer')} mono>
              {validProducer ? (
                <LtrToken className="text-xs">{result.producerId}</LtrToken>
              ) : (
                t('common.unexpectedValue')
              )}
            </Field>
            <Field label={t('detail.field.batchId')} mono>
              {validBatch ? (
                <div className="inline-flex items-center gap-1.5">
                  <LtrToken className="text-xs">{result.batchId}</LtrToken>
                  <CopyButton
                    value={result.batchId}
                    label={t('common.copy', { label: t('detail.field.batchId') })}
                    copiedLabel={t('common.copied', {
                      label: t('detail.field.batchId'),
                    })}
                  />
                </div>
              ) : (
                t('common.unexpectedValue')
              )}
            </Field>
          </Fields>
        </div>
      </Section>

      {warnings.length > 0 ? (
        <div
          role="alert"
          className="rounded-xl border border-warning/40 bg-warning/10 p-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <AlertTriangle width={16} height={16} className="text-warning" aria-hidden="true" />
            <span>{t('batch.warnings.title')}</span>
          </div>
          <ul className="mt-2 list-disc space-y-1 ps-5 text-xs text-muted-foreground">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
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
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {(
            [
              {
                key: 'batch.count.declaredTotal',
                value: result.declaredTotal,
                nullable: true,
                accent: 'border-border',
              },
              {
                key: 'batch.count.observedCount',
                value: result.observedCount,
                nullable: false,
                accent: 'border-border',
              },
              {
                key: 'batch.count.succeededCount',
                value: result.succeededCount,
                nullable: false,
                accent: 'border-success/35',
              },
              {
                key: 'batch.count.failedCount',
                value: result.failedCount,
                nullable: false,
                accent: 'border-destructive/35',
              },
              {
                key: 'batch.count.missingCount',
                value: result.missingCount,
                nullable: true,
                accent: 'border-warning/40',
              },
            ] as const
          ).map((tile) => (
            <div
              key={tile.key}
              className={cn(
                'flex flex-col justify-between gap-2 rounded-lg border bg-surface-elevated p-3.5',
                tile.accent,
              )}
            >
              <dt className="text-[11px] font-medium text-muted-foreground">
                {t(tile.key)}
              </dt>
              <dd>
                <CountValue value={tile.value} nullable={tile.nullable} />
              </dd>
            </div>
          ))}
        </dl>
        <PartitionBar result={result} />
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
          <ul className="space-y-2.5">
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
