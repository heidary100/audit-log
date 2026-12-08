import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { AuthProvider } from './auth/AuthContext.js';
import { bootstrapAuthTransaction } from './auth/bootstrap.js';
import { createBrowserAuthStorage } from './auth/storage.js';
import { ThemeProvider } from './theme/ThemeContext.js';
import './index.css';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('Root element #root was not found in index.html');
}

/**
 * Pre-init guard: the post-logout `?state=` return is validated and removed
 * with a replace navigation before React, the router or Keycloak can observe
 * it. The `/auth/callback` replay marker is consumed by the auth controller
 * before initialization.
 */
const bootstrap = bootstrapAuthTransaction({
  location: window.location,
  history: window.history,
  storage: createBrowserAuthStorage(),
  now: Date.now(),
});

createRoot(container).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider bootstrap={bootstrap}>
        <App />
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
);
