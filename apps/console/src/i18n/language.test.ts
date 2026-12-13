import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_STORAGE_KEY,
  applyLanguageToDocument,
  directionOf,
  isLanguage,
  persistLanguage,
  readStoredLanguage,
  resolveInitialLanguage,
} from './language.js';

describe('language model', () => {
  it('maps languages to text directions', () => {
    expect(directionOf('fa')).toBe('rtl');
    expect(directionOf('en')).toBe('ltr');
  });

  it('recognizes only the supported language identifiers', () => {
    expect(isLanguage('fa')).toBe(true);
    expect(isLanguage('en')).toBe(true);
    expect(isLanguage('de')).toBe(false);
    expect(isLanguage(null)).toBe(false);
  });

  it('resolves Persian by default for a production build', () => {
    expect(
      resolveInitialLanguage({ environment: { VITE_BUILD_TARGET: 'production' } }),
    ).toBe('fa');
    expect(resolveInitialLanguage({ environment: { PROD: true } })).toBe('fa');
  });

  it('resolves English for a development/test build', () => {
    expect(resolveInitialLanguage({ environment: {} })).toBe('en');
    // The no-argument path reads the real Vitest import.meta.env (DEV build).
    expect(resolveInitialLanguage()).toBe('en');
  });

  it('lets an explicit stored choice win over the build default', () => {
    expect(
      resolveInitialLanguage({
        stored: 'en',
        environment: { VITE_BUILD_TARGET: 'production' },
      }),
    ).toBe('en');
    expect(
      resolveInitialLanguage({ stored: null, environment: {} }),
    ).toBe('en');
  });

  it('reads and persists only supported values', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };

    expect(readStoredLanguage(storage)).toBeNull();
    persistLanguage('fa', storage);
    expect(values.get(LANGUAGE_STORAGE_KEY)).toBe('fa');
    expect(readStoredLanguage(storage)).toBe('fa');

    values.set(LANGUAGE_STORAGE_KEY, 'de');
    expect(readStoredLanguage(storage)).toBeNull();
  });

  it('survives unavailable storage without breaking the UI', () => {
    const unavailable = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };

    expect(readStoredLanguage(unavailable)).toBeNull();
    expect(() => persistLanguage('fa', unavailable)).not.toThrow();
  });

  it('reflects the language and direction on the document root', () => {
    applyLanguageToDocument('fa');
    expect(document.documentElement.lang).toBe('fa');
    expect(document.documentElement.dir).toBe('rtl');

    const root = { lang: '', dir: '' };
    applyLanguageToDocument('en', root);
    expect(root).toEqual({ lang: 'en', dir: 'ltr' });
  });
});
