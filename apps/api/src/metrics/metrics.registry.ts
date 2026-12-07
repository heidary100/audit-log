import { collectDefaultMetrics, Counter, Gauge, Registry } from 'prom-client';

/**
 * Prometheus metrics registry for the observability module.
 *
 * audit_ingest_* counters are placeholders initialised to 0; the real
 * ingestion counters (by outcome, by rejection reason, pause state, …) land
 * in M2 together with the AMQP consumer (docs/messaging.md §9).
 */
export const metricsRegistry = new Registry();

export const ingestEventsTotal = new Counter({
  name: 'audit_ingest_events_total',
  help: 'Total audit events accepted by the ingestion pipeline (M2).',
  registers: [metricsRegistry],
});

export const ingestRejectionsTotal = new Counter({
  name: 'audit_ingest_rejections_total',
  help: 'Total audit events rejected by the ingestion pipeline (M2).',
  registers: [metricsRegistry],
});

export const processUptimeSeconds = new Gauge({
  name: 'audit_process_uptime_seconds',
  help: 'Process uptime in seconds, refreshed on every scrape.',
  registers: [metricsRegistry],
});

// Touch the counters so they appear in the exposition from the first scrape.
ingestEventsTotal.inc(0);
ingestRejectionsTotal.inc(0);

collectDefaultMetrics({ register: metricsRegistry });
