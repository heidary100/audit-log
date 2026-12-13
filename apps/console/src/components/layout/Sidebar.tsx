import { NavLink } from 'react-router-dom';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { cn } from '../../lib/utils.js';
import { LayersIcon, ListIcon } from '../icons.js';

const ITEMS = [
  { to: '/events', labelKey: 'nav.events', Icon: ListIcon },
  { to: '/batches', labelKey: 'nav.batches', Icon: LayersIcon },
] as const;

export function Sidebar() {
  const { t } = useTranslation();

  return (
    <nav
      aria-label={t('nav.primary')}
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-card px-3 py-2 md:w-56 md:flex-col md:overflow-visible md:border-b-0 md:border-e md:px-3 md:py-4"
    >
      {ITEMS.map(({ to, labelKey, Icon }) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors',
              isActive
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )
          }
        >
          <Icon width={18} height={18} />
          <span>{t(labelKey)}</span>
        </NavLink>
      ))}
    </nav>
  );
}
