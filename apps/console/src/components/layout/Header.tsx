import { useAuth } from '../../auth/AuthContext.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { LogoMark } from '../icons.js';
import { LanguageSwitcher } from '../LanguageSwitcher.js';
import { ThemeToggle } from '../ThemeToggle.js';
import { Button } from '../ui/Button.js';

export function Header() {
  const { user, isDevelopmentBypass, logout } = useAuth();
  const { t } = useTranslation();

  return (
    <header className="sticky top-0 z-10 flex h-14 items-center justify-between gap-4 border-b border-border bg-card px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <span className="text-primary" aria-hidden="true">
          <LogoMark />
        </span>
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-sm font-semibold tracking-tight text-foreground">
            {t('brand.name')}
          </span>
          <span className="hidden truncate text-[11px] text-muted-foreground sm:block">
            {t('header.subtitle')}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {isDevelopmentBypass ? (
          <span
            className="inline-flex max-w-[7.5rem] items-center truncate rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning sm:max-w-none"
            title={t('header.devAuthTitle')}
          >
            {t('header.devAuthDisabled')}
          </span>
        ) : null}
        {user !== null ? (
          <span className="hidden max-w-[10rem] truncate text-xs text-muted-foreground sm:inline">
            {user.username}
          </span>
        ) : null}
        <LanguageSwitcher />
        <ThemeToggle />
        <Button variant="outline" size="sm" onClick={logout}>
          {t('common.signOut')}
        </Button>
      </div>
    </header>
  );
}
