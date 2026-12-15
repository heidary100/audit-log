import { CheckCircle2, HelpCircle, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { StoredEvent } from '../../api/types.js';
import { Badge, type BadgeVariant } from '../../components/ui/Badge.js';
import { CopyButton } from '../../components/ui/CopyButton.js';
import { LtrToken } from '../../components/ui/LtrToken.js';
import { Timestamp } from '../../components/ui/Timestamp.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { localTimeZone } from '../../lib/timestamps.js';

const OUTCOME_VARIANTS: Record<string, BadgeVariant> = {
  SUCCESS: 'success',
  FAILURE: 'danger',
};

function outcomeVariant(outcome: string): BadgeVariant {
  return OUTCOME_VARIANTS[outcome] ?? 'neutral';
}

function OutcomeIcon({ outcome }: { readonly outcome: string }) {
  if (outcome === 'SUCCESS') {
    return <CheckCircle2 width={12} height={12} aria-hidden="true" />;
  }
  if (outcome === 'FAILURE') {
    return <XCircle width={12} height={12} aria-hidden="true" />;
  }
  return <HelpCircle width={12} height={12} aria-hidden="true" />;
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

export interface EventTableProps {
  readonly items: readonly StoredEvent[];
  readonly timeZone?: string;
}

/** Semantic, read-only audit event table. */
export function EventTable({ items, timeZone }: EventTableProps) {
  const { t } = useTranslation();
  const zone = timeZone ?? localTimeZone();

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
      <table className="w-full border-collapse text-start text-sm">
        <caption className="sr-only">{t('table.caption')}</caption>
        <thead>
          <tr className="border-b border-border bg-surface-elevated text-[11px] font-semibold text-muted-foreground ltr:uppercase ltr:tracking-wide">
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.occurred')}
            </th>
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.category')}
            </th>
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.action')}
            </th>
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.outcome')}
            </th>
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.actorType')}
            </th>
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.actorId')}
            </th>
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.entity')}
            </th>
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.source')}
            </th>
            <th scope="col" className="px-3.5 py-2.5 text-start">
              {t('table.eventId')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70">
          {items.map((stored) => (
            <tr
              key={stored.event.eventId}
              className="transition-colors hover:bg-surface-elevated/80"
            >
              <td className="px-3.5 py-2.5">
                <Timestamp
                  value={stored.event.occurredAt}
                  timeZone={zone}
                  compact
                />
              </td>
              <td className="px-3.5 py-2.5">
                <LtrToken className="text-xs font-medium text-foreground">
                  {stored.event.category}
                </LtrToken>
              </td>
              <td className="px-3.5 py-2.5">
                <LtrToken className="text-xs text-foreground">
                  {stored.event.action}
                </LtrToken>
              </td>
              <td className="px-3.5 py-2.5">
                <Badge variant={outcomeVariant(stored.event.outcome)}>
                  <OutcomeIcon outcome={stored.event.outcome} />
                  <span>{stored.event.outcome}</span>
                </Badge>
              </td>
              <td className="px-3.5 py-2.5 text-xs text-foreground">
                {actorType(stored)}
              </td>
              <td className="max-w-[12rem] truncate px-3.5 py-2.5">
                <LtrToken className="text-xs text-muted-foreground">
                  {actorId(stored)}
                </LtrToken>
              </td>
              <td className="max-w-[14rem] truncate px-3.5 py-2.5 text-xs text-muted-foreground">
                <LtrToken className="text-xs text-muted-foreground">
                  {entityLabel(stored)}
                </LtrToken>
              </td>
              <td className="whitespace-nowrap px-3.5 py-2.5">
                <LtrToken className="text-xs text-muted-foreground">
                  {sourceLabel(stored)}
                </LtrToken>
              </td>
              <td className="px-3.5 py-2.5">
                <div className="inline-flex items-center gap-1">
                  <Link
                    to={`/events/${encodeURIComponent(stored.event.eventId)}`}
                    dir="ltr"
                    className="inline-block [unicode-bidi:isolate] font-mono text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {stored.event.eventId}
                  </Link>
                  <CopyButton
                    value={stored.event.eventId}
                    label={t('common.copy', { label: t('table.eventId') })}
                    copiedLabel={t('common.copied', {
                      label: t('table.eventId'),
                    })}
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
