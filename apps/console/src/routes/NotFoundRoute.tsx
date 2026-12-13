import { Link } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader.js';
import { EmptyState } from '../components/states/EmptyState.js';
import { useTranslation } from '../i18n/LanguageContext.js';

export function NotFoundRoute() {
  const { t } = useTranslation();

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
            className="text-sm font-medium text-primary underline-offset-2 hover:underline"
          >
            {t('notFound.link')}
          </Link>
        }
      />
    </section>
  );
}
