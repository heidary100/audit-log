import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { ThemeProvider, useTheme, type Theme } from './ThemeContext.js';

function renderToggle(initialTheme?: 'light' | 'dark') {
  return render(
    <ThemeProvider {...(initialTheme !== undefined ? { initialTheme } : {})}>
      <ThemeToggle />
    </ThemeProvider>,
  );
}

function SetThemeButtons() {
  const { setTheme } = useTheme();
  return (
    <>
      <button type="button" onClick={() => setTheme('dark')}>
        set dark
      </button>
      <button type="button" onClick={() => setTheme('light')}>
        set light
      </button>
    </>
  );
}

function renderSetter() {
  return render(
    <ThemeProvider initialTheme="light">
      <SetThemeButtons />
    </ThemeProvider>,
  );
}

function clearThemeStorage(): void {
  window.localStorage.clear();
}

describe('ThemeContext', () => {
  it('defaults to light, applies it, and does not persist the system fallback', () => {
    clearThemeStorage();
    renderToggle();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('audit-console-theme')).toBeNull();
  });

  it('toggles between light and dark and persists the explicit choice', () => {
    clearThemeStorage();
    renderToggle('light');

    fireEvent.click(screen.getByRole('button', { name: /switch to dark theme/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(window.localStorage.getItem('audit-console-theme')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: /switch to light theme/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('audit-console-theme')).toBe('light');
  });

  it('honours a stored preference over the system theme', () => {
    clearThemeStorage();
    window.localStorage.setItem('audit-console-theme', 'dark');
    renderToggle();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('honours prefers-color-scheme: dark when nothing is stored', () => {
    clearThemeStorage();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: query.includes('dark'),
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });

    renderToggle();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('audit-console-theme')).toBeNull();
  });

  it('falls back to light when the system preference is light or unavailable', () => {
    clearThemeStorage();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: undefined,
    });
    renderToggle();
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
    renderToggle();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('requires a provider', () => {
    function Bare() {
      useTheme();
      return null;
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Bare />)).toThrow(
      'useTheme must be used within a ThemeProvider',
    );
    error.mockRestore();
  });

  it('falls back to light when storage reads fail or hold an unknown value', () => {
    clearThemeStorage();
    window.localStorage.setItem('audit-console-theme', 'sepia');
    const getItem = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('storage disabled');
      });

    renderToggle();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    getItem.mockRestore();
  });

  it('persists an explicit setTheme call and survives storage write failures', () => {
    clearThemeStorage();
    renderSetter();

    fireEvent.click(screen.getByRole('button', { name: 'set dark' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('audit-console-theme')).toBe('dark');

    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('storage full');
      });
    fireEvent.click(screen.getByRole('button', { name: 'set light' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    setItem.mockRestore();
  });

  it('ignores an invalid initial theme value at the type boundary', () => {
    clearThemeStorage();
    render(
      <ThemeProvider initialTheme={'sepia' as Theme}>
        <ThemeToggle />
      </ThemeProvider>,
    );
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
