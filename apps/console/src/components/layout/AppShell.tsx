import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { Header } from './Header.js';
import { Sidebar } from './Sidebar.js';

export function AppShell() {
  const { t } = useTranslation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!mobileNavOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen]);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-3.5 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-md"
      >
        {t('nav.skipToContent')}
      </a>
      <Header
        mobileNavOpen={mobileNavOpen}
        onToggleMobileNav={() => setMobileNavOpen((current) => !current)}
      />
      <div className="flex min-w-0 flex-1 flex-col md:flex-row">
        <Sidebar
          mobileOpen={mobileNavOpen}
          onClose={() => setMobileNavOpen(false)}
        />
        <main
          id="main-content"
          className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-10"
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
