import { Outlet } from 'react-router-dom';
import { useTranslation } from '../../i18n/LanguageContext.js';
import { Header } from './Header.js';
import { Sidebar } from './Sidebar.js';

export function AppShell() {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-3 focus:z-20 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:text-primary-foreground"
      >
        {t('nav.skipToContent')}
      </a>
      <Header />
      <div className="flex flex-1 flex-col md:flex-row">
        <Sidebar />
        <main
          id="main-content"
          className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8"
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
