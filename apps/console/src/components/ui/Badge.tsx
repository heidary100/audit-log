import type { ReactNode } from 'react';
import { cn } from '../../lib/utils.js';

export type BadgeVariant = 'neutral' | 'success' | 'danger' | 'warning' | 'info';

const VARIANTS: Record<BadgeVariant, string> = {
  neutral: 'border-border bg-muted text-muted-foreground',
  success: 'border-success/30 bg-success/10 text-success',
  danger: 'border-destructive/30 bg-destructive/10 text-destructive',
  warning: 'border-warning/40 bg-warning/10 text-warning',
  info: 'border-primary/30 bg-primary/10 text-primary',
};

export interface BadgeProps {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
}

export function Badge({ variant = 'neutral', children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none',
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
