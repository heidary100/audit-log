import { ShieldIcon } from '../icons.js';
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
  title = 'Access denied',
  description = 'You are signed in, but your account does not have the audit-read permission required to view this resource. Contact an administrator if you believe you should have access.',
  onRetry,
  onSignOut,
}: UnauthorizedStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-card px-6 py-16 text-center">
      <span className="text-warning" aria-hidden="true">
        <ShieldIcon width={28} height={28} />
      </span>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      {onRetry !== undefined || onSignOut !== undefined ? (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {onRetry !== undefined ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
          {onSignOut !== undefined ? (
            <Button variant="ghost" size="sm" onClick={onSignOut}>
              Sign out
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
