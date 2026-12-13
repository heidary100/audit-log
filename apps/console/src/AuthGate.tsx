import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.js';
import { authFailureMessage } from './auth/failure-copy.js';
import { AppShell } from './components/layout/AppShell.js';
import { LanguageSwitcher } from './components/LanguageSwitcher.js';
import { ErrorState } from './components/states/ErrorState.js';
import { LoadingState } from './components/states/LoadingState.js';
import { useTranslation } from './i18n/LanguageContext.js';
import { BatchesRoute } from './routes/BatchesRoute.js';
import { EventDetailRoute } from './routes/EventDetailRoute.js';
import { EventListRoute } from './routes/EventListRoute.js';
import { NotFoundRoute } from './routes/NotFoundRoute.js';
import { SignInScreen } from './routes/SignInScreen.js';

export function AuthGate() {
  const { status, error, dataEpoch } = useAuth();
  const { t } = useTranslation();

  if (status === 'initializing' || status === 'callback') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <LoadingState
          label={
            status === 'callback'
              ? t('authGate.callback')
              : t('authGate.connecting')
          }
        />
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-screen flex-col bg-background p-4">
        <div className="flex justify-end">
          <LanguageSwitcher />
        </div>
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-md">
            <ErrorState
              title={t('authGate.errorTitle')}
              message={
                error !== null
                  ? authFailureMessage(error, t)
                  : t('authGate.errorFallback')
              }
              onRetry={() => window.location.reload()}
            />
          </div>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return <SignInScreen />;
  }

  return (
    // Remount the whole authenticated route subtree whenever rendered audit
    // data must be discarded (`popstate` / `pageshow persisted`, session loss).
    // Keying by `dataEpoch` drops all route-local state synchronously before
    // the revalidated view renders, rather than waiting for an effect.
    <Routes key={dataEpoch}>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/events" replace />} />
        <Route path="events" element={<EventListRoute />} />
        <Route path="events/:eventId" element={<EventDetailRoute />} />
        <Route path="batches" element={<BatchesRoute />} />
        <Route path="batches/:producerId/:batchId" element={<BatchesRoute />} />
        <Route path="*" element={<NotFoundRoute />} />
      </Route>
    </Routes>
  );
}
