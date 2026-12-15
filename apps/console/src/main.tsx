import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { AuthProvider } from './auth/AuthContext.js';
import { bootstrapAuthTransaction } from './auth/bootstrap.js';
import { createBrowserAuthStorage } from './auth/storage.js';
import { LanguageProvider } from './i18n/LanguageContext.js';
import { redirectToCanonicalDevelopmentOrigin } from './lib/development-origin.js';
import { ThemeProvider } from './theme/ThemeContext.js';
import '@fontsource-variable/vazirmatn';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/jetbrains-mono';
import './index.css';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('Root element #root was not found in index.html');
}

/**
 * Development-only host guard: Keycloak registers only 127.0.0.1, while Vite
 * prints localhost. Redirect before auth initialization so the browser never
 * starts an OIDC transaction with an unregistered redirect URI. Production
 * builds and the canonical host continue normally.
 */
if (
  !redirectToCanonicalDevelopmentOrigin(
    window.location,
    import.meta.env.DEV === true,
  )
) {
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
      <LanguageProvider>
        <ThemeProvider>
          <AuthProvider bootstrap={bootstrap}>
            <App />
          </AuthProvider>
        </ThemeProvider>
      </LanguageProvider>
    </StrictMode>,
  );
}
