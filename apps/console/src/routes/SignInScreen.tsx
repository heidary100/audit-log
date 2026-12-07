import { useAuth } from '../auth/AuthContext.js';
import { LogoMark } from '../components/icons.js';
import { Button } from '../components/ui/Button.js';

export function SignInScreen() {
  const { login, isDevelopmentBypass } = useAuth();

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
