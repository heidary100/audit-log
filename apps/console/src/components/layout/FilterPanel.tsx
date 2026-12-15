import { SlidersHorizontal } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { Button } from '../ui/Button.js';

export interface FilterPanelProps {
  readonly isDesktop: boolean;
  readonly children: ReactNode;
}

/**
 * Filter disclosure for narrow viewports. Desktop keeps the filters inline;
 * narrow screens expose a button, move focus into the panel on open, close on
 * Escape and return focus to the trigger.
 */
export function FilterPanel({ isDesktop, children }: FilterPanelProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerId = useId();
  const panelId = useId();

  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  if (isDesktop) {
    return <>{children}</>;
  }

  return (
    <div className="mb-4">
      <Button
        id={triggerId}
        type="button"
        variant="outline"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <SlidersHorizontal width={14} height={14} aria-hidden="true" />
        <span>{t('filters.open')}</span>
      </Button>
      <div
        id={panelId}
        ref={panelRef}
        tabIndex={-1}
        hidden={!open}
        aria-label={t('filters.panelLabel')}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setOpen(false);
            document.getElementById(triggerId)?.focus();
          }
        }}
        className="mt-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {children}
      </div>
    </div>
  );
}
