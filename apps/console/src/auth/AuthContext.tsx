/* eslint-disable react-refresh/only-export-components */
import Keycloak from 'keycloak-js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiClient } from '../api/client.js';
import { getApiBaseUrl, getKeycloakSettings, isAuthDisabled } from '../lib/config.js';

export type AuthStatus =
  | 'initializing'
  | 'authenticated'
  | 'unauthenticated'
  | 'error';

export interface AuthUser {
  subject: string;
  username: string;
}

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  /** True when the development-only Keycloak bypass is active. */
  isDevelopmentBypass: boolean;
  error: string | null;
  /** Typed API client bound to the current token and 401 handler. */
  client: ApiClient;
  login: () => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const DEVELOPMENT_USER: AuthUser = {
  subject: 'dev-user',
  username: 'development-user',
};

export interface AuthProviderProps {
  children: ReactNode;
  /** Force the development-only bypass (tests and local tooling). */
  forceDevelopmentBypass?: boolean;
  /** Injectable Keycloak factory (tests). */
  createKeycloak?: () => Keycloak;
}

function describeKeycloakFailure(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return 'Keycloak initialization failed.';
}

/**
 * Authentication provider.
 *
 * In production mode it initializes keycloak-js (check-sso, PKCE), refreshes
 * the token on expiry and exposes login/logout. When `VITE_AUTH_DISABLED` is
 * `"true"` (or the provider is forced in tests) it runs a development-only
 * bypass with a synthetic user and no bearer token; this is clearly labelled
 * in the UI and never claims to be production authentication.
 */
export function AuthProvider({
  children,
  forceDevelopmentBypass = false,
  createKeycloak,
}: AuthProviderProps) {
  const developmentBypass = forceDevelopmentBypass || isAuthDisabled();
  const keycloakRef = useRef<Keycloak | null>(null);
  const loginRef = useRef<() => void>(() => {});

  const [status, setStatus] = useState<AuthStatus>(
    developmentBypass ? 'authenticated' : 'initializing',
  );
  const [user, setUser] = useState<AuthUser | null>(
    developmentBypass ? DEVELOPMENT_USER : null,
  );
  const [error, setError] = useState<string | null>(null);

  const login = useCallback(() => {
    if (developmentBypass) {
      setUser(DEVELOPMENT_USER);
      setStatus('authenticated');
      return;
    }
    void keycloakRef.current?.login();
  }, [developmentBypass]);

  const logout = useCallback(() => {
    if (developmentBypass) {
      setUser(null);
      setStatus('unauthenticated');
      return;
    }
    void keycloakRef.current?.logout({ redirectUri: window.location.origin });
  }, [developmentBypass]);

  useEffect(() => {
    loginRef.current = login;
  }, [login]);

  const client = useMemo(
    () =>
      new ApiClient({
        baseUrl: getApiBaseUrl(),
        getToken: () => keycloakRef.current?.token ?? null,
        onUnauthorized: () => loginRef.current(),
      }),
    [],
  );

  useEffect(() => {
    if (developmentBypass) return;

    let cancelled = false;
    const keycloak = createKeycloak
      ? createKeycloak()
      : new Keycloak(getKeycloakSettings());
    keycloakRef.current = keycloak;

    keycloak.onTokenExpired = () => {
      void keycloak.updateToken(30).catch(() => {
        if (!cancelled) loginRef.current();
      });
    };

    keycloak.onAuthLogout = () => {
      if (cancelled) return;
      setUser(null);
      setStatus('unauthenticated');
    };

    keycloak
      .init({ onLoad: 'check-sso', pkceMethod: 'S256' })
      .then((authenticated) => {
        if (cancelled) return;
        if (authenticated) {
          const parsed = keycloak.tokenParsed;
          setUser({
            subject: keycloak.subject ?? '',
            username: parsed?.preferred_username ?? keycloak.subject ?? 'unknown',
          });
          setStatus('authenticated');
        } else {
          setUser(null);
          setStatus('unauthenticated');
        }
      })
      .catch((initError: unknown) => {
        if (cancelled) return;
        setError(describeKeycloakFailure(initError));
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [developmentBypass, createKeycloak]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      isDevelopmentBypass: developmentBypass,
      error,
      client,
      login,
      logout,
    }),
    [status, user, developmentBypass, error, client, login, logout],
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
