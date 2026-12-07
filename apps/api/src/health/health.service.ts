import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

/** Readiness probe timeout: SELECT 1 must answer within this window. */
const PROBE_TIMEOUT_MS = 2000;

/** Liveness and readiness probes for the observability module. */
@Injectable()
export class HealthService {
  private readonly prisma: PrismaService;

  constructor(prisma: PrismaService) {
    this.prisma = prisma;
  }

  live(): { status: 'ok' } {
    // The process is running and the event loop responds. No dependencies.
    return { status: 'ok' };
  }

  /**
   * Readiness checks PostgreSQL only (SELECT 1 through Prisma + the pg
   * adapter). RabbitMQ is deliberately NOT part of readiness: a broker
   * outage must not take the read API out of service (docs/api.md §2).
   * A refused connection rejects the query rather than hanging, so both the
   * rejection and the probe timeout resolve to `false`.
   */
  async isDatabaseReady(): Promise<boolean> {
    const probe = this.prisma
      .$queryRaw`SELECT 1`
      .then(() => true as const)
      .catch(() => false as const);

    let resolveTimeout!: (value: false) => void;
    const timeout = new Promise<false>((resolve) => {
      resolveTimeout = resolve;
    });
    const timer = setTimeout(() => resolveTimeout(false), PROBE_TIMEOUT_MS);

    try {
      return await Promise.race([probe, timeout]);
    } finally {
      // Do not leave a dangling timer (and its event-loop handle) behind when
      // the probe settles first.
      clearTimeout(timer);
    }
  }
}
