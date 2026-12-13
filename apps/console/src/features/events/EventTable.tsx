import { Link } from 'react-router-dom';
import type { StoredEvent } from '../../api/types.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { Badge, type BadgeVariant } from '../../components/ui/Badge.js';

const OUTCOME_VARIANTS: Record<string, BadgeVariant> = {
  SUCCESS: 'success',
  FAILURE: 'danger',
};

function outcomeVariant(outcome: string): BadgeVariant {
  return OUTCOME_VARIANTS[outcome] ?? 'neutral';
}

function actorType(event: StoredEvent): string {
  return event.event.actor?.type ?? '—';
}

function actorId(event: StoredEvent): string {
  return event.event.actor?.id ?? '—';
}

function entityLabel(event: StoredEvent): string {
  const entity = event.event.entity;
  if (entity === undefined || entity === null) return '—';
  return entity.id === null || entity.id === undefined
    ? entity.type
    : `${entity.type} · ${entity.id}`;
}

/**
 * Stored events are contract-validated at ingestion, but an older ad-hoc load
 * test left rows whose JSON payload lacks `source`. Render a row fallback
 * instead of letting one out-of-contract row crash the whole explorer.
 */
function sourceLabel(event: StoredEvent): string {
  const source: unknown = event.event.source;
  if (typeof source !== 'object' || source === null) return '—';
  const { product, environment } = source as {
    product?: unknown;
    environment?: unknown;
  };
  return typeof product === 'string' && typeof environment === 'string'
    ? `${product} / ${environment}`
    : '—';
}

/** Semantic, read-only audit event table. */
export function EventTable({ items }: { items: readonly StoredEvent[] }) {
  const { t } = useTranslation();

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full border-collapse text-start text-sm">
        <caption className="sr-only">{t('table.caption')}</caption>
        <thead>
          <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.occurred')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.category')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.action')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.outcome')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.actorType')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.actorId')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.entity')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.source')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('table.eventId')}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((stored) => (
            <tr
              key={stored.event.eventId}
              className="border-b border-border/60 last:border-b-0 hover:bg-muted/50"
            >
              <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-muted-foreground">
                {stored.event.occurredAt}
              </td>
              <td className="px-3 py-2">{stored.event.category}</td>
              <td className="px-3 py-2">{stored.event.action}</td>
              <td className="px-3 py-2">
                <Badge variant={outcomeVariant(stored.event.outcome)}>
                  {stored.event.outcome}
                </Badge>
              </td>
              <td className="px-3 py-2">{actorType(stored)}</td>
              <td className="max-w-[12rem] truncate px-3 py-2 font-mono text-xs text-muted-foreground">
                {actorId(stored)}
              </td>
              <td className="max-w-[14rem] truncate px-3 py-2 text-muted-foreground">
                {entityLabel(stored)}
              </td>
              <td className="px-3 py-2 text-xs text-muted-foreground">
                {sourceLabel(stored)}
              </td>
              <td className="px-3 py-2">
                <Link
                  to={`/events/${stored.event.eventId}`}
                  className="font-mono text-xs text-primary underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {stored.event.eventId}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
