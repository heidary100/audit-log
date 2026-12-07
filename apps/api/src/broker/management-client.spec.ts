import { describe, expect, it, vi } from 'vitest';
import { HttpManagementClient } from './management-client.js';

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('HttpManagementClient', () => {
  it('sends authenticated PUT/POST requests', async () => {
    const fetchFn = vi.fn(async () => response(201));
    const client = new HttpManagementClient(
      'http://rabbit:15672/',
      'audit',
      'secret',
      fetchFn as never,
    );

    await client.put('/api/users/x', { password: 'p', tags: '' });
    await client.post('/api/bindings/x', { routing_key: 'k' });
    await client.delete('/api/queues/x');

    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      'http://rabbit:15672/api/users/x',
      expect.objectContaining({
        method: 'PUT',
        headers: {
          authorization: `Basic ${Buffer.from('audit:secret').toString('base64')}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ password: 'p', tags: '' }),
      }),
    );
    expect(fetchFn).toHaveBeenNthCalledWith(
      2,
      'http://rabbit:15672/api/bindings/x',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchFn).toHaveBeenNthCalledWith(
      3,
      'http://rabbit:15672/api/queues/x',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('returns parsed JSON for GET and undefined for 404', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(response(200, { value: 1 }))
      .mockResolvedValueOnce(response(404));
    const client = new HttpManagementClient('http://rabbit:15672', 'u', 'p', fetchFn as never);

    await expect(client.get<{ value: number }>('/api/value')).resolves.toEqual({ value: 1 });
    await expect(client.get('/api/missing')).resolves.toBeUndefined();
  });

  it('throws a clear error for a management API failure', async () => {
    const fetchFn = vi.fn(async () => response(400, { error: 'inequivalent arg' }));
    const client = new HttpManagementClient('http://rabbit:15672', 'u', 'p', fetchFn as never);

    await expect(client.put('/api/queues', {})).rejects.toThrow(
      /RabbitMQ management PUT \/api\/queues failed with HTTP 400/,
    );
    await expect(client.get('/api/x')).rejects.toThrow(/GET \/api\/x failed with HTTP 400/);
  });
});
