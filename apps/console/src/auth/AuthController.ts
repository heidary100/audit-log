import Keycloak, {
  type KeycloakInitOptions,
  type KeycloakLoginOptions,
} from 'keycloak-js';
import {
  ConsoleConfigurationError,
  getKeycloakSettings,
  isProductionBuild,
  resolveDevelopmentBypass,
  type ConsoleRuntimeEnv,
  type KeycloakSettings,
} from '../lib/config.js';
import {
  bootstrapAuthTransaction,
  type AuthBootstrap,
  type AuthHistory,
  type AuthLocation,
} from './bootstrap.js';
import { DISCOVERY_TIMEOUT_MS, resolveEndSessionEndpoint } from './discovery.js';
import {
  authFailure,
  configurationFailure,
  type AuthFailure,
} from './errors.js';
import {
  buildKeycloakInitOptions,
  buildLoginOptions,
  keycloakIssuer,
  postLogoutRedirectUri,
  type KeycloakInitMode,
} from './keycloak-options.js';
import { buildLogoutFields, submitLogoutForm } from './logout.js';
import { sanitizeReturnPath } from './return-path.js';
import {
  clearLoginArtifacts,
  clearLogoutState,
  clearSilentSsoSuppression,
  cleanupExpiredAuthRecords,
  consumeLoginTransaction,
  consumePendingLogin,
  createBrowserAuthStorage,
  isAuthStorageAvailable,
  isSilentSsoSuppressed,
  setSilentSsoSuppression,
  writeLoginTransaction,
  writeLogoutState,
  writePendingLogin,
  type AuthStorage,
  type LoginTransaction,
} from './storage.js';

/** Development default app-level init timeout (T9 final value remains open). */
export const AUTH_INIT_TIMEOUT_MS = 15_000;

const REFRESH_MIN_DELAY_MS = 5_000;
const REFRESH_SKEW_MS = 30_000;
const MAX_TIMER_MS = 2_147_483_647;

const DEVELOPMENT_USER: AuthUser = {
  subject: 'dev-user',
  username: 'development-user',
};

export type AuthStatus =
  | 'initializing'
  | 'callback'
  | 'authenticated'
  | 'unauthenticated'
  | 'error';

export type AuthNoticeKind =
  | 'callback-rejected'
  | 'callback-failed'
  | 'session-expired'
  | 'silent-check-timeout'
  | 'logout-state-rejected'
  | 'storage-unavailable'
  | 'signed-out'
  | 'development-bypass';

export interface AuthUser {
  subject: string;
  username: string;
}

export interface AuthSnapshot {
  status: AuthStatus;
  user: AuthUser | null;
  error: AuthFailure | null;
  notice: AuthNoticeKind | null;
  isDevelopmentBypass: boolean;
  /** Incremented whenever rendered audit data must be discarded. */
  dataEpoch: number;
}

/** The adapter surface this controller depends on (fake-able in tests). */
export interface KeycloakLike {
  token?: string | undefined;
  idToken?: string | undefined;
  tokenParsed?: { exp?: number; preferred_username?: string; sub?: string } | undefined;
  subject?: string | undefined;
  authenticated: boolean;
  init(options?: KeycloakInitOptions): Promise<boolean>;
  login(options?: KeycloakLoginOptions): Promise<void>;
  updateToken(minValidity: number): Promise<boolean>;
  clearToken(): Promise<void>;
  onAuthSuccess?: (() => void) | undefined;
  onAuthError?: (() => void) | undefined;
  onTokenExpired?: (() => void) | undefined;
  onAuthRefreshSuccess?: (() => void) | undefined;
  onAuthRefreshError?: (() => void) | undefined;
  onAuthLogout?: (() => void) | undefined;
}

export interface AuthControllerOptions {
  env?: ConsoleRuntimeEnv;
  /** Development-only bypass for tests/tooling; ignored in production builds. */
  forceDevelopmentBypass?: boolean;
  createKeycloak?: () => KeycloakLike;
  location?: AuthLocation;
  history?: AuthHistory;
  storage?: AuthStorage;
  now?: () => number;
  initTimeoutMs?: number;
  discoveryTimeoutMs?: number;
  fetchFn?: typeof fetch;
  document?: Document;
  bootstrap?: AuthBootstrap;
  randomToken?: () => string;
  isLocalStorageAvailable?: () => boolean;
  dispatchPopState?: () => void;
  setTimer?: (handler: () => void, timeoutMs: number) => number;
  clearTimer?: (handle: number) => void;
}

