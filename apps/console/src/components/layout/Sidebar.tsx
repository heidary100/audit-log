import { NavLink } from 'react-router-dom';
import { cn } from '../../lib/utils.js';
import { LayersIcon, ListIcon } from '../icons.js';

const ITEMS = [
  { to: '/events', label: 'Audit Events', Icon: ListIcon },
  { to: '/batches', label: 'Batches', Icon: LayersIcon },
] as const;

export function Sidebar() {
  return (
    <nav
      aria-label="Primary"
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-card px-3 py-2 md:w-56 md:flex-col md:overflow-visible md:border-b-0 md:border-r md:px-3 md:py-4"
    >
      {ITEMS.map(({ to, label, Icon }) => (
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
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
