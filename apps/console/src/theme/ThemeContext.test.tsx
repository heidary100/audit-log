import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ThemeToggle } from '../components/ThemeToggle.js';
import { ThemeProvider } from './ThemeContext.js';

function renderToggle(initialTheme?: 'light' | 'dark') {
  return render(
    <ThemeProvider {...(initialTheme !== undefined ? { initialTheme } : {})}>
      <ThemeToggle />
    </ThemeProvider>,
  );
}

describe('ThemeContext', () => {
  it('defaults to light and applies it to the document root', () => {
    renderToggle();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('audit-console-theme')).toBe('light');
  });

  it('toggles between light and dark and persists the choice', () => {
    renderToggle('light');

    fireEvent.click(screen.getByRole('button', { name: /switch to dark theme/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('audit-console-theme')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: /switch to light theme/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('audit-console-theme')).toBe('light');
  });

  it('honours a stored preference over the system theme', () => {
    window.localStorage.setItem('audit-console-theme', 'dark');
    renderToggle();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('honours prefers-color-scheme: dark when nothing is stored', () => {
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
  });
});