type InitOutcome = 'authenticated' | 'unauthenticated' | 'failed' | 'timeout';
type InitContext = 'startup' | 'callback' | 'login';

interface SettledInit {
  ok: boolean;
  value?: boolean;
  error?: unknown;
}

type RaceResult =
  | { timedOut: true }
  | { timedOut: false; settled: SettledInit };

function isAuthorizationResponse(location: AuthLocation): boolean {
  let url: URL;
  try {
    url = new URL(location.href);
  } catch {
    return false;
  }
  const query = new URLSearchParams(url.search);
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  const keys = ['code', 'error', 'access_token'];
  return keys.some((key) => query.has(key) || fragment.has(key));
}

/**
 * Authentication/session controller.
 *
 * Owns exactly one Keycloak adapter lifecycle, a single-flight initialization
 * across React 19 StrictMode double effects, the bounded init timeout with
 * late-event neutralization, in-memory token access, coalesced refresh, the
 * app-owned tab-scoped transaction records and the custom form-POST logout.
 * It is framework-free so fake-Keycloak tests exercise the real control flow.
 */
export class AuthController {
  private readonly env: ConsoleRuntimeEnv;
  private readonly createKeycloakFn: (() => KeycloakLike) | undefined;
  private readonly location: AuthLocation;
  private readonly history: AuthHistory;
  private readonly storage: AuthStorage;
  private readonly now: () => number;
  private readonly initTimeoutMs: number;
  private readonly discoveryTimeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly document: Document;
  private readonly bootstrapOverride: AuthBootstrap | undefined;
  private readonly randomToken: () => string;
  private readonly localStorageAvailable: () => boolean;
  private readonly dispatchPopState: () => void;
  private readonly setTimerFn: (handler: () => void, timeoutMs: number) => number;
  private readonly clearTimerFn: (handle: number) => void;

  private readonly bypass: boolean;
  private snapshot: AuthSnapshot;
  private readonly listeners = new Set<() => void>();

  private startPromise: Promise<void> | null = null;
  private keycloak: KeycloakLike | null = null;
  private initState: 'none' | 'pending' | 'resolved' | 'failed' = 'none';
  private terminalAborted = false;
  private refreshPromise: Promise<boolean> | null = null;
  private refreshTimer: number | null = null;
  private suppressNextPopState = false;
  private loginInFlight = false;

