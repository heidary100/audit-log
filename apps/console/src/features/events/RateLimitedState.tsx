import { Clock, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RateLimitedError } from '../../api/errors.js';
import { Button } from '../../components/ui/Button.js';
import { useTranslation } from '../../i18n/LanguageContext.js';

export interface RateLimitedStateProps {
  readonly error: RateLimitedError;
  readonly onRetry: () => void;
}

/** The UI never exposes an unbounded retry timer or an absurd server value. */
export const RATE_LIMIT_DISPLAY_CAP_SECONDS = 60;

/**
 * Rate-limited presentation. A valid `Retry-After` is shown as a bounded
 * countdown; absent/invalid headers offer a manual retry with no invented
 * countdown.
 */
export function RateLimitedState({ error, onRetry }: RateLimitedStateProps) {
  const { t } = useTranslation();
  const seconds =
    error.retryAfterSeconds === null
      ? null
      : Math.min(
          RATE_LIMIT_DISPLAY_CAP_SECONDS,
          Math.max(0, error.retryAfterSeconds),
        );
  const [remaining, setRemaining] = useState(seconds ?? 0);

  useEffect(() => {
    if (seconds === null || remaining <= 0) return;
    const timer = window.setTimeout(() => {
      setRemaining((value) => Math.max(0, value - 1));
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [remaining, seconds]);

  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-6 py-14 text-center"
    >
      <span
        className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-warning/40 bg-card text-warning"
        aria-hidden="true"
      >
        <Clock width={24} height={24} />
      </span>
      <h2 className="text-base font-semibold text-foreground">
        {t('rateLimit.title')}
      </h2>
      <p className="max-w-md text-sm leading-relaxed text-muted-foreground tabular-nums">
        {seconds === null
          ? t('rateLimit.waitUnknown')
          : remaining > 0
            ? t('rateLimit.waitSeconds', { seconds: remaining })
            : t('rateLimit.elapsed')}
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        disabled={seconds !== null && remaining > 0}
      >
        <RotateCcw width={14} height={14} aria-hidden="true" />
        <span>{t('common.tryAgain')}</span>
      </Button>
    </div>
  );
}
