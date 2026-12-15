import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogoMark } from './icons.js';
import { PageHeader } from './layout/PageHeader.js';
import { EmptyState } from './states/EmptyState.js';
import { ErrorState } from './states/ErrorState.js';
import { UnauthorizedState } from './states/UnauthorizedState.js';
import { Badge } from './ui/Badge.js';
import { Button } from './ui/Button.js';
import { CopyButton } from './ui/CopyButton.js';
import { LtrToken } from './ui/LtrToken.js';
import {
  BatchSkeleton,
  DetailSkeleton,
  TableSkeleton,
} from './ui/Skeleton.js';
import { LanguageProvider } from '../i18n/LanguageContext.js';
import { NotFoundRoute } from '../routes/NotFoundRoute.js';

describe('primitive optional-content branches', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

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

  it('renders LogoMark and allows prop overrides', () => {
    render(<LogoMark width={32} />);
    const svg = document.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('width', '32');
  });

  it('renders Button, Badge, LtrToken and Skeleton variants', () => {
    render(
      <div>
        <Button variant="secondary" size="sm">
          Secondary
        </Button>
        <Badge variant="info">INFO</Badge>
        <LtrToken className="text-xs">2026-12-05T09:50:00Z</LtrToken>
        <TableSkeleton />
        <DetailSkeleton />
        <BatchSkeleton />
      </div>,
    );
    expect(screen.getByRole('button', { name: 'Secondary' })).toBeInTheDocument();
    expect(screen.getByText('INFO')).toBeInTheDocument();
    const token = screen.getByText('2026-12-05T09:50:00Z');
    expect(token).toHaveAttribute('dir', 'ltr');
    expect(screen.getByTestId('table-skeleton')).toBeInTheDocument();
    expect(screen.getByTestId('detail-skeleton')).toBeInTheDocument();
    expect(screen.getByTestId('batch-skeleton')).toBeInTheDocument();
  });

  it('copies read-only values, resets confirmation timer, and cleans up on unmount', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const view = render(
      <CopyButton
        value="event-123"
        label="Copy ID"
        copiedLabel="Copied ID"
        className="custom-copy"
      />,
    );

    const button = screen.getByRole('button', { name: 'Copy ID' });
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('event-123');
    expect(screen.getByRole('button', { name: 'Copied ID' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Copied ID');

    // Trigger a second copy before timer expires to verify previous timer reset.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copied ID' }));
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(1_800);
    });
    expect(screen.getByRole('button', { name: 'Copy ID' })).toBeInTheDocument();

    // Trigger copy and unmount while timer is active to verify unmount cleanup.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy ID' }));
      await Promise.resolve();
    });
    view.unmount();
  });

  it('handles unavailable or rejecting clipboard gracefully', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    const { rerender } = render(
      <CopyButton value="x" label="Copy" copiedLabel="Copied" />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    rerender(<CopyButton value="x" label="Copy" copiedLabel="Copied" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('renders the not-found route in LTR and RTL with a way back to events', () => {
    const { rerender } = render(
      <MemoryRouter>
        <NotFoundRoute />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to audit events' })).toHaveAttribute(
      'href',
      '/events',
    );

    rerender(
      <LanguageProvider initialLanguage="fa">
        <MemoryRouter>
          <NotFoundRoute />
        </MemoryRouter>
      </LanguageProvider>,
    );
    expect(
      screen.getByRole('link', { name: 'بازگشت به رویدادهای حسابرسی' }),
    ).toHaveAttribute('href', '/events');
  });
});
