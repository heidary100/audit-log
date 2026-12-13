import { useAuth, type AuthNoticeKind } from '../auth/AuthContext.js';
import { authFailureMessage } from '../auth/failure-copy.js';
import { LogoMark } from '../components/icons.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { Button } from '../components/ui/Button.js';
import { useTranslation } from '../i18n/LanguageContext.js';
import type { TranslationKey } from '../i18n/dictionaries/en.js';

const NOTICE_KEYS: Record<AuthNoticeKind, TranslationKey | null> = {
  'callback-rejected': 'signIn.notice.callbackRejected',
  'callback-failed': 'signIn.notice.callbackFailed',
  'session-expired': 'signIn.notice.sessionExpired',
  'silent-check-timeout': 'signIn.notice.silentCheckTimeout',
  'logout-state-rejected': 'signIn.notice.logoutStateRejected',
  'storage-unavailable': 'signIn.notice.storageUnavailable',
  'signed-out': 'signIn.notice.signedOut',
  'development-bypass': null,
};

export function SignInScreen() {
  const { login, isDevelopmentBypass, notice, error } = useAuth();
  const { t } = useTranslation();
  const noticeKey = notice === null ? null : NOTICE_KEYS[notice];
  const noticeCopy = noticeKey === null ? '' : t(noticeKey);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-2 text-primary">
          <div className="flex items-center gap-2">
            <LogoMark />
            <span className="text-sm font-semibold text-foreground">
              {t('brand.name')}
            </span>
          </div>
          <LanguageSwitcher />
        </div>

        <h1 className="text-lg font-semibold text-foreground">
          {t('signIn.title')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {isDevelopmentBypass
            ? t('signIn.devDescription')
            : t('signIn.description')}
        </p>

        {error !== null ? (
          <p
            role="alert"
            className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {authFailureMessage(error, t)}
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
            {t('signIn.bypassNote')}
          </p>
        ) : null}

        <Button className="mt-5 w-full" onClick={login}>
          {isDevelopmentBypass ? t('signIn.devSubmit') : t('signIn.submit')}
        </Button>
      </div>
    </div>
  );
}
