import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.js';
import { ThemeProvider } from '../theme/ThemeContext.js';
import { BatchesRoute } from './BatchesRoute.js';

const PRODUCER = 'admin-console';
const BATCH_ID = '99999999-9999-4999-8999-999999999999';

function batchResult(overrides: Record<string, unknown> = {}): unknown {
  return {
    producerId: PRODUCER,
    batchId: BATCH_ID,
    status: 'COMPLETE',
    declaredTotal: 2,
    observedCount: 2,
    succeededCount: 1,
    failedCount: 1,
    missingCount: 0,
    overallOutcome: 'PARTIAL',
    integrityIssues: [],
    firstOccurredAt: '2026-12-05T09:00:00.000Z',
    lastOccurredAt: '2026-12-05T09:10:00.000Z',
    firstReceivedAt: '2026-12-05T09:00:01.000Z',
    lastReceivedAt: '2026-12-05T09:10:01.000Z',
    ...overrides,
  };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function problemResponse(status: number, detail?: string): Response {
  return new Response(
    JSON.stringify({ title: 'Problem', status, ...(detail ? { detail } : {}) }),
    {
      status,
      headers: { 'content-type': 'application/problem+json' },
    },
  );
}

function renderBatches(path = '/batches') {
  return render(
    <ThemeProvider initialTheme="light">
      <AuthProvider forceDevelopmentBypass>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="batches" element={<BatchesRoute />} />
            <Route
              path="batches/:producerId/:batchId"
              element={<BatchesRoute />}
            />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('BatchesRoute', () => {
  it('shows the lookup form without a request on the base route', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderBatches();
    expect(screen.getByRole('form', { name: 'Batch lookup' })).toBeInTheDocument();
    expect(screen.getByText('Look up a batch')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('validates both identifiers locally before navigating', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderBatches();

    fireEvent.click(screen.getByRole('button', { name: 'Look up batch' }));
    expect(screen.getByText('Enter the producer identifier.')).toBeInTheDocument();
    expect(screen.getByText('Enter the batch UUID.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Producer ID'), {
      target: { value: 'Bad Producer' },
    });
    expect(screen.queryByText('Enter the producer identifier.')).toBeNull();
    fireEvent.change(screen.getByLabelText('Batch ID'), {
      target: { value: 'not-a-uuid' },
    });
    expect(screen.queryByText('Enter the batch UUID.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Look up batch' }));
    expect(
      screen.getByText(/The producer identifier must be 1–64 lowercase/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The batch identifier must be a canonical lowercase UUID.'),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('navigates to the shareable route and loads the batch', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse(batchResult())));
    vi.stubGlobal('fetch', fetchMock);
    renderBatches();

    fireEvent.change(screen.getByLabelText('Producer ID'), {
      target: { value: PRODUCER },
    });
    fireEvent.change(screen.getByLabelText('Batch ID'), {
      target: { value: BATCH_ID },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Look up batch' }));

    expect(await screen.findByText('Batch identity')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `/v1/producers/${PRODUCER}/batches/${BATCH_ID}`,
    );
    expect(screen.getByDisplayValue(PRODUCER)).toBeInTheDocument();
    expect(screen.getByDisplayValue(BATCH_ID)).toBeInTheDocument();
  });

  it('rejects a malformed producer in a shared URL without a request', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderBatches(`/batches/Bad_Producer/${BATCH_ID}`);
    expect(
      screen.getByRole('heading', { name: 'Invalid batch lookup' }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Bad_Producer')).toBeInTheDocument();
  });

  it('rejects a malformed batch UUID in a shared URL without a request', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderBatches(`/batches/${PRODUCER}/not-a-uuid`);
    expect(
      screen.getByRole('heading', { name: 'Invalid batch lookup' }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the not-found state with a correction form', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(problemResponse(404))),
    );
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    expect(
      await screen.findByRole('heading', { name: 'Batch not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Batch lookup' })).toBeInTheDocument();
  });

  it('shows the authorization-denied state on 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(problemResponse(403))),
    );
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    expect(
      await screen.findByRole('heading', { name: 'Access denied' }),
    ).toBeInTheDocument();
  });

  it('shows the shared sign-in outcome on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(problemResponse(401))),
    );
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    expect(
      await screen.findByRole('heading', {
        name: 'Development bypass has no bearer token',
      }),
    ).toBeInTheDocument();
  });

  it('shows the bounded rate-limited state on 429', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ title: 'Too many requests', status: 429 }),
            {
              status: 429,
              headers: {
                'content-type': 'application/problem+json',
                'retry-after': '5',
              },
            },
          ),
        ),
      ),
    );
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    expect(
      await screen.findByRole('heading', { name: 'Too many audit requests' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('retry in 5 seconds');
  });

  it('rejects an unexpected batch response shape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({ status: 'COMPLETE' }))),
    );
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    expect(
      await screen.findByRole('heading', { name: 'Unexpected batch response' }),
    ).toBeInTheDocument();
  });

  it('shows a sanitized server error and retries the request', async () => {
    let call = 0;
    const fetchMock = vi.fn().mockImplementation(() => {
      call += 1;
      return Promise.resolve(
        call === 1
          ? problemResponse(500, 'Derivation unavailable')
          : jsonResponse(batchResult()),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);

    expect(
      await screen.findByRole('heading', {
        name: 'Could not load the batch result',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Derivation unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Batch identity')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows a generic state for an unparseable success response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response('not-json', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    expect(
      await screen.findByRole('heading', {
        name: 'Could not load the batch result',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Unexpected error while loading the batch result.'),
    ).toBeInTheDocument();
  });

  it('shows the sanitized network state when the API is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    expect(
      await screen.findByRole('heading', {
        name: 'Could not load the batch result',
      }),
    ).toBeInTheDocument();
  });

  it('shows a loading state while the request is pending', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(() => undefined)));
    renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    expect(await screen.findByText('Loading batch result…')).toBeInTheDocument();
  });

  it('ignores a success that arrives after unmount', async () => {
    let resolveFetch: ((value: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount, container } = renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    await screen.findByText('Loading batch result…');
    unmount();
    resolveFetch?.(jsonResponse(batchResult()));
    await Promise.resolve();
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('ignores an error that arrives after unmount', async () => {
    let rejectFetch: ((reason?: unknown) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((_resolve, reject) => {
            rejectFetch = reject;
          }),
      ),
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount, container } = renderBatches(`/batches/${PRODUCER}/${BATCH_ID}`);
    await screen.findByText('Loading batch result…');
    unmount();
    rejectFetch?.(problemResponse(500));
    await Promise.resolve();
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
