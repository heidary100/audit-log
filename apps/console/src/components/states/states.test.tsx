import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EmptyState } from './EmptyState.js';
import { ErrorState } from './ErrorState.js';
import { LoadingState } from './LoadingState.js';
import { UnauthorizedState } from './UnauthorizedState.js';

describe('state components', () => {
  it('LoadingState announces a polite status', () => {
    render(<LoadingState label="Loading audit events…" />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Loading audit events…');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  it('LoadingState has a translated default label and skeleton variants', () => {
    const { rerender } = render(<LoadingState />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');

    rerender(<LoadingState label="Loading table" variant="table" />);
    expect(screen.getByTestId('table-skeleton')).toBeInTheDocument();

    rerender(<LoadingState label="Loading detail" variant="detail" />);
    expect(screen.getByTestId('detail-skeleton')).toBeInTheDocument();

    rerender(<LoadingState label="Loading batch" variant="batch" />);
    expect(screen.getByTestId('batch-skeleton')).toBeInTheDocument();
  });

  it('EmptyState renders its title, description and optional action', () => {
    render(
      <EmptyState
        title="No audit events yet"
        description="They will appear once ingested."
        action={<button type="button">Refresh</button>}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'No audit events yet' }),
    ).toBeInTheDocument();
    expect(screen.getByText('They will appear once ingested.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
  });

  it('ErrorState is an alert and triggers retry', () => {
    const onRetry = vi.fn();
    render(
      <ErrorState
        title="Could not load audit events"
        message="The API is unavailable."
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('The API is unavailable.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('UnauthorizedState distinguishes 403 from sign-in and fires actions', () => {
    const onRetry = vi.fn();
    const onSignOut = vi.fn();
    render(
      <UnauthorizedState onRetry={onRetry} onSignOut={onSignOut} />,
    );

    expect(
      screen.getByRole('heading', { name: 'Access denied' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/audit-read permission/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
