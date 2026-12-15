import type { ReactNode } from 'react';
import { cn } from '../../lib/utils.js';

export interface LtrTokenProps {
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * Isolates technical ASCII/LTR tokens (UUIDs, RFC 3339 UTC instants, JSON
 * Pointer paths, producer IDs) inside RTL Persian prose so separators are not
 * bidirectionally reordered.
 */
export function LtrToken({ children, className }: LtrTokenProps) {
  return (
    <span
      dir="ltr"
      className={cn('inline-block [unicode-bidi:isolate] font-mono', className)}
    >
      {children}
    </span>
  );
}
