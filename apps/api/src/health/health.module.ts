import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';
import { MetricsController } from '../metrics/metrics.controller.js';

/**
 * Observability endpoints: GET /health/live, GET /health/ready, GET /metrics.
 * Readiness checks PostgreSQL only — never RabbitMQ (docs/api.md §2).
 */
@Module({
  controllers: [HealthController, MetricsController],
  providers: [HealthService],
})
export class HealthModule {}
