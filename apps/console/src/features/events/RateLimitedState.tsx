import { useEffect, useState } from 'react';
import type { RateLimitedError } from '../../api/errors.js';
import { Button } from '../../components/ui/Button.js';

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
      className="flex flex-col items-center justify-center gap-3 rounded-lg border border-warning/40 bg-warning/10 px-6 py-16 text-center"
    >
      <h2 className="text-base font-semibold text-foreground">
        Too many audit requests
      </h2>
      <p className="max-w-md text-sm text-muted-foreground">
        {seconds === null
          ? 'The audit API is rate limiting this browser. Wait a moment, then retry.'
          : remaining > 0
            ? `The audit API asked this browser to wait. You can retry in ${String(remaining)} seconds.`
            : 'The requested retry window has elapsed. You can retry now.'}
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        disabled={seconds !== null && remaining > 0}
      >
        Try again
      </Button>
    </div>
  );
}
