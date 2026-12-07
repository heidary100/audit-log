import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const rules = readFileSync(resolve(process.cwd(), '../../infra/prometheus/audit-alerts.yml'), 'utf8');

describe('Prometheus alert rules', () => {
  it('covers the documented alert conditions without claiming a pager', () => {
    for (const alert of [
      'AuditConflictingEventId',
      'AuditProductNotAuthorized',
      'AuditProducerIdentityFailure',
      'AuditIngestionSustainedPause',
      'AuditRejectionStorePressure',
      'AuditDuplicateRejections',
      'AuditConnectionLossRedeliveries',
      'AuditDeliveryCountPressure',
      'AuditDlqDepth',
    ]) {
      expect(rules).toContain(`alert: ${alert}`);
    }
    expect(rules).toContain('audit_ingest_rejections_total{reason="CONFLICTING_EVENT_ID"}');
    expect(rules).toContain('audit_rejection_store_budget_ratio > 0.8');
    expect(rules).toContain('> 16');
    expect(rules).not.toMatch(/pagerduty|opsgenie|http_config/i);
  });
});
