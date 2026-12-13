import { isProductionBuild, type ConsoleRuntimeEnv } from '../lib/config.js';

/**
 * Console language model.
 *
 * Production and staging builds default to Persian with RTL. Development and
 * test builds default to English so existing behavior stays stable, while an
 * explicit stored choice (or the provider prop) always wins. Only the language
 * identifier is stored; no secrets or personal data are persisted.
 */
export const LANGUAGES = ['fa', 'en'] as const;

export type Language = (typeof LANGUAGES)[number];
export type Direction = 'rtl' | 'ltr';

export const LANGUAGE_STORAGE_KEY = 'audit-console-language';
export const PRODUCTION_DEFAULT_LANGUAGE: Language = 'fa';
export const DEVELOPMENT_DEFAULT_LANGUAGE: Language = 'en';

export function isLanguage(value: unknown): value is Language {
  return value === 'fa' || value === 'en';
}

export function directionOf(language: Language): Direction {
  return language === 'fa' ? 'rtl' : 'ltr';
}

/** Read a persisted explicit choice, ignoring unavailable/corrupt storage. */
export function readStoredLanguage(
  storage?: Pick<Storage, 'getItem'>,
): Language | null {
  try {
    const store = storage ?? window.localStorage;
    const value = store.getItem(LANGUAGE_STORAGE_KEY);
    return isLanguage(value) ? value : null;
  } catch {
    return null;
  }
}

/** Persist an explicit user choice; storage availability never breaks the UI. */
export function persistLanguage(
  language: Language,
  storage?: Pick<Storage, 'setItem'>,
): void {
  try {
    const store = storage ?? window.localStorage;
    store.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Private mode or blocked storage: the in-memory choice still applies.
  }
}

export interface InitialLanguageOptions {
  readonly stored?: Language | null | undefined;
  readonly environment?: ConsoleRuntimeEnv | undefined;
}

/**
 * Resolve the initial language: an explicit stored choice, then the build
 * default. The production predicate is the same one that guards the Keycloak
 * configuration, so a production build can never silently start in a
 * non-default language for a first visit.
 */
export function resolveInitialLanguage(
  options: InitialLanguageOptions = {},
): Language {
  if (options.stored !== undefined && options.stored !== null) {
    return options.stored;
  }
  const environment = options.environment ?? import.meta.env;
  return isProductionBuild(environment)
    ? PRODUCTION_DEFAULT_LANGUAGE
    : DEVELOPMENT_DEFAULT_LANGUAGE;
}

/** Reflect the language on `<html>` so CSS logical properties and a11y agree. */
export function applyLanguageToDocument(
  language: Language,
  root: Pick<HTMLElement, 'lang' | 'dir'> = document.documentElement,
): void {
  root.lang = language;
  root.dir = directionOf(language);
}
