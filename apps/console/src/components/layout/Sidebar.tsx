import { Layers, Lock, ScrollText } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { cn } from '../../lib/utils.js';

const ITEMS = [
  { to: '/events', labelKey: 'nav.events', Icon: ScrollText },
  { to: '/batches', labelKey: 'nav.batches', Icon: Layers },
] as const;

export interface SidebarProps {
  readonly mobileOpen?: boolean;
  readonly onClose?: () => void;
}

export function Sidebar({ mobileOpen = false, onClose }: SidebarProps = {}) {
  const { t } = useTranslation();

  return (
    <>
      {mobileOpen ? (
        <div
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 top-14 z-20 bg-background/70 backdrop-blur-xs md:hidden"
        />
      ) : null}
      <nav
        id="primary-navigation"
        aria-label={t('nav.primary')}
        className={cn(
          'flex-col justify-between border-e border-border bg-card md:flex md:w-64 md:shrink-0 md:border-e',
          mobileOpen
            ? 'fixed inset-y-0 start-0 top-14 z-30 flex w-64 shadow-xl md:static md:inset-auto md:top-auto md:z-auto md:shadow-none'
            : 'hidden',
        )}
      >
        <div className="flex flex-col gap-1 px-3.5 py-5">
          {ITEMS.map(({ to, labelKey, Icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={onClose}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-accent text-accent-foreground shadow-2xs ring-1 ring-primary/20'
                    : 'text-muted-foreground hover:bg-surface-elevated hover:text-foreground',
                )
              }
            >
              <Icon width={17} height={17} aria-hidden="true" />
              <span>{t(labelKey)}</span>
            </NavLink>
          ))}
        </div>

        <div className="border-t border-border/80 px-4 py-4">
          <div className="rounded-xl border border-border bg-surface-elevated p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <Lock
                width={14}
                height={14}
                className="shrink-0 text-primary"
                aria-hidden="true"
              />
              <span>{t('common.readOnlyLedger')}</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              {t('common.readOnlyDetail')}
            </p>
          </div>
        </div>
      </nav>
    </>
  );
}