  constructor(options: AuthControllerOptions = {}) {
    this.env = options.env ?? import.meta.env;
    this.createKeycloakFn = options.createKeycloak;
    this.location = options.location ?? window.location;
    this.history = options.history ?? window.history;
    this.storage = options.storage ?? createBrowserAuthStorage();
    this.now = options.now ?? (() => Date.now());
    this.initTimeoutMs = options.initTimeoutMs ?? AUTH_INIT_TIMEOUT_MS;
    this.discoveryTimeoutMs =
      options.discoveryTimeoutMs ?? DISCOVERY_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.document = options.document ?? globalThis.document;
    this.bootstrapOverride = options.bootstrap;
    this.randomToken =
      options.randomToken ?? (() => globalThis.crypto.randomUUID());
    this.localStorageAvailable =
      options.isLocalStorageAvailable ?? probeLocalStorage;
    this.dispatchPopState =
      options.dispatchPopState ??
      (() => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    this.setTimerFn =
      options.setTimer ??
      ((handler, timeoutMs) => window.setTimeout(handler, timeoutMs));
    this.clearTimerFn =
      options.clearTimer ?? ((handle) => window.clearTimeout(handle));

    this.bypass = resolveDevelopmentBypass(
      options.forceDevelopmentBypass === true,
      this.env,
    );
    this.snapshot = {
      status: this.bypass ? 'authenticated' : 'initializing',
      user: this.bypass ? DEVELOPMENT_USER : null,
      error: null,
      notice: this.bypass ? 'development-bypass' : null,
      isDevelopmentBypass: this.bypass,
      dataEpoch: 0,
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): AuthSnapshot => this.snapshot;

  /** Idempotent single-flight start (React StrictMode runs effects twice). */
  start(): void {
    if (this.startPromise !== null) return;
    this.startPromise = this.run();
  }

  /** Current bearer token, or null when no authenticated in-memory session exists. */
  getAccessToken(): string | null {
    if (
      this.bypass ||
      this.terminalAborted ||
      this.snapshot.status !== 'authenticated'
    ) {
      return null;
    }
    return this.keycloak?.token ?? null;
  }

  /** Begin an explicit sign-in. */
  login(): void {
    void this.beginLogin();
  }

  /** Sign out with the custom top-level form POST (D-M4-07). */
  async logout(): Promise<void> {
    if (this.bypass) {
      this.resetToSignedOut('signed-out');
      return;
    }

    const idToken = this.keycloak?.idToken ?? null;

    // The suppression/logout-pending marker is separate from the adapter's
    // kc-callback-* storage and is set before any top-level form submit.
    try {
      setSilentSsoSuppression(this.storage);
    } catch {
      this.clearLocalSession();
      this.update({ status: 'unauthenticated', user: null, notice: 'storage-unavailable' });
      return;
    }
    try {
      clearLoginArtifacts(this.storage);
    } catch {
      // Non-fatal: the suppression marker is already set.
    }

    if (idToken === null || idToken.length === 0) {
      // Never call the end-session endpoint without id_token_hint.
      this.clearLocalSession();
      this.update({ status: 'unauthenticated', user: null, notice: 'signed-out' });
      return;
    }

    let settings: KeycloakSettings;
    try {
      settings = getKeycloakSettings(this.env);
    } catch (error: unknown) {
      this.clearLocalSession();
      this.update({ status: 'unauthenticated', user: null, error: configurationFailure(error) });
      return;
    }

    let endpoint: string;
    try {
      endpoint = await resolveEndSessionEndpoint({
        issuer: keycloakIssuer(settings),
        allowLoopbackHttp: !isProductionBuild(this.env),
        timeoutMs: this.discoveryTimeoutMs,
        fetchFn: this.fetchFn,
      });
    } catch {
      this.clearLocalSession();
      this.update({ status: 'unauthenticated', user: null, error: authFailure('logout') });
      return;
    }

    let state: string;
    try {
      state = this.randomToken();
      writeLogoutState(this.storage, state, this.now());
    } catch {
      this.clearLocalSession();
      this.update({ status: 'unauthenticated', user: null, notice: 'storage-unavailable' });
      return;
    }

    // `idToken` is already known to be non-empty, so field construction cannot
    // fail here; any later failure (the submit) clears the one-time state.
    const fields = buildLogoutFields({
      idToken,
      postLogoutRedirectUri: postLogoutRedirectUri(this.location.origin),
      state,
      clientId: settings.clientId,
    });

    // Clear access/refresh/app session and rendered audit data before submit.
    this.clearLocalSession();

    try {
      submitLogoutForm(this.document, endpoint, fields);
    } catch {
      // `submitLogoutForm` removes the form/ID token in its own `finally`; the
      // one-time state record is still ours to clear on a failed submit.
      this.discardLogoutState();
      this.update({ status: 'unauthenticated', user: null, error: authFailure('logout') });
    }
  }

  /** 401 recovery: wait for/perform a coalesced refresh and retry once. */
  async handleApiUnauthorized(): Promise<boolean> {
    if (this.bypass || this.terminalAborted) return false;
    if (this.refreshPromise !== null) {
      return this.refreshPromise;
    }
    return this.refreshSession();
  }

  /** A 401 persisted after the single retry: start sign-in. */
  handleApiAuthenticationFailure(): void {
    if (this.bypass || this.terminalAborted) return;
    this.handleSessionLoss();
  }

  /**
   * Back/Forward `popstate`. No `event.isTrusted` discriminator: untrusted
   * synthetic events in tests are handled identically. Our own replace
   * navigation sets `suppressNextPopState` once.
   */
  handlePopState(): void {
    if (this.suppressNextPopState) {
      this.suppressNextPopState = false;
      return;
    }
    void this.revalidateSession();
  }

  /** bfcache restore (`pageshow` with `persisted`). */
  handlePageShow(persisted: boolean): void {
    if (!persisted) return;
    void this.revalidateSession();
  }

  releaseSuppression(): void {
    try {
      clearSilentSsoSuppression(this.storage);
    } catch {
      // Best effort; suppression is tab-scoped and non-secret.
    }
  }

  private async run(): Promise<void> {
    const bootstrap =
      this.bootstrapOverride ??
      bootstrapAuthTransaction({
        location: this.location,
        history: this.history,
        storage: this.storage,
        now: this.now(),
      });

    if (bootstrap.kind === 'callback') {
      await this.runCallback();
      return;
    }

    this.cleanupExpiredRecords();

    if (this.bypass) {
      this.update({
        status: 'authenticated',
        user: DEVELOPMENT_USER,
        notice: 'development-bypass',
      });
      return;
    }

    // The app-owned transaction records (including suppression) are required
    // for a safe explicit sign-in. Without sessionStorage every login would
    // fail closed later, so surface the sign-in screen now and never start a
    // silent check whose success could not be recorded or cleared safely.
    if (!isAuthStorageAvailable(this.storage)) {
      this.update({
        status: 'unauthenticated',
        user: null,
        notice: 'storage-unavailable',
      });
      return;
    }

    const isPostLogout = bootstrap.kind === 'post-logout';
    if (isPostLogout) {
      this.update({
        notice:
          bootstrap.outcome === 'validated'
            ? 'signed-out'
            : 'logout-state-rejected',
      });
    }

    let pendingReturnPath: string | null = null;
    try {
      pendingReturnPath = consumePendingLogin(this.storage, this.now());
    } catch {
      pendingReturnPath = null;
    }
    if (pendingReturnPath !== null) {
      await this.beginLogin(pendingReturnPath);
      return;
    }

    // A post-logout `?state=` return is always suppressed, even when the
    // marker could not be read or written (the bootstrap set it best-effort
    // and reported a storage error). A storage failure must never fall back
    // to a silent SSO check.
    let suppressed = isPostLogout;
    if (!suppressed) {
      try {
        suppressed = isSilentSsoSuppressed(this.storage);
      } catch {
        // A failed suppression read is not proof that the tab is allowed to
        // run a silent check. Fail closed to minimal init so an unreadable
        // suppression record can never silently establish a session.
        suppressed = true;
      }
    }
    await this.initKeycloak(suppressed ? 'minimal' : 'silent-check', 'startup');
  }

  private cleanupExpiredRecords(): void {
    try {
      cleanupExpiredAuthRecords(this.storage, this.now());
    } catch {
      // No storage: nothing to clean. Login/logout fail closed later.
    }
  }

  private async runCallback(): Promise<void> {
    this.update({ status: 'callback' });

    let transaction: LoginTransaction | null = null;
    try {
      transaction = consumeLoginTransaction(this.storage, this.now());
    } catch {
      transaction = null;
    }
    // Startup cleanup runs only after the current transaction is consumed.
    this.cleanupExpiredRecords();

    if (transaction === null || !isAuthorizationResponse(this.location)) {
      this.stripAuthorizationResponse();
      // Every callback path initializes minimally: neither `onLoad` nor the
      // silent-check URI is supplied, so a missing/expired/malformed adapter
      // callback record can never silently establish an SSO session.
      const result = await this.initKeycloak('minimal', 'callback');
      if (result === 'authenticated') {
        // Without an app-owned transaction the adapter result is untrusted.
        // Discard the adapter/local session instead of accepting it.
        this.clearLocalSession();
        this.update({
          status: 'unauthenticated',
          user: null,
          error: null,
          notice: 'callback-rejected',
        });
        return;
      }
      if (result === 'unauthenticated') {
        this.update({
          status: 'unauthenticated',
          user: null,
          error: null,
          notice: 'callback-rejected',
        });
      }
      return;
    }

    // A valid callback is still processed by the adapter before `onLoad`;
    // minimal init keeps the silent-check fallback out of the callback path.
    const result = await this.initKeycloak('minimal', 'callback');
    this.stripAuthorizationResponse();

    if (result === 'authenticated') {
      this.releaseSuppression();
      // Re-sanitize the stored return path before any history navigation so a
      // tampered transaction can never redirect off-origin or back into the
      // callback/silent-check endpoints.
      this.navigateReplace(
        sanitizeReturnPath(transaction.returnPath, this.location.origin),
      );
      return;
    }

    if (result === 'unauthenticated') {
      this.update({
        status: 'unauthenticated',
        user: null,
        error: null,
        notice: 'callback-failed',
      });
    }
  }

  private async beginLogin(returnPathOverride?: string): Promise<void> {
    if (this.bypass) {
      this.update({
        status: 'authenticated',
        user: DEVELOPMENT_USER,
        notice: 'development-bypass',
      });
      return;
    }
    if (this.loginInFlight) return;
    this.loginInFlight = true;

    try {
      if (!isAuthStorageAvailable(this.storage)) {
        this.update({
          status: 'unauthenticated',
          user: null,
          notice: 'storage-unavailable',
        });
        return;
      }

      // A pending/cookie-fallback return path is also untrusted input; always
      // sanitize it even when it came from our own storage.
      const returnPath = sanitizeReturnPath(
        returnPathOverride ?? this.location.pathname,
        this.location.origin,
      );
      const usesCookieFallback = !this.localStorageAvailable();

      if (usesCookieFallback && this.location.pathname !== '/') {
        // The adapter's cookie fallback sets no Path, so a cookie written from
        // a nested route is unreadable at /auth/callback. Store the return
        // path and restart the flow from the root. Nested-route cookie
        // fallback support is not claimed.
        const marker = this.randomToken();
        writeLoginTransaction(this.storage, { returnPath, marker }, this.now());
        writePendingLogin(this.storage, returnPath, this.now());
        this.location.assign('/');
        return;
      }

      const keycloak = await this.ensureInteractiveKeycloak();
      if (keycloak === null) return;

      const marker = this.randomToken();
      writeLoginTransaction(this.storage, { returnPath, marker }, this.now());
      await keycloak.login(buildLoginOptions(this.location.origin));
    } catch {
      try {
        clearLoginArtifacts(this.storage);
      } catch {
        // Nothing else can be cleared.
      }
      this.update({
        status: 'unauthenticated',
        user: null,
        error: authFailure('initialization'),
      });
    } finally {
      this.loginInFlight = false;
    }  }

  private async ensureInteractiveKeycloak(): Promise<KeycloakLike | null> {
    if (this.terminalAborted || this.initState === 'failed') {
      this.resetAdapter();
    }

    if (this.keycloak === null) {
      try {
        this.keycloak = this.createKeycloakInstance();
      } catch (error: unknown) {
        this.update({
          status: 'error',
          user: null,
          error: configurationFailure(error),
        });
        return null;
      }
      this.attachAdapterHandlers(this.keycloak);
    }

    if (this.initState === 'none') {
      const outcome = await this.initKeycloak('minimal', 'login');
      if (outcome === 'failed' || outcome === 'timeout') return null;
    }

    return this.keycloak;
  }

  private createKeycloakInstance(): KeycloakLike {
    if (this.createKeycloakFn !== undefined) return this.createKeycloakFn();
    return new Keycloak(getKeycloakSettings(this.env));
  }

  private resetAdapter(): void {
    this.keycloak = null;
    this.initState = 'none';
    this.terminalAborted = false;
    this.clearRefreshTimer();
  }

  private async initKeycloak(
    mode: KeycloakInitMode,
    context: InitContext,
  ): Promise<InitOutcome> {
    let keycloak: KeycloakLike;
    try {
      if (this.keycloak === null) {
        this.keycloak = this.createKeycloakInstance();
        this.attachAdapterHandlers(this.keycloak);
      }
      keycloak = this.keycloak;
    } catch (error: unknown) {
      this.initState = 'failed';
      this.update({
        status: 'error',
        user: null,
        error: configurationFailure(error),
      });
      return 'failed';
    }

    this.initState = 'pending';
    try {
      const options: KeycloakInitOptions = buildKeycloakInitOptions(
        mode,
        this.location.origin,
      );
      const settledPromise = keycloak.init(options).then(
        (value): SettledInit => ({ ok: true, value }),
        (error: unknown): SettledInit => ({ ok: false, error }),
      );
      const race = await this.raceInitTimeout(settledPromise, keycloak);

      if (race.timedOut) {
        this.handleInitTimeout(context, keycloak);
        return 'timeout';
      }

      if (!race.settled.ok) {
        this.initState = 'failed';
        throw race.settled.error;
      }

      this.initState = 'resolved';
      if (race.settled.value === true && keycloak.authenticated) {
        this.establishSession(keycloak);
        return 'authenticated';
      }

      this.update({ status: 'unauthenticated', user: null, error: null });
      return 'unauthenticated';
    } catch (error: unknown) {
      this.initState = 'failed';
      this.update({
        status: 'error',
        user: null,
        error:
          error instanceof ConsoleConfigurationError
            ? configurationFailure(error)
            : authFailure('initialization'),
      });
      return 'failed';
    }
  }

  private raceInitTimeout(
    settled: Promise<SettledInit>,
    keycloak: KeycloakLike,
  ): Promise<RaceResult> {
    return new Promise<RaceResult>((resolve) => {
      let finished = false;
      const handle = this.setTimerFn(() => {
        if (finished) return;
        finished = true;
        resolve({ timedOut: true });
      }, this.initTimeoutMs);

      void settled.then((value) => {
        if (finished) {
          // A late init result must never revive an aborted session.
          this.neutralizeAdapter(keycloak);          return;
        }
        finished = true;
        this.clearTimerFn(handle);
        resolve({ timedOut: false, settled: value });
      });
    });
  }

  private handleInitTimeout(
    context: InitContext,
    keycloak: KeycloakLike,
  ): void {
    this.terminalAborted = true;
    this.clearRefreshTimer();
    this.update({
      status: 'unauthenticated',
      user: null,
      notice:
        context === 'callback' ? 'callback-failed' : 'silent-check-timeout',
      dataEpoch: this.snapshot.dataEpoch + 1,
    });
    this.neutralizeAdapter(keycloak);
  }

  private neutralizeAdapter(keycloak: KeycloakLike): void {
    keycloak.onAuthSuccess = () => {
      void keycloak.clearToken().catch(() => undefined);
    };
    keycloak.onAuthRefreshSuccess = () => {
      void keycloak.clearToken().catch(() => undefined);
    };
    keycloak.onAuthError = () => undefined;
    keycloak.onAuthRefreshError = () => undefined;
    keycloak.onTokenExpired = () => undefined;
    keycloak.onAuthLogout = () => undefined;
    void keycloak.clearToken().catch(() => undefined);
  }

  private attachAdapterHandlers(keycloak: KeycloakLike): void {
    // onAuthLogout is deliberately not relied on: the session-status iframe is
    // disabled. Cross-tab sign-out is detected by the next refresh or 401.
    keycloak.onTokenExpired = () => {
      void this.refreshSession();
    };
    keycloak.onAuthRefreshSuccess = () => {
      this.scheduleRefresh(keycloak);
    };
    keycloak.onAuthRefreshError = () => {
      this.handleSessionLoss();
    };
  }

  private establishSession(keycloak: KeycloakLike): void {
    const claims = keycloak.tokenParsed;
    const subject = keycloak.subject ?? claims?.sub ?? '';
    this.update({
      status: 'authenticated',
      user: {
        subject,
        username:
          claims?.preferred_username ?? (subject.length > 0 ? subject : 'unknown'),
      },
      error: null,
      notice: null,
    });
    this.releaseSuppression();
    this.scheduleRefresh(keycloak);
  }

  private scheduleRefresh(keycloak: KeycloakLike): void {
    this.clearRefreshTimer();
    if (this.snapshot.status !== 'authenticated' || !keycloak.authenticated) {
      return;
    }
    const exp = keycloak.tokenParsed?.exp;
    if (typeof exp !== 'number' || !Number.isFinite(exp)) return;

    const delay = Math.max(
      REFRESH_MIN_DELAY_MS,
      exp * 1000 - this.now() - REFRESH_SKEW_MS,
    );
    this.refreshTimer = this.setTimerFn(() => {
      this.refreshTimer = null;
      void this.refreshSession();
    }, Math.min(delay, MAX_TIMER_MS));
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer === null) return;
    this.clearTimerFn(this.refreshTimer);
    this.refreshTimer = null;
  }

  private refreshSession(): Promise<boolean> {
    if (this.refreshPromise !== null) return this.refreshPromise;
    const keycloak = this.keycloak;
    if (
      this.terminalAborted ||
      keycloak === null ||
      !keycloak.authenticated
    ) {
      return Promise.resolve(false);
    }

    this.refreshPromise = (async (): Promise<boolean> => {
      try {
        await keycloak.updateToken(-1);
        this.scheduleRefresh(keycloak);
        return true;
      } catch {
        this.handleSessionLoss();
        return false;
      }
    })().finally(() => {
      this.refreshPromise = null;
    });

    return this.refreshPromise;
  }

  private handleSessionLoss(): void {
    if (this.snapshot.status !== 'authenticated' && this.loginInFlight) return;

    this.clearRefreshTimer();
    const keycloak = this.keycloak;
    if (keycloak !== null) {
      void keycloak.clearToken().catch(() => undefined);
    }
    const suppressed = this.isSuppressedSafely();
    this.update({
      status: 'unauthenticated',
      user: null,
      error: null,
      notice: suppressed ? 'signed-out' : 'session-expired',
      dataEpoch: this.snapshot.dataEpoch + 1,
    });
    if (!suppressed) void this.beginLogin();
  }

  private isSuppressedSafely(): boolean {
    try {
      return isSilentSsoSuppressed(this.storage);
    } catch {
      return false;
    }
  }

  private async revalidateSession(): Promise<void> {
    if (this.bypass || this.terminalAborted) {
      this.update({ dataEpoch: this.snapshot.dataEpoch + 1 });
      return;
    }

    // The app snapshot can still say `authenticated` while the adapter has
    // already dropped its session (for example after a bfcache restore or a
    // reset). Never return stale authenticated state: transition to session
    // loss, which clears rendered data and starts sign-in unless suppressed.
    if (
      this.snapshot.status === 'authenticated' &&
      (this.keycloak === null || !this.keycloak.authenticated)
    ) {
      this.handleSessionLoss();
      return;
    }

    this.update({ dataEpoch: this.snapshot.dataEpoch + 1 });
    if (this.snapshot.status !== 'authenticated') return;
    await this.refreshSession();
  }

  private resetToSignedOut(notice: AuthNoticeKind): void {
    this.clearLocalSession();
    this.update({ status: 'unauthenticated', user: null, notice });
  }

  private discardLogoutState(): void {
    try {
      clearLogoutState(this.storage);
    } catch {
      // Best effort: a storage failure is already a fail-closed logout error.
    }
  }

  private clearLocalSession(): void {
    this.clearRefreshTimer();
    const keycloak = this.keycloak;
    if (keycloak !== null) {
      // Captured logout data is already in a local variable; clearing the
      // adapter tokens here is synchronous for the bearer-token accessor.
      void keycloak.clearToken().catch(() => undefined);
    }
    this.update({
      status: 'unauthenticated',
      user: null,
      dataEpoch: this.snapshot.dataEpoch + 1,
    });
  }

  private stripAuthorizationResponse(): void {
    let url: URL;
    try {
      url = new URL(this.location.href);
    } catch {
      return;
    }
    // The exact registered callback URI has no query or fragment; keep only
    // the pathname so no authorization/query state survives in the address
    // bar or current history entry.
    try {
      // Preserve the current router history state; replace, never push.
      this.history.replaceState(this.history.state, '', url.pathname);
    } catch {
      // Best effort; the parameters are never read from the address bar by
      // the console after the adapter consumed them.
    }
  }

  private navigateReplace(path: string): void {
    // The destination is re-sanitized at the navigation boundary so even a
    // tampered stored transaction cannot leave the console origin.
    const destination = sanitizeReturnPath(path, this.location.origin);
    this.suppressNextPopState = true;
    try {
      this.history.replaceState(this.history.state, '', destination);
    } catch {
      // A rejected replaceState must not fall through to an external or
      // unsafe destination; leave the current (already stripped) location.
      this.suppressNextPopState = false;
      return;
    }
    this.dispatchPopState();
  }

  private update(partial: Partial<AuthSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) listener();
  }
}

function probeLocalStorage(): boolean {
  const probeKey = 'audit-console.auth.probe';
  try {
    window.localStorage.setItem(probeKey, '1');
    window.localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}
