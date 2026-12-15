import { useTranslation } from '../../i18n/LanguageContext.js';
import {
  BatchSkeleton,
  DetailSkeleton,
  TableSkeleton,
} from '../ui/Skeleton.js';

export type LoadingVariant = 'spinner' | 'table' | 'detail' | 'batch';

export interface LoadingStateProps {
  readonly label?: string;
  readonly variant?: LoadingVariant;
}

export function LoadingState({
  label,
  variant = 'spinner',
}: LoadingStateProps) {
  const { t } = useTranslation();
  const message = label ?? t('common.loading');

  if (variant !== 'spinner') {
    return (
      <div role="status" aria-live="polite" className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <span
            aria-hidden="true"
            className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary motion-reduce:animate-none"
          />
          <span>{message}</span>
        </div>
        {variant === 'table' ? <TableSkeleton /> : null}
        {variant === 'detail' ? <DetailSkeleton /> : null}
        {variant === 'batch' ? <BatchSkeleton /> : null}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card py-16 text-muted-foreground"
    >
      <span
        aria-hidden="true"
        className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary motion-reduce:animate-none"
      />
      <span className="text-sm">{message}</span>
    </div>
  );
}
