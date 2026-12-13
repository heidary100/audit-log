/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { ConsoleRuntimeEnv } from '../lib/config.js';
import { en, type TranslationKey } from './dictionaries/en.js';
import { fa } from './dictionaries/fa.js';
import {
  applyLanguageToDocument,
  directionOf,
  persistLanguage,
  readStoredLanguage,
  resolveInitialLanguage,
  type Direction,
  type Language,
} from './language.js';

export type TranslationValues = Record<string, string | number>;
export type Translate = (
  key: TranslationKey,
  values?: TranslationValues,
) => string;

export const FALLBACK_LANGUAGE: Language = 'en';

const DICTIONARIES: Record<
  Language,
  Partial<Record<TranslationKey, string>>
> = { en, fa };

function hasOwn(values: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(values, key);
}

function interpolate(
  template: string,
  values: TranslationValues | undefined,
): string {
  if (values === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) =>
    hasOwn(values, name) ? String(values[name]) : match,
  );
}

/** Build a translator for one language with English fallback per key. */
export function createTranslator(language: Language): Translate {
  return (key, values) =>
    interpolate(DICTIONARIES[language][key] ?? en[key], values);
}

export interface LanguageContextValue {
  readonly language: Language;
  readonly direction: Direction;
  readonly setLanguage: (language: Language) => void;
  readonly t: Translate;
}

const FALLBACK_CONTEXT: LanguageContextValue = {
  language: FALLBACK_LANGUAGE,
  direction: 'ltr',
  setLanguage: () => undefined,
  t: createTranslator(FALLBACK_LANGUAGE),
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export interface LanguageProviderProps {
  readonly children: ReactNode;
  /** Deterministic initial language for tests. */
  readonly initialLanguage?: Language;
  /** Deterministic build environment for tests. */
  readonly environment?: ConsoleRuntimeEnv;
}

/**
 * Language provider: resolves the stored choice or the build default, reflects
 * it on `<html lang dir>` and persists only explicit user changes.
 */
export function LanguageProvider({
  children,
  initialLanguage,
  environment,
}: LanguageProviderProps) {
  const [language, setLanguageState] = useState<Language>(
    () =>
      initialLanguage ??
      readStoredLanguage() ??
      resolveInitialLanguage({ environment }),
  );

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    persistLanguage(next);
  }, []);

  const t = useMemo(() => createTranslator(language), [language]);

  useEffect(() => {
    applyLanguageToDocument(language);
    document.title = t('document.title');
  }, [language, t]);

  const value = useMemo<LanguageContextValue>(
    () => ({ language, direction: directionOf(language), setLanguage, t }),
    [language, setLanguage, t],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

/**
 * Access the active language. A component rendered without the provider (for
 * example an isolated unit test) receives the English fallback instead of
 * throwing, so the console never loses its content.
 */
export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext) ?? FALLBACK_CONTEXT;
}

/** Convenience hook for components that only need the translator. */
export function useTranslation(): LanguageContextValue {
  return useLanguage();
}
