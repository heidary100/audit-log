import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import { REJECTION_REASONS } from '../validation/errors.js';

/**
 * Prometheus metrics contract from docs/messaging.md §9. Labels are bounded
 * enums only: no producer identifier, payload value, bodySha256 or
 * rejectionKey is ever a label.
 */
export const INGEST_RESULTS = ['accepted', 'duplicate', 'rejected'] as const;

export type IngestResult = (typeof INGEST_RESULTS)[number];

export const metricsRegistry = new Registry();

export const ingestMessagesTotal = new Counter({
  name: 'audit_ingest_messages_total',
  help: 'Ingestion deliveries by final result.',
  labelNames: ['result'],
  registers: [metricsRegistry],
});

export const ingestRejectionsTotal = new Counter({
  name: 'audit_ingest_rejections_total',
  help: 'Classified rejections by documented reason.',
  labelNames: ['reason'],
  registers: [metricsRegistry],
});

export const ingestPaused = new Gauge({
  name: 'audit_ingest_paused',
  help: '1 while the consumer is paused for a dependency/storage/budget outage.',
  registers: [metricsRegistry],
});

export const ingestDependencyOutagesTotal = new Counter({
  name: 'audit_ingest_dependency_outages_total',
  help: 'Dependency or storage outage pause transitions.',
  registers: [metricsRegistry],
});

export const ingestProcessingSeconds = new Histogram({
  name: 'audit_ingest_processing_seconds',
  help: 'Delivery processing time in seconds.',
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

export const eventReceiptLagSeconds = new Histogram({
  name: 'audit_event_receipt_lag_seconds',
  help: 'receivedAt minus occurredAt for accepted events, in seconds.',
  buckets: [0.1, 1, 5, 30, 60, 300, 3600, 86400],
  registers: [metricsRegistry],
});

export const redactionsTotal = new Counter({
  name: 'audit_redactions_total',
  help: 'Masked or removed values across accepted and rejected payloads.',
  registers: [metricsRegistry],
});

export const rejectionStoreRows = new Gauge({
  name: 'audit_rejection_store_rows',
  help: 'Current single-instance rejection-store row count.',
  registers: [metricsRegistry],
});

export const rejectionStoreBudgetRatio = new Gauge({
  name: 'audit_rejection_store_budget_ratio',
  help: 'Maximum of row and byte budget ratios.',
  registers: [metricsRegistry],
});

export const rejectionDuplicatesTotal = new Counter({
  name: 'audit_ingest_rejection_duplicates_total',
  help: 'Redeliveries absorbed by an existing stable rejection identity.',
  registers: [metricsRegistry],
});

export const connectionLossRedeliveriesTotal = new Counter({
  name: 'audit_ingest_connection_loss_redeliveries_total',
  help: 'Redeliveries observed after broker connection loss.',
  registers: [metricsRegistry],
});

export const deliveryCount = new Histogram({
  name: 'audit_ingest_delivery_count',
  help: 'RabbitMQ delivery count at consumption time.',
  buckets: [1, 2, 3, 5, 8, 10, 15, 16, 20, 25],
  registers: [metricsRegistry],
});

export const processUptimeSeconds = new Gauge({
  name: 'audit_process_uptime_seconds',
  help: 'Process uptime in seconds, refreshed on every scrape.',
  registers: [metricsRegistry],
});

// Touch every bounded series so the exposition is complete from the first scrape.
for (const result of INGEST_RESULTS) {
  ingestMessagesTotal.inc({ result }, 0);
}
for (const reason of REJECTION_REASONS) {
  ingestRejectionsTotal.inc({ reason }, 0);
}
ingestPaused.set(0);
ingestDependencyOutagesTotal.inc(0);
redactionsTotal.inc(0);
rejectionStoreRows.set(0);
rejectionStoreBudgetRatio.set(0);
rejectionDuplicatesTotal.inc(0);
connectionLossRedeliveriesTotal.inc(0);

collectDefaultMetrics({ register: metricsRegistry });
