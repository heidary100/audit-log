import { useTranslation } from '../../i18n/LanguageContext.js';
import { AlertIcon } from '../icons.js';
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
      className="flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-card px-6 py-16 text-center"
    >
      <span className="text-destructive" aria-hidden="true">
        <AlertIcon width={28} height={28} />
      </span>
      <h2 className="text-base font-semibold text-foreground">
        {title ?? t('state.errorTitle')}
      </h2>
      {message !== undefined ? (
        <p className="max-w-md text-sm text-muted-foreground">{message}</p>
      ) : null}
      {onRetry !== undefined ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-1">
          {t('common.tryAgain')}
        </Button>
      ) : null}
    </div>
  );
}
