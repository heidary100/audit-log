import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../http/public-route.js';
import { metricsRegistry, processUptimeSeconds } from '../metrics/metrics.registry.js';

/**
 * Prometheus text exposition. Unauthenticated by design: operations must
 * restrict network access to the monitoring network (docs/api.md §2).
 * Broker queue depths come from RabbitMQ's own Prometheus endpoint, not here.
 */
@Controller()
export class MetricsController {
  @Public()
  @Get('metrics')
  async metrics(@Res() res: Response): Promise<void> {
    processUptimeSeconds.set(process.uptime());
    res.setHeader('Content-Type', metricsRegistry.contentType);
    res.send(await metricsRegistry.metrics());
  }
}
