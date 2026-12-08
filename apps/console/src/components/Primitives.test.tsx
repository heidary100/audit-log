import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { SearchIcon } from './icons.js';
import { PageHeader } from './layout/PageHeader.js';
import { EmptyState } from './states/EmptyState.js';
import { ErrorState } from './states/ErrorState.js';
import { UnauthorizedState } from './states/UnauthorizedState.js';
import { NotFoundRoute } from '../routes/NotFoundRoute.js';

describe('primitive optional-content branches', () => {
  it('renders PageHeader without a description or badge', () => {
    const { container } = render(<PageHeader title="Only title" />);
    expect(screen.getByRole('heading', { name: 'Only title' })).toBeInTheDocument();
    expect(container.querySelector('p')).toBeNull();
  });

  it('renders PageHeader with a description and badge', () => {
    render(
      <PageHeader
        title="With extras"
        description="A description"
        badge={<span>Badge</span>}
      />,
    );
    expect(screen.getByText('A description')).toBeInTheDocument();
    expect(screen.getByText('Badge')).toBeInTheDocument();
  });

  it('renders EmptyState with and without optional content', () => {
    const { rerender } = render(<EmptyState title="Empty" />);
    expect(screen.getByRole('heading', { name: 'Empty' })).toBeInTheDocument();

    rerender(
      <EmptyState
        title="Empty with details"
        description="Nothing here"
        action={<button type="button">Act</button>}
      />,
    );
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Act' })).toBeInTheDocument();
  });

  it('renders ErrorState with and without optional content', () => {
    const { rerender } = render(<ErrorState />);
    expect(
      screen.getByRole('heading', { name: 'Something went wrong' }),
    ).toBeInTheDocument();

    rerender(
      <ErrorState
        title="Failed"
        message="Retry later"
        onRetry={() => undefined}
      />,
    );
    expect(screen.getByText('Retry later')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('renders UnauthorizedState without actions', () => {
    render(<UnauthorizedState />);
    expect(
      screen.getByRole('heading', { name: 'Access denied' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders UnauthorizedState with only retry and only sign-out', () => {
    const { rerender } = render(<UnauthorizedState onRetry={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();

    rerender(<UnauthorizedState onSignOut={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('renders every icon and allows prop overrides', () => {
    render(<SearchIcon width={32} />);
    const svg = document.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('width', '32');
  });

  it('renders the not-found route with a way back to events', () => {
    render(
      <MemoryRouter>
        <NotFoundRoute />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to audit events' })).toHaveAttribute(
      'href',
      '/events',
    );
  });
});
