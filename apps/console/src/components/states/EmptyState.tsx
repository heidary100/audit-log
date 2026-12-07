import type { ReactNode } from 'react';
import { InboxIcon } from '../icons.js';

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-card px-6 py-16 text-center">
      <span className="text-muted-foreground" aria-hidden="true">
        <InboxIcon width={28} height={28} />
      </span>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {description !== undefined ? (
        <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      ) : null}
      {action !== undefined ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
