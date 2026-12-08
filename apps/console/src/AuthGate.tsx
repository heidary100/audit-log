import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.js';
import { AppShell } from './components/layout/AppShell.js';
import { ErrorState } from './components/states/ErrorState.js';
import { LoadingState } from './components/states/LoadingState.js';
import { BatchesRoute } from './routes/BatchesRoute.js';
import { EventDetailRoute } from './routes/EventDetailRoute.js';
import { EventListRoute } from './routes/EventListRoute.js';
import { NotFoundRoute } from './routes/NotFoundRoute.js';
import { SignInScreen } from './routes/SignInScreen.js';

export function AuthGate() {
  const { status, error, dataEpoch } = useAuth();

  if (status === 'initializing' || status === 'callback') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <LoadingState
          label={
            status === 'callback'
              ? 'Completing sign-in…'
              : 'Connecting to identity provider…'
          }
        />
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="w-full max-w-md">
          <ErrorState
            title="Authentication unavailable"
            message={
              error?.message ??
              'The identity provider could not be reached. Sign in again.'
            }
            onRetry={() => window.location.reload()}
          />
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
