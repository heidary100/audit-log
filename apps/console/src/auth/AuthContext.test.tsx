import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiClient } from '../api/client.js';
import { AuthProvider, useAuth } from './AuthContext.js';

function Probe() {
  const { status, user, isDevelopmentBypass, client, login, logout } = useAuth();
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="user">{user?.username ?? 'none'}</span>
      <span data-testid="dev">{String(isDevelopmentBypass)}</span>
      <span data-testid="client">{client instanceof ApiClient ? 'yes' : 'no'}</span>
      <button type="button" onClick={login}>
        login
      </button>
      <button type="button" onClick={logout}>
        logout
      </button>
    </div>
  );
}

function renderProbe() {
  return render(
    <AuthProvider forceDevelopmentBypass>
      <Probe />
    </AuthProvider>,
  );
}

describe('AuthProvider (development bypass fallback)', () => {
  it('starts authenticated as a labelled development user without Keycloak', () => {
    renderProbe();
    expect(screen.getByTestId('status')).toHaveTextContent('authenticated');
    expect(screen.getByTestId('user')).toHaveTextContent('development-user');
    expect(screen.getByTestId('dev')).toHaveTextContent('true');
    expect(screen.getByTestId('client')).toHaveTextContent('yes');
  });

  it('can sign out and sign back in within the development bypass', () => {
    renderProbe();

    fireEvent.click(screen.getByRole('button', { name: 'logout' }));
    expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated');
    expect(screen.getByTestId('user')).toHaveTextContent('none');

    fireEvent.click(screen.getByRole('button', { name: 'login' }));
    expect(screen.getByTestId('status')).toHaveTextContent('authenticated');
    expect(screen.getByTestId('user')).toHaveTextContent('development-user');
  });

  it('exposes a stable API client instance across renders', () => {
    const { rerender } = renderProbe();
    const first = screen.getByTestId('client').textContent;

    rerender(
      <AuthProvider forceDevelopmentBypass>
        <Probe />
      </AuthProvider>,
    );

    expect(screen.getByTestId('client').textContent).toBe(first);
  });
});
