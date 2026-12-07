import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AuthProvider } from '../../auth/AuthContext.js';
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
    expect(screen.getByRole('main')).toBeInTheDocument();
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

  it('labels the development authentication bypass', () => {
    renderShell();
    expect(screen.getByText('Dev auth disabled')).toBeInTheDocument();
  });
});
