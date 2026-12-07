import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

describe('HealthController', () => {
  let controller: HealthController;
  const readyMock = vi.fn();

  beforeEach(async () => {
    readyMock.mockReset();
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: HealthService,
          useValue: { live: () => ({ status: 'ok' as const }), isDatabaseReady: readyMock },
        },
      ],
    }).compile();
    controller = moduleRef.get(HealthController);
  });

  it('GET /health/live always reports ok', () => {
    expect(controller.live()).toEqual({ status: 'ok' });
  });

  it('GET /health/ready returns 200 {status:"ok"} when the database answers', async () => {
    readyMock.mockResolvedValue(true);
    const res = {
      status: vi.fn(),
      setHeader: vi.fn(),
    } as unknown as Parameters<typeof controller.ready>[0];
    const body = await controller.ready(res);
    expect(body).toEqual({ status: 'ok' });
    expect(res.status).not.toHaveBeenCalled();
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('GET /health/ready returns a 503 problem+json body when the database is down', async () => {
    readyMock.mockResolvedValue(false);
    const res = {
      status: vi.fn(),
      setHeader: vi.fn(),
    } as unknown as Parameters<typeof controller.ready>[0];
    const body = await controller.ready(res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/problem+json');
    expect(body).toEqual({
      type: 'about:blank',
      title: 'PostgreSQL unreachable',
      status: 503,
      detail: 'Readiness probe failed: the database did not answer SELECT 1 in time.',
    });
  });
});
