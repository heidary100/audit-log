import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../auth/AuthContext.js';
import type { AuthController } from '../../auth/AuthController.js';
import { ThemeProvider } from '../../theme/ThemeContext.js';
import { AppShell } from './AppShell.js';

function renderShell() {
  return render(
    <ThemeProvider initialTheme="light">
      <AuthProvider forceDevelopmentBypass>
        <MemoryRouter initialEntries={['/events']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="events" element={<div>Route content</div>} />
              <Route path="batches" element={<div>Batches route</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

describe('AppShell', () => {
  it('renders the product name, primary navigation and outlet content', () => {
    renderShell();

    expect(screen.getByText('Admin Audit Logging')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /audit events/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /batches/i })).toBeInTheDocument();
    expect(screen.getByText('Route content')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(
      screen.getByRole('link', { name: /audit events/i }),
    ).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Read-only audit console')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /create|edit|delete|write/i }),
    ).toBeNull();
  });

  it('provides a theme toggle, a sign-out control and a skip link', () => {
    renderShell();

    expect(
      screen.getByRole('button', { name: /switch to dark theme/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /sign out/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /skip to content/i }),
    ).toHaveAttribute('href', '#main-content');
  });

  it('keeps the development authentication bypass label in the layout at all widths', () => {
    renderShell();
    const label = screen.getByText('Dev auth disabled');
    expect(label).toBeInTheDocument();
    // The label must not be hidden behind a responsive `hidden` class: it is
    // the always-visible development-auth warning required by the auth spec.
    expect(label.className).not.toContain('hidden');
    expect(label.className).toContain('inline-flex');
  });

  it('omits the bypass and user labels when the snapshot has no user', () => {
    const snapshot = {
      status: 'authenticated' as const,
      user: null,
      error: null,
      notice: null,
      isDevelopmentBypass: false,
      dataEpoch: 0,
    };
    const controller = {
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
      getAccessToken: () => 'token',
      handlePageShow: vi.fn(),
      handlePopState: vi.fn(),
      start: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
    } as unknown as AuthController;

    render(
      <ThemeProvider initialTheme="light">
        <MemoryRouter initialEntries={['/events']}>
          <AuthProvider controller={controller}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path="events" element={<div>Route content</div>} />
              </Route>
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(screen.queryByText('Dev auth disabled')).not.toBeInTheDocument();
    expect(screen.getByText('Route content')).toBeInTheDocument();
  });

  it('opens and closes the mobile navigation drawer via toggle, Escape, backdrop, and nav link', () => {
    const { container } = renderShell();

    const openBtn = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(openBtn).toHaveAttribute('aria-expanded', 'false');

    // Open mobile drawer.
    fireEvent.click(openBtn);
    const closeBtn = screen.getByRole('button', {
      name: 'Close navigation menu',
    });
    expect(closeBtn).toHaveAttribute('aria-expanded', 'true');

    // Non-Escape key leaves drawer open; Escape closes it.
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(closeBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    ).toHaveAttribute('aria-expanded', 'false');

    // Reopen and close via backdrop click.
    fireEvent.click(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    );
    const backdrop = container.querySelector('[aria-hidden="true"].fixed');
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop!);
    expect(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    ).toHaveAttribute('aria-expanded', 'false');

    // Reopen and close via nav link click.
    fireEvent.click(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    );
    fireEvent.click(screen.getByRole('link', { name: /batches/i }));
    expect(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });
});
