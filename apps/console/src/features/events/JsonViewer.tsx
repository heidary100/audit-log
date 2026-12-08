import { Badge } from '../../components/ui/Badge.js';

export interface JsonViewerProps {
  /** JSON-safe value returned by the API. */
  readonly value: unknown;
  /** Optional label used for an object/array summary. */
  readonly label?: string;
  /** Nesting depth; the first level starts expanded. */
  readonly depth?: number;
}

function Primitive({ value }: { value: unknown }) {
  if (typeof value === 'string') {
    return value === '[REDACTED]' ? (
      <span className="inline-flex items-center gap-1">
        <Badge variant="warning">masked</Badge>
        <span className="font-mono text-xs text-muted-foreground">[REDACTED]</span>
      </span>
    ) : (
      <span className="whitespace-pre-wrap break-words font-mono text-xs text-foreground">
        {value}
      </span>
    );
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return (
      <span className="font-mono text-xs text-foreground">{String(value)}</span>
    );
  }
  if (value === null) {
    return (
      <span className="font-mono text-xs text-muted-foreground">null</span>
    );
  }
  return (
    <span className="text-xs text-muted-foreground">
      Value can no longer be displayed.
    </span>
  );
}

function summary(label: string | undefined, fallback: string, count: number, noun: string): string {
  return `${label ?? fallback} (${String(count)} ${noun}${count === 1 ? '' : 's'})`;
}

/**
 * Safe, recursive JSON viewer. Values are plain React text nodes; object keys
 * and string values are never interpreted as HTML. Nested objects/arrays use
 * native disclosure elements and the caller constrains the scroll area.
 */
export function JsonViewer({ value, label, depth = 0 }: JsonViewerProps) {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="font-mono text-xs text-muted-foreground">[]</span>;
    }
    return (
      <details open={depth < 1} className="min-w-0">
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {summary(label, 'Array', value.length, 'item')}
        </summary>
        <ol className="mt-1 space-y-1 border-l border-border pl-3">
          {value.map((item, index) => (
            <li key={index} className="min-w-0">
              <span className="mr-1 font-mono text-[11px] text-muted-foreground">
                {index}:
              </span>
              <JsonViewer value={item} depth={depth + 1} />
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
      <details open={depth < 1} className="min-w-0">
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {summary(label, 'Object', entries.length, 'field')}
        </summary>
        <dl className="mt-1 space-y-1 border-l border-border pl-3">
          {entries.map(([key, item]) => (
            <div key={key} className="min-w-0">
              <dt className="break-words font-mono text-[11px] text-muted-foreground">
                {key}
              </dt>
              <dd className="min-w-0 pl-2">
                <JsonViewer value={item} depth={depth + 1} />
              </dd>
            </div>
          ))}
        </dl>
      </details>
    );
  }

  return <Primitive value={value} />;
}
