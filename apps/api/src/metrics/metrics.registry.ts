import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import { AUTH_FAILURE_REASONS } from '../auth/errors.js';
import { REJECTION_REASONS } from '../validation/errors.js';

/**
 * Prometheus metrics contract from docs/messaging.md §9. Labels are bounded
 * enums only: no producer identifier, payload value, bodySha256 or
 * rejectionKey is ever a label.
 */
export const INGEST_RESULTS = ['accepted', 'duplicate', 'rejected'] as const;

export type IngestResult = (typeof INGEST_RESULTS)[number];

export const QUERY_RESOURCES = ['events', 'event', 'batch', 'unknown'] as const;

export type QueryResource = (typeof QUERY_RESOURCES)[number];

export const QUERY_STATUSES = [200, 400, 401, 403, 404, 405, 429, 500, 503] as const;

export const QUERY_OUTCOMES = ['success', 'error'] as const;

export type QueryOutcome = (typeof QUERY_OUTCOMES)[number];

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

export const ingestInternalFailuresTotal = new Counter({
  name: 'audit_ingest_internal_failures_total',
  help: 'Unexpected internal consumer failures observed.',
  registers: [metricsRegistry],
});

export const processUptimeSeconds = new Gauge({
  name: 'audit_process_uptime_seconds',
  help: 'Process uptime in seconds, refreshed on every scrape.',
  registers: [metricsRegistry],
});

export const queryRequestsTotal = new Counter({
  name: 'audit_query_requests_total',
  help: 'Query API requests by bounded resource, status and outcome.',
  labelNames: ['resource', 'status', 'outcome'],
  registers: [metricsRegistry],
});

export const queryDurationSeconds = new Histogram({
  name: 'audit_query_duration_seconds',
  help: 'Query API request duration in seconds by bounded resource.',
  labelNames: ['resource'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

export const authFailuresTotal = new Counter({
  name: 'audit_auth_failures_total',
  help: 'Authentication failures by bounded reason.',
  labelNames: ['reason'],
  registers: [metricsRegistry],
});

export const queryRateLimitedTotal = new Counter({
  name: 'audit_query_rate_limited_total',
  help: 'Requests rejected by the pre-authentication query throttle.',
  registers: [metricsRegistry],
});

/** Bounded Phase 2 policy-attestation gate outcome labels. */
export const POLICY_ATTESTATION_RESULTS = [
  'success',
  'failure',
  'timeout',
  'error',
] as const;

export type PolicyAttestationResultLabel =
  (typeof POLICY_ATTESTATION_RESULTS)[number];

export const policyAttestationTotal = new Counter({
  name: 'audit_policy_attestation_total',
  help: 'Policy-attestation startup gate outcomes by bounded result.',
  labelNames: ['result'],
  registers: [metricsRegistry],
});

export const policyVerifierReady = new Gauge({
  name: 'audit_policy_verifier_ready',
  help: '1 while the policy verifier loop is started and holds its lock.',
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
ingestInternalFailuresTotal.inc(0);

// Bounded query series so the first scrape is complete.
for (const resource of QUERY_RESOURCES) {
  for (const status of QUERY_STATUSES) {
    const outcome: QueryOutcome = status === 200 ? 'success' : 'error';
    queryRequestsTotal.inc({ resource, status: String(status), outcome }, 0);
  }
  queryDurationSeconds.observe({ resource }, 0);
}
for (const reason of AUTH_FAILURE_REASONS) {
  authFailuresTotal.inc({ reason }, 0);
}
queryRateLimitedTotal.inc(0);
for (const result of POLICY_ATTESTATION_RESULTS) {
  policyAttestationTotal.inc({ result }, 0);
}
policyVerifierReady.set(0);

collectDefaultMetrics({ register: metricsRegistry });
