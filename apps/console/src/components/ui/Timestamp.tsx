import { formatTimestamp } from '../../lib/timestamps.js';

export interface TimestampProps {
  readonly value: unknown;
  /** IANA timezone used for the readable value. */
  readonly timeZone: string;
}

/**
 * Human-readable timestamp with the exact stored value preserved next to it.
 * Absent, explicit-null and unexpected values stay distinct.
 */
export function Timestamp({ value, timeZone }: TimestampProps) {
  if (value === undefined) {
    return <span className="text-muted-foreground">Not recorded</span>;
  }
  if (value === null) {
    return <span className="text-muted-foreground">Explicitly null</span>;
  }
  if (typeof value !== 'string') {
    return <span className="text-muted-foreground">Unexpected value</span>;
  }
  return (
    <span>
      <time dateTime={value} title={value}>
        {formatTimestamp(value, timeZone)}
      </time>{' '}
      <span className="break-all font-mono text-[11px] text-muted-foreground">
        {value}
      </span>
    </span>
  );
}
