import { LogOut, RotateCcw, ShieldAlert } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { Button } from '../ui/Button.js';

export interface UnauthorizedStateProps {
  title?: string;
  description?: string;
  onRetry?: () => void;
  onSignOut?: () => void;
}

/**
 * Authorization-denied (HTTP 403) state. Distinct from a 401 sign-in prompt:
 * the caller is authenticated but lacks the audit-read role.
 */
export function UnauthorizedState({
  title,
  description,
  onRetry,
  onSignOut,
}: UnauthorizedStateProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-warning/35 bg-card px-6 py-14 text-center shadow-2xs">
      <span
        className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-warning/35 bg-warning/12 text-warning"
        aria-hidden="true"
      >
        <ShieldAlert width={24} height={24} />
      </span>
      <h2 className="text-base font-semibold text-foreground">
        {title ?? t('state.unauthorizedTitle')}
      </h2>
      <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
        {description ?? t('state.unauthorizedDescription')}
      </p>
      {onRetry !== undefined || onSignOut !== undefined ? (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {onRetry !== undefined ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              <RotateCcw width={14} height={14} aria-hidden="true" />
              <span>{t('common.tryAgain')}</span>
            </Button>
          ) : null}
          {onSignOut !== undefined ? (
            <Button variant="ghost" size="sm" onClick={onSignOut}>
              <LogOut width={14} height={14} aria-hidden="true" />
              <span>{t('common.signOut')}</span>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
