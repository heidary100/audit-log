import { AlertTriangle, RotateCcw } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { Button } from '../ui/Button.js';

export interface ErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
}

export function ErrorState({ title, message, onRetry }: ErrorStateProps) {
  const { t } = useTranslation();

  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive/30 bg-card px-6 py-14 text-center shadow-2xs"
    >
      <span
        className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-destructive/30 bg-destructive/10 text-destructive"
        aria-hidden="true"
      >
        <AlertTriangle width={24} height={24} />
      </span>
      <h2 className="text-base font-semibold text-foreground">
        {title ?? t('state.errorTitle')}
      </h2>
      {message !== undefined ? (
        <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
          {message}
        </p>
      ) : null}
      {onRetry !== undefined ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-1">
          <RotateCcw width={14} height={14} aria-hidden="true" />
          <span>{t('common.tryAgain')}</span>
        </Button>
      ) : null}
    </div>
  );
}
