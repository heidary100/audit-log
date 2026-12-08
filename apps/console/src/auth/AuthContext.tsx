/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ApiClient } from '../api/client.js';
import {
  AuthController,
  type AuthNoticeKind,
  type AuthSnapshot,
  type AuthStatus,
  type AuthUser,
  type KeycloakLike,
} from './AuthController.js';
import type { AuthBootstrap } from './bootstrap.js';
import type { AuthStorage } from './storage.js';

export type { AuthNoticeKind, AuthStatus, AuthUser };

export interface AuthContextValue extends AuthSnapshot {
  /** Typed API client bound to the in-memory token and 401 handling. */
  client: ApiClient;
  login: () => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  /** Development-only bypass for tests/tooling; ignored in production builds. */
  forceDevelopmentBypass?: boolean;
  /** Injectable Keycloak factory (fake-Keycloak tests). */
  createKeycloak?: () => KeycloakLike;
  /** Pre-computed pre-init bootstrap state (set by `main.tsx`). */
  bootstrap?: AuthBootstrap;
  /** Injectable session storage (tests). */
  storage?: AuthStorage;
  /** Fully constructed controller (component tests). */
  controller?: AuthController;
}

/**
 * Authentication provider.
 *
 * Owns one {@link AuthController} instance (single-flight across React 19
 * StrictMode double effects), subscribes the React tree to its sanitized
 * snapshot and wires bfcache/Back-Forward session revalidation. Tokens live
 * only in the adapter's memory; the provider never writes them anywhere.
 */
export function AuthProvider({
  children,
  forceDevelopmentBypass = false,
  createKeycloak,
  bootstrap,
  storage,
  controller,
}: AuthProviderProps) {
  const [auth] = useState<AuthController>(
    () =>
      controller ??
      new AuthController({
        forceDevelopmentBypass,
        ...(createKeycloak !== undefined ? { createKeycloak } : {}),
        ...(bootstrap !== undefined ? { bootstrap } : {}),
        ...(storage !== undefined ? { storage } : {}),
      }),
  );

  const snapshot = useSyncExternalStore(
    auth.subscribe,
    auth.getSnapshot,
    auth.getSnapshot,
  );

  const [client] = useState(
    () =>
      new ApiClient({
        getToken: () => auth.getAccessToken(),
        onUnauthorized: () => auth.handleApiUnauthorized(),
        onAuthenticationFailure: () => auth.handleApiAuthenticationFailure(),
      }),
  );

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent): void => {
      auth.handlePageShow(event.persisted);
    };
    const onPopState = (): void => {
      auth.handlePopState();
    };
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('popstate', onPopState);
    auth.start();
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('popstate', onPopState);
    };
  }, [auth]);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...snapshot,
      client,
      login: () => {
        auth.login();
      },
      logout: () => {
        void auth.logout();
      },
    }),
    [snapshot, client, auth],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
