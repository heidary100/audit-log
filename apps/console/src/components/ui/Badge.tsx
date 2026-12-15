import type { ReactNode } from 'react';
import { cn } from '../../lib/utils.js';

export type BadgeVariant = 'neutral' | 'success' | 'danger' | 'warning' | 'info';

const VARIANTS: Record<BadgeVariant, string> = {
  neutral: 'border-border bg-muted text-muted-foreground',
  success: 'border-success/35 bg-success/12 text-success',
  danger: 'border-destructive/35 bg-destructive/12 text-destructive',
  warning: 'border-warning/40 bg-warning/12 text-warning',
  info: 'border-info/35 bg-info/12 text-info',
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
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium leading-none',
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
