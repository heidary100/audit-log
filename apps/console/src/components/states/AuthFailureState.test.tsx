import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthFailureState } from './AuthFailureState.js';

describe('AuthFailureState', () => {
  it('explains the development bypass without a sign-in loop', () => {
    const onSignOut = vi.fn();
    render(
      <AuthFailureState
        isDevelopmentBypass
        onSignIn={() => undefined}
        onSignOut={onSignOut}
      />,
    );
    expect(
      screen.getByRole('heading', {
        name: 'Development bypass has no bearer token',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('offers sign-in after a real session failure', () => {
    const onSignIn = vi.fn();
    render(
      <AuthFailureState
        isDevelopmentBypass={false}
        onSignIn={onSignIn}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'Sign in again' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('omits the sign-out action when no handler is supplied', () => {
    render(
      <AuthFailureState
        isDevelopmentBypass
        onSignIn={() => undefined}
      />,
    );
    expect(
      screen.queryByRole('button', { name: 'Sign out' }),
    ).not.toBeInTheDocument();
  });
});
