/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_KEYCLOAK_URL?: string;
  readonly VITE_KEYCLOAK_REALM?: string;
  readonly VITE_KEYCLOAK_CLIENT_ID?: string;
  readonly VITE_AUTH_DISABLED?: string;
  /** Build target. A build must set this to `production`; see vite.config.ts. */
  readonly VITE_BUILD_TARGET?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
