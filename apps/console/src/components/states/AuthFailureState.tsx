import { ErrorState } from './ErrorState.js';
import { UnauthorizedState } from './UnauthorizedState.js';

export interface AuthFailureStateProps {
  readonly isDevelopmentBypass: boolean;
  readonly onSignIn: () => void;
  readonly onSignOut?: (() => void) | undefined;
}

/**
 * Shared 401 outcome. A development bypass has no bearer token at all, so it
 * must not bounce the user through an automatic sign-in loop; a real session
 * failure offers a fresh sign-in.
 */
export function AuthFailureState({
  isDevelopmentBypass,
  onSignIn,
  onSignOut,
}: AuthFailureStateProps) {
  if (isDevelopmentBypass) {
    return (
      <UnauthorizedState
        title="Development bypass has no bearer token"
        description="Keycloak authentication is disabled for this development build, so no access token can be sent to the audit API. The API remains authoritative; this is not production authentication. Disable the development bypass and sign in, or use a development API that accepts no bearer token."
        {...(onSignOut !== undefined ? { onSignOut } : {})}
      />
    );
  }
  return (
    <ErrorState
      title="Sign in again"
      message="Your audit session has ended. Sign in again to continue."
      onRetry={onSignIn}
    />
  );
}
