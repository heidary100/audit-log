import { AlertTriangle, LogOut, Menu, UserCheck, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.js';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { LogoMark } from '../icons.js';
import { LanguageSwitcher } from '../LanguageSwitcher.js';
import { ThemeToggle } from '../ThemeToggle.js';
import { Button } from '../ui/Button.js';

export interface HeaderProps {
  readonly mobileNavOpen?: boolean;
  readonly onToggleMobileNav?: () => void;
}

export function Header({
  mobileNavOpen = false,
  onToggleMobileNav,
}: HeaderProps = {}) {
  const { user, isDevelopmentBypass, logout } = useAuth();
  const { t } = useTranslation();

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 backdrop-blur-xs sm:gap-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={onToggleMobileNav}
          aria-expanded={mobileNavOpen}
          aria-controls="primary-navigation"
          aria-label={
            mobileNavOpen ? t('common.menuClose') : t('common.menuOpen')
          }
          className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface-elevated text-foreground transition-colors hover:bg-accent md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {mobileNavOpen ? (
            <X width={16} height={16} aria-hidden="true" />
          ) : (
            <Menu width={16} height={16} aria-hidden="true" />
          )}
        </button>
        <span className="shrink-0 text-primary" aria-hidden="true">
          <LogoMark />
        </span>
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-sm font-bold tracking-tight text-foreground">
            {t('brand.name')}
          </span>
          <span className="hidden truncate text-[11px] text-muted-foreground sm:block">
            {t('header.subtitle')}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {isDevelopmentBypass ? (
          <span
            className="inline-flex max-w-[6.5rem] items-center gap-1 truncate rounded-full border border-warning/45 bg-warning/12 px-2 py-0.5 text-[10px] font-medium text-warning sm:max-w-none sm:gap-1.5 sm:px-2.5 sm:py-1 sm:text-[11px]"
            title={t('header.devAuthTitle')}
          >
            <AlertTriangle width={12} height={12} className="shrink-0" aria-hidden="true" />
            {t('header.devAuthDisabled')}
          </span>
        ) : null}

        {user !== null ? (
          <span className="hidden max-w-[12rem] items-center gap-1.5 rounded-full border border-border bg-surface-elevated px-2.5 py-1 text-xs font-medium text-foreground sm:inline-flex">
            <UserCheck width={13} height={13} className="shrink-0 text-primary" aria-hidden="true" />
            <span dir="ltr" className="truncate [unicode-bidi:isolate]">
              {user.username}
            </span>
          </span>
        ) : null}

        <LanguageSwitcher />
        <ThemeToggle />

        <Button
          variant="outline"
          size="sm"
          onClick={logout}
          aria-label={t('common.signOut')}
          title={t('common.signOut')}
        >
          <LogOut width={14} height={14} aria-hidden="true" />
          <span className="hidden sm:inline">{t('common.signOut')}</span>
        </Button>
      </div>
    </header>
  );
}
