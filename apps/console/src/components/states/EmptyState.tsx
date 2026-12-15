import { Inbox } from 'lucide-react';
import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border-strong/70 bg-card px-6 py-14 text-center">
      <span
        className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface-elevated text-muted-foreground"
        aria-hidden="true"
      >
        <Inbox width={24} height={24} />
      </span>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {description !== undefined ? (
        <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
          {description}
        </p>
      ) : null}
      {action !== undefined ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
