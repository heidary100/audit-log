import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bootstrapAuthTransaction } from './auth/bootstrap.js';
import { redirectToCanonicalDevelopmentOrigin } from './lib/development-origin.js';

vi.mock('./App.js', () => ({
  App: () => <div>App mounted</div>,
}));
vi.mock('./auth/AuthContext.js', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('./theme/ThemeContext.js', () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('./auth/bootstrap.js', () => ({
  bootstrapAuthTransaction: vi.fn(() => ({ kind: 'standard' })),
}));
vi.mock('./lib/development-origin.js', () => ({
  redirectToCanonicalDevelopmentOrigin: vi.fn(() => false),
}));

beforeEach(() => {
  vi.resetModules();
  vi.mocked(redirectToCanonicalDevelopmentOrigin).mockReturnValue(false);
  document.body.innerHTML = '<div id="root"></div>';
});

describe('main entry point', () => {
  it('bootstraps auth and mounts the application into #root', async () => {
    await import('./main.js');
    await waitFor(() => {
      expect(document.getElementById('root')?.textContent).toContain('App mounted');
    });
    expect(bootstrapAuthTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not initialize auth when redirecting to the canonical origin', async () => {
    vi.mocked(redirectToCanonicalDevelopmentOrigin).mockReturnValue(true);
    await import('./main.js');
    expect(bootstrapAuthTransaction).not.toHaveBeenCalled();
    expect(document.getElementById('root')?.textContent).toBe('');
  });

  it('fails closed when #root is missing', async () => {
    document.body.innerHTML = '';
    await expect(import('./main.js')).rejects.toThrow(
      'Root element #root was not found in index.html',
    );
  });
});
