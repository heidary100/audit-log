import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.js';
import type { AuthController, AuthSnapshot } from '../auth/AuthController.js';
import { SignInScreen } from './SignInScreen.js';

function renderWithSnapshot(snapshot: AuthSnapshot) {
  const controller = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    getAccessToken: () => null,
    handlePageShow: vi.fn(),
    handlePopState: vi.fn(),
    start: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
  } as unknown as AuthController;
  return render(
    <AuthProvider controller={controller}>
      <SignInScreen />
    </AuthProvider>,
  );
}

function snapshot(overrides: Partial<AuthSnapshot> = {}): AuthSnapshot {
  return {
    status: 'unauthenticated',
    user: null,
    error: null,
    notice: null,
    isDevelopmentBypass: false,
    dataEpoch: 0,
    ...overrides,
  };
}

describe('SignInScreen', () => {
  it('renders the real sign-in copy without a bypass notice', () => {
    renderWithSnapshot(snapshot());
    expect(screen.getByText(/Use your organization account/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with Keycloak' })).toBeInTheDocument();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('renders a sanitized authentication error', () => {
    renderWithSnapshot(
      snapshot({
        error: {
          kind: 'initialization',
          message: 'The identity provider is unavailable.',
        },
      }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Authentication could not be completed. Check the identity provider and try signing in again.',
    );
    expect(screen.queryByText('The identity provider is unavailable.')).toBeNull();
  });

  it('renders the development bypass notice and copy', () => {
    renderWithSnapshot(
      snapshot({
        isDevelopmentBypass: true,
        notice: 'development-bypass',
      }),
    );
    expect(
      screen.getByText(/Development mode: Keycloak authentication is disabled/),
    ).toBeInTheDocument();
    expect(screen.getByRole('note')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Continue as development user' }),
    ).toBeInTheDocument();
  });
});
