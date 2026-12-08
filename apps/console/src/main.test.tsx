import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bootstrapAuthTransaction } from './auth/bootstrap.js';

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

beforeEach(() => {
  vi.resetModules();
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

  it('fails closed when #root is missing', async () => {
    document.body.innerHTML = '';
    await expect(import('./main.js')).rejects.toThrow(
      'Root element #root was not found in index.html',
    );
  });
});
