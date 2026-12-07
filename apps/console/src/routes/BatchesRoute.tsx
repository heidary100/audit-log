import { PageHeader } from '../components/layout/PageHeader.js';
import { EmptyState } from '../components/states/EmptyState.js';
import { Badge, type BadgeVariant } from '../components/ui/Badge.js';

const STATUS_REFERENCE: Array<{ status: string; variant: BadgeVariant; note: string }> = [
  { status: 'IN_PROGRESS', variant: 'info', note: 'Fewer items observed than declared; still recent.' },
  { status: 'INCOMPLETE', variant: 'warning', note: 'Fewer items observed than declared; window elapsed.' },
  { status: 'COMPLETE', variant: 'success', note: 'Every declared item observed once; outcome is final.' },
  { status: 'INTEGRITY_ERROR', variant: 'danger', note: 'A consistency issue was detected; no normal result.' },
];

/**
 * Placeholder for the derived batch-result view. The live lookup
 * (GET /v1/producers/{producerId}/batches/{batchId}) and the status/outcome
 * presentation are M4.
 */
export function BatchesRoute() {
  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title="Batches"
        description="Derived bulk-operation results. Read-only."
        badge={
          <span className="rounded border border-border bg-card px-2 py-1 text-[11px] text-muted-foreground">
            Placeholder · M4
          </span>
        }
      />

      <EmptyState
        title="Batch lookup arrives in M4"
        description="Batch results are derived at request time from stored events and attributed ingestion rejections. This route will resolve a producer and batch identifier and show status plus overall outcome."
      />

      <div className="mt-4 rounded-lg border border-border bg-card p-4">
        <h2 className="text-sm font-semibold text-foreground">Status vocabulary</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Overall outcome (SUCCESS / PARTIAL / FAILURE) is only defined for
          COMPLETE batches.
        </p>
        <ul className="mt-3 space-y-2">
          {STATUS_REFERENCE.map((entry) => (
            <li key={entry.status} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={entry.variant}>{entry.status}</Badge>
              <span className="text-muted-foreground">{entry.note}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
