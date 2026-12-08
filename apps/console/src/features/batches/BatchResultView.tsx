import type { ReactNode } from 'react';
import type { BatchResult } from '../../api/types.js';
import { BATCH_INTEGRITY_CODES } from '../../api/types.js';
import type { BadgeVariant } from '../../components/ui/Badge.js';
import { Badge } from '../../components/ui/Badge.js';
import { Timestamp } from '../../components/ui/Timestamp.js';
import { batchInvariantWarnings } from '../../lib/batch-result.js';
import { localTimeZone } from '../../lib/timestamps.js';

export interface BatchResultViewProps {
  readonly result: BatchResult;
  /** Injectable for deterministic tests; defaults to the browser timezone. */
  readonly timeZone?: string;
}

interface StatusPresentation {
  readonly variant: BadgeVariant;
  readonly description: string;
}

const STATUS: Record<string, StatusPresentation> = {
  IN_PROGRESS: {
    variant: 'info',
    description:
      'Items are still being observed; this batch has not completed and no success is implied.',
  },
  INCOMPLETE: {
    variant: 'warning',
    description:
      'The staleness window elapsed with missing items; this batch is not complete or successful.',
  },
  COMPLETE: {
    variant: 'success',
    description:
      'The declared items were observed; the overall outcome below is final.',
  },
  INTEGRITY_ERROR: {
    variant: 'danger',
    description:
      'A consistency issue prevents a normal result. The normal outcome is suppressed by integrity issues, not merely pending.',
  },
};

const UNKNOWN_STATUS: StatusPresentation = {
  variant: 'neutral',
  description:
    'This status is not recognized by this console version; no completion, success or failure is inferred.',
};

const KNOWN_INTEGRITY_CODES = new Set<string>(BATCH_INTEGRITY_CODES);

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
  if (nullable && (value === null || value === undefined)) {
    return <span className="text-muted-foreground">Not determined</span>;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return <span className="font-mono text-xs">{String(value)}</span>;
  }
  return <span className="text-destructive">Unexpected value</span>;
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
  if (result.status === 'INTEGRITY_ERROR') {
    return (
      <p className="text-sm text-muted-foreground">
        The normal overall outcome is suppressed by the integrity issues below;
        it is not pending and must not be read as success.
      </p>
    );
  }
  if (result.status === 'IN_PROGRESS' || result.status === 'INCOMPLETE') {
    return (
      <p className="text-sm text-muted-foreground">
        An overall outcome is not defined for a batch that is still in progress
        or incomplete.
      </p>
    );
  }
  if (result.status !== 'COMPLETE') {
    return (
      <p className="text-sm text-muted-foreground">
        An overall outcome is not shown for an unrecognized status.
      </p>
    );
  }
  const outcome: unknown = result.overallOutcome;
  if (outcome === null || outcome === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        The API did not return an overall outcome for this complete batch.
      </p>
    );
  }
  if (typeof outcome !== 'string') {
    return (
      <p className="text-sm text-muted-foreground">
        The returned overall outcome has an unexpected shape.
      </p>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Badge variant={outcomeVariant(outcome)}>{outcome}</Badge>
      <span className="text-sm text-muted-foreground">Overall outcome</span>
    </span>
  );
}

function IntegrityIssue({ issue }: { readonly issue: unknown }) {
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
            Unrecognized integrity issue
          </span>
        ) : (
          <Badge variant={known ? 'info' : 'neutral'}>
            {known ? code : `${code} (unrecognized)`}
          </Badge>
        )}
        <span className="text-xs text-muted-foreground">
          Count: <CountValue value={count} nullable={false} />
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
  const zone = timeZone ?? localTimeZone();
  const status = Object.hasOwn(STATUS, result.status)
    ? STATUS[result.status]!
    : UNKNOWN_STATUS;
  const warnings = batchInvariantWarnings(result);

  return (
    <div className="space-y-4">
      <Section
        id="batch-identity"
        title="Batch identity"
        description="Derived from stored events and attributed ingestion rejections."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={status.variant}>{result.status}</Badge>
          <p className="text-sm text-muted-foreground">{status.description}</p>
        </div>
        <div className="mt-3">
          <Fields>
            <Field label="Producer" mono>
              {typeof result.producerId === 'string' && result.producerId.length > 0
                ? result.producerId
                : 'Unexpected value'}
            </Field>
            <Field label="Batch ID" mono>
              {typeof result.batchId === 'string' && result.batchId.length > 0
                ? result.batchId
                : 'Unexpected value'}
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
            Returned data is inconsistent with the contract
          </p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">
            Values are displayed as returned; the console does not recompute
            them.
          </p>
        </div>
      ) : null}

      <Section id="batch-outcome" title="Overall outcome">
        <Outcome result={result} />
      </Section>

      <Section
        id="batch-counts"
        title="Counts"
        description="Only the declared total and missing count may be null. No total is invented."
      >
        <Fields>
          <Field label="Declared total">
            <CountValue value={result.declaredTotal} nullable />
          </Field>
          <Field label="Observed count">
            <CountValue value={result.observedCount} nullable={false} />
          </Field>
          <Field label="Succeeded count">
            <CountValue value={result.succeededCount} nullable={false} />
          </Field>
          <Field label="Failed count">
            <CountValue value={result.failedCount} nullable={false} />
          </Field>
          <Field label="Missing count">
            <CountValue value={result.missingCount} nullable />
          </Field>
        </Fields>
      </Section>

      <Section
        id="batch-integrity"
        title="Integrity issues"
        description="Every returned issue is shown in API order; rejection payloads and hashes are never displayed."
      >
        {result.integrityIssues.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No integrity issue was reported.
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
        title="Timestamps"
        description="First and last occurred/received bounds from the stored items."
      >
        <Fields>
          <Field label="First occurred at">
            <Timestamp value={result.firstOccurredAt} timeZone={zone} />
          </Field>
          <Field label="Last occurred at">
            <Timestamp value={result.lastOccurredAt} timeZone={zone} />
          </Field>
          <Field label="First received at">
            <Timestamp value={result.firstReceivedAt} timeZone={zone} />
          </Field>
          <Field label="Last received at">
            <Timestamp value={result.lastReceivedAt} timeZone={zone} />
          </Field>
        </Fields>
      </Section>
    </div>
  );
}
