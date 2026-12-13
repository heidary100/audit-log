import { describe, expect, it } from 'vitest';
import { PrometheusIngestMetrics } from './ingest-metrics.js';
import { metricsRegistry } from './metrics.registry.js';

describe('PrometheusIngestMetrics', () => {
  it('records every bounded metric without payload labels', async () => {
    const metrics = new PrometheusIngestMetrics();
    metrics.recordResult('accepted');
    metrics.recordResult('duplicate');
    metrics.recordResult('rejected');
    metrics.recordRejection('MALFORMED_JSON');
    metrics.recordRejectionDuplicate();
    metrics.recordRedactions(3);
    metrics.recordProcessing(0.012);
    metrics.recordReceiptLag(1.5);
    metrics.recordPause(true);
    metrics.recordPause(false);
    metrics.recordDependencyOutage();
    metrics.recordConnectionLossRedelivery();
    metrics.recordDeliveryCount(4);
    metrics.recordInternalFailure();
    metrics.syncRejectionBudget(7, 0.25);

    const exposition = await metricsRegistry.metrics();
    expect(exposition).toContain('audit_ingest_messages_total{result="accepted"}');
    expect(exposition).toContain('audit_ingest_rejections_total{reason="MALFORMED_JSON"}');
    expect(exposition).toContain('audit_ingest_rejection_duplicates_total 1');
    expect(exposition).toContain('audit_ingest_dependency_outages_total 1');
    expect(exposition).toContain('audit_ingest_connection_loss_redeliveries_total 1');
    expect(exposition).toContain('audit_ingest_internal_failures_total 1');
    expect(exposition).toMatch(/^audit_ingest_internal_failures_total 1$/m);
    expect(exposition).toContain('audit_ingest_processing_seconds_count');
    expect(exposition).toContain('audit_event_receipt_lag_seconds_count');
    expect(exposition).toContain('audit_ingest_delivery_count_count');
    expect(exposition).toContain('audit_rejection_store_rows 7');
    expect(exposition).toContain('audit_rejection_store_budget_ratio 0.25');
    expect(exposition).not.toContain('bodySha256');
    expect(exposition).not.toContain('rejectionKey');
  });
});
