import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader.js';
import { EmptyState } from '../components/states/EmptyState.js';
import { useLanguage } from '../i18n/LanguageContext.js';

export function NotFoundRoute() {
  const { direction, t } = useLanguage();

  return (
    <section className="mx-auto max-w-2xl">
      <PageHeader
        title={t('notFound.title')}
        description={t('notFound.description')}
      />
      <EmptyState
        title={t('notFound.emptyTitle')}
        description={t('notFound.emptyDescription')}
        action={
          <Link
            to="/events"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong/60 bg-card px-3.5 py-2 text-xs font-medium text-foreground shadow-2xs transition-colors hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {direction === 'rtl' ? (
              <ArrowRight width={14} height={14} aria-hidden="true" />
            ) : (
              <ArrowLeft width={14} height={14} aria-hidden="true" />
            )}
            <span>{t('notFound.link')}</span>
          </Link>
        }
      />
    </section>
  );
}
