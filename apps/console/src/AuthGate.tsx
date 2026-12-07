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
  const { status, error } = useAuth();

  if (status === 'initializing') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <LoadingState label="Connecting to identity provider…" />
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="w-full max-w-md">
          <ErrorState
            title="Authentication unavailable"
            message={error ?? 'The identity provider could not be reached.'}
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
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/events" replace />} />
        <Route path="events" element={<EventListRoute />} />
        <Route path="events/:eventId" element={<EventDetailRoute />} />
        <Route path="batches" element={<BatchesRoute />} />
        <Route path="*" element={<NotFoundRoute />} />
      </Route>
    </Routes>
  );
}
