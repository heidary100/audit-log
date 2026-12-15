import { Badge } from '../../components/ui/Badge.js';
import { useTranslation } from '../../i18n/LanguageContext.js';

export type JsonExpandMode = 'default' | 'all' | 'none';

export interface JsonViewerProps {
  /** JSON-safe value returned by the API. */
  readonly value: unknown;
  /** Optional label used for an object/array summary. */
  readonly label?: string;
  /** Nesting depth; the first level starts expanded in `default` mode. */
  readonly depth?: number;
  /** Controls disclosure expansion across nested nodes. */
  readonly expandMode?: JsonExpandMode;
}

function Primitive({ value }: { value: unknown }) {
  const { t } = useTranslation();

  if (typeof value === 'string') {
    return value === '[REDACTED]' ? (
      <span className="inline-flex items-center gap-1.5">
        <Badge variant="warning">{t('common.masked')}</Badge>
        <span className="font-mono text-xs text-warning">[REDACTED]</span>
      </span>
    ) : (
      <span className="whitespace-pre-wrap break-words font-mono text-xs text-success dark:text-success">
        {value}
      </span>
    );
  }
  if (typeof value === 'number') {
    return (
      <span className="font-mono text-xs text-primary tabular-nums">
        {String(value)}
      </span>
    );
  }
  if (typeof value === 'boolean') {
    return (
      <span className="font-mono text-xs font-medium text-info">
        {String(value)}
      </span>
    );
  }
  if (value === null) {
    return (
      <span className="font-mono text-xs italic text-muted-foreground">
        null
      </span>
    );
  }
  return (
    <span className="text-xs text-muted-foreground">
      {t('json.unavailable')}
    </span>
  );
}

function summary(
  label: string | undefined,
  fallback: string,
  count: number,
  singular: string,
  plural: string,
): string {
  return `${label ?? fallback} (${String(count)} ${count === 1 ? singular : plural})`;
}

function isOpenForMode(depth: number, expandMode: JsonExpandMode): boolean {
  if (expandMode === 'all') return true;
  if (expandMode === 'none') return false;
  return depth < 1;
}

/**
 * Safe, recursive, syntax-colored JSON viewer. Values are plain React text
 * nodes; object keys and string values are never interpreted as HTML.
 */
export function JsonViewer({
  value,
  label,
  depth = 0,
  expandMode = 'default',
}: JsonViewerProps) {
  const { t } = useTranslation();
  const open = isOpenForMode(depth, expandMode);

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="font-mono text-xs text-muted-foreground">[]</span>;
    }
    return (
      <details open={open} className="min-w-0">
        <summary className="cursor-pointer font-mono text-xs text-muted-foreground hover:text-foreground">
          {summary(
            label,
            t('json.array'),
            value.length,
            t('json.itemSingular'),
            t('json.itemPlural'),
          )}
        </summary>
        <ol className="mt-1 space-y-1 border-s border-border ps-3">
          {value.map((item, index) => (
            <li key={index} className="min-w-0">
              <span className="me-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                {index}:
              </span>
              <JsonViewer
                value={item}
                depth={depth + 1}
                expandMode={expandMode}
              />
            </li>
          ))}
        </ol>
      </details>
    );
  }

  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) {
      return <span className="font-mono text-xs text-muted-foreground">{'{}'}</span>;
    }
    return (
      <details open={open} className="min-w-0">
        <summary className="cursor-pointer font-mono text-xs text-muted-foreground hover:text-foreground">
          {summary(
            label,
            t('json.object'),
            entries.length,
            t('json.fieldSingular'),
            t('json.fieldPlural'),
          )}
        </summary>
        <dl className="mt-1.5 space-y-1 border-s border-border ps-3">
          {entries.map(([key, item]) => (
            <div key={key} className="min-w-0">
              <dt className="break-words font-mono text-[11px] font-medium text-foreground/85">
                {key}
              </dt>
              <dd className="min-w-0 ps-2.5">
                <JsonViewer
                  value={item}
                  depth={depth + 1}
                  expandMode={expandMode}
                />
              </dd>
            </div>
          ))}
        </dl>
      </details>
    );
  }

  return <Primitive value={value} />;
}
