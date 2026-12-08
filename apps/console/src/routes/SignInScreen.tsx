import { useAuth, type AuthNoticeKind } from '../auth/AuthContext.js';
import { LogoMark } from '../components/icons.js';
import { Button } from '../components/ui/Button.js';

const NOTICE_COPY: Record<AuthNoticeKind, string> = {
  'callback-rejected':
    'Sign-in could not be verified: this sign-in request is missing, already used or expired. Start a new sign-in below.',
  'callback-failed':
    'Sign-in did not complete. Start a new sign-in below.',
  'session-expired': 'Your session has ended. Sign in again to continue.',
  'silent-check-timeout':
    'The identity provider did not answer the background sign-in check. Use the button below to sign in explicitly.',
  'logout-state-rejected':
    'Sign-out completed, but the return could not be verified. Sign in again to continue.',
  'storage-unavailable':
    'This browser cannot store the short-lived sign-in transaction. Allow site data for this origin and try again.',
  'signed-out': 'You have been signed out.',
  'development-bypass': '',
};

export function SignInScreen() {
  const { login, isDevelopmentBypass, notice, error } = useAuth();
  const noticeCopy = notice === null ? '' : NOTICE_COPY[notice];

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2 text-primary">
          <LogoMark />
          <span className="text-sm font-semibold text-foreground">
            Admin Audit Logging
          </span>
        </div>

        <h1 className="text-lg font-semibold text-foreground">Sign in</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {isDevelopmentBypass
            ? 'Development mode: Keycloak authentication is disabled. Continue as a synthetic development user.'
            : 'Use your organization account to access the read-only audit console.'}
        </p>

        {error !== null ? (
          <p
            role="alert"
            className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error.message}
          </p>
        ) : null}

        {noticeCopy.length > 0 ? (
          <p
            role="status"
            className="mt-3 rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground"
          >
            {noticeCopy}
          </p>
        ) : null}

        {isDevelopmentBypass ? (
          <p
            role="note"
            className="mt-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
          >
            Development-only bypass. This is not production authentication and
            must not be used outside local development.
          </p>
        ) : null}

        <Button className="mt-5 w-full" onClick={login}>
          {isDevelopmentBypass
            ? 'Continue as development user'
            : 'Sign in with Keycloak'}
        </Button>
      </div>
    </div>
  );
}
