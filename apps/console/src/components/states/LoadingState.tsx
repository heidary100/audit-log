import { useTranslation } from '../../i18n/LanguageContext.js';

export interface LoadingStateProps {
  label?: string;
}

export function LoadingState({ label }: LoadingStateProps) {
  const { t } = useTranslation();

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center gap-3 py-16 text-muted-foreground"
    >
      <span
        aria-hidden="true"
        className="h-6 w-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary"
      />
      <span className="text-sm">{label ?? t('common.loading')}</span>
    </div>
  );
}
