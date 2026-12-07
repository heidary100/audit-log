import { describe, expect, it, vi } from 'vitest';
import { BatchesController } from './batches.controller.js';
import type { BatchQueryService } from './batch-query.service.js';

const UUID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';

describe('BatchesController', () => {
  it('parses canonical path parameters before calling the service', async () => {
    const get = vi.fn(async () => ({ status: 'COMPLETE' }));
    const controller = new BatchesController({ get } as unknown as BatchQueryService);
    await controller.get('admin-console', UUID);
    expect(get).toHaveBeenCalledWith('admin-console', UUID);
  });

  it.each([
    ['uppercase producer', 'Admin-Console', UUID],
    ['invalid batch', 'admin-console', 'NOT-A-UUID'],
  ])('rejects %s before the service is called', (_label, producerId, batchId) => {
    const get = vi.fn();
    const controller = new BatchesController({ get } as unknown as BatchQueryService);
    expect(() => controller.get(producerId, batchId)).toThrow();
    expect(get).not.toHaveBeenCalled();
  });
});
