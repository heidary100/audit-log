import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMediaQuery } from './useMediaQuery.js';

interface MatchMediaHarness {
  readonly emit: (matches: boolean) => void;
  readonly removeEventListener: ReturnType<typeof vi.fn>;
}

function installMatchMedia(initial: boolean): MatchMediaHarness {
  let listener: ((event: MediaQueryListEvent) => void) | null = null;
  const removeEventListener = vi.fn();
  const media = {
    matches: initial,
    media: '(min-width: 768px)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(
      (_type: string, callback: (event: MediaQueryListEvent) => void) => {
        listener = callback;
      },
    ),
    removeEventListener,
    dispatchEvent: vi.fn(),
  };
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn(() => media),
  });
  return {
    emit: (matches) => {
      listener?.({ matches } as MediaQueryListEvent);
    },
    removeEventListener,
  };
}

function removeMatchMedia(): void {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: undefined,
  });
}

function MediaProbe() {
  const desktop = useMediaQuery('(min-width: 768px)');
  return <span>{desktop ? 'desktop' : 'narrow'}</span>;
}

afterEach(() => {
  removeMatchMedia();
});

describe('useMediaQuery', () => {
  it('reads the current match and follows change events', () => {
    const harness = installMatchMedia(false);
    render(<MediaProbe />);
    expect(screen.getByText('narrow')).toBeInTheDocument();

    act(() => {
      harness.emit(true);
    });
    expect(screen.getByText('desktop')).toBeInTheDocument();
  });

  it('removes the change listener on unmount', () => {
    const harness = installMatchMedia(true);
    const { unmount } = render(<MediaProbe />);
    unmount();
    expect(harness.removeEventListener).toHaveBeenCalledWith(
      'change',
      expect.any(Function),
    );
  });

  it('treats a renderer without matchMedia as desktop', () => {
    removeMatchMedia();
    render(<MediaProbe />);
    expect(screen.getByText('desktop')).toBeInTheDocument();
  });
});
