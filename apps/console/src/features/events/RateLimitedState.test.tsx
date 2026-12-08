import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimitedError } from '../../api/errors.js';
import {
  RATE_LIMIT_DISPLAY_CAP_SECONDS,
  RateLimitedState,
} from './RateLimitedState.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('RateLimitedState', () => {
  it('caps a long Retry-After and counts down with a bounded timer', () => {
    const error = new RateLimitedError(null, 120);
    render(<RateLimitedState error={error} onRetry={() => undefined} />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      `retry in ${String(RATE_LIMIT_DISPLAY_CAP_SECONDS)} seconds`,
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      `retry in ${String(RATE_LIMIT_DISPLAY_CAP_SECONDS - 1)} seconds`,
    );
  });

  it('offers manual retry when no usable Retry-After exists', () => {
    const error = new RateLimitedError(null, null);
    render(<RateLimitedState error={error} onRetry={() => undefined} />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Wait a moment, then retry.',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).not.toBeDisabled();
  });

  it('offers retry after an elapsed zero-second window', () => {
    const error = new RateLimitedError(null, 0);
    render(<RateLimitedState error={error} onRetry={() => undefined} />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'requested retry window has elapsed',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).not.toBeDisabled();
  });
});
