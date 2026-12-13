import { useTranslation } from '../../i18n/LanguageContext.js';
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
  const { t } = useTranslation();

  if (isDevelopmentBypass) {
    return (
      <UnauthorizedState
        title={t('state.authDevTitle')}
        description={t('state.authDevDescription')}
        {...(onSignOut !== undefined ? { onSignOut } : {})}
      />
    );
  }
  return (
    <ErrorState
      title={t('state.sessionTitle')}
      message={t('state.sessionMessage')}
      onRetry={onSignIn}
    />
  );
}
