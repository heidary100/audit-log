import { AlertCircle, AlertTriangle, Info, LogIn, ShieldCheck } from 'lucide-react';
import { useAuth, type AuthNoticeKind } from '../auth/AuthContext.js';
import { authFailureMessage } from '../auth/failure-copy.js';
import { LogoMark } from '../components/icons.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { Button } from '../components/ui/Button.js';
import type { TranslationKey } from '../i18n/dictionaries/en.js';
import { useTranslation } from '../i18n/LanguageContext.js';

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
    <div className="ledger-backdrop flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-md sm:p-8">
        <div className="mb-6 flex items-center justify-between gap-2 border-b border-border/80 pb-4">
          <div className="flex min-w-0 items-center gap-2.5 text-primary">
            <LogoMark className="shrink-0" />
            <div className="min-w-0">
              <span className="block truncate text-sm font-bold text-foreground">
                {t('brand.name')}
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {t('header.subtitle')}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-foreground">
          <ShieldCheck width={13} height={13} aria-hidden="true" />
          <span>{t('signIn.securityNote')}</span>
        </div>

        <h1 className="mt-4 text-xl font-bold tracking-tight text-foreground">
          {t('signIn.title')}
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          {isDevelopmentBypass
            ? t('signIn.devDescription')
            : t('signIn.description')}
        </p>

        {error !== null ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs leading-relaxed text-destructive"
          >
            <AlertCircle width={15} height={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{authFailureMessage(error, t)}</span>
          </div>
        ) : null}

        {noticeCopy.length > 0 ? (
          <div
            role="status"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-border bg-surface-elevated px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground"
          >
            <Info width={15} height={15} className="mt-0.5 shrink-0 text-info" aria-hidden="true" />
            <span>{noticeCopy}</span>
          </div>
        ) : null}

        {isDevelopmentBypass ? (
          <div
            role="note"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/12 px-3.5 py-2.5 text-xs leading-relaxed text-warning"
          >
            <AlertTriangle width={15} height={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{t('signIn.bypassNote')}</span>
          </div>
        ) : null}

        <Button className="mt-6 h-10 w-full" onClick={login}>
          <LogIn width={16} height={16} aria-hidden="true" />
          <span>
            {isDevelopmentBypass ? t('signIn.devSubmit') : t('signIn.submit')}
          </span>
        </Button>
      </div>
    </div>
  );
}
