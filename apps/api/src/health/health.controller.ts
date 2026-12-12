import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../http/public-route.js';
import { HealthService } from './health.service.js';

export interface HealthStatusBody {
  status: 'ok';
}

export interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail: string;
}

const NOT_READY_BODY: ProblemBody = {
  type: 'about:blank',
  title: 'PostgreSQL unreachable',
  status: HttpStatus.SERVICE_UNAVAILABLE,
  detail: 'Readiness probe failed: the database did not answer SELECT 1 in time.',
};

@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get('live')
  live(): HealthStatusBody {
    return this.healthService.live();
  }

  @Public()
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<HealthStatusBody | ProblemBody> {
    const ready = await this.healthService.isDatabaseReady();
    if (!ready) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
      res.setHeader('Content-Type', 'application/problem+json');
      return NOT_READY_BODY;
    }
    return { status: 'ok' };
  }
}
