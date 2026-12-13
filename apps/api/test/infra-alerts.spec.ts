import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const rules = readFileSync(resolve(process.cwd(), '../../infra/prometheus/audit-alerts.yml'), 'utf8');
const dashboard = readFileSync(
  resolve(process.cwd(), '../../infra/grafana/dashboards/audit-development-overview.json'),
  'utf8',
);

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
      'AuditInternalConsumerFailures',
      'AuditDlqDepth',
    ]) {
      expect(rules).toContain(`alert: ${alert}`);
    }
    expect(rules).toContain('audit_ingest_rejections_total{reason="CONFLICTING_EVENT_ID"}');
    expect(rules).toContain('increase(audit_ingest_internal_failures_total[5m]) > 0');
    expect(rules).toContain('rabbitmq_queue_messages{queue="audit.events.dlq"} > 0');
    expect(rules).toContain('audit_rejection_store_budget_ratio > 0.8');
    expect(rules).toContain('> 16');
    expect(rules).not.toMatch(/pagerduty|opsgenie|http_config/i);
  });

  it('adds only a count panel for internal failures', () => {
    const parsed = JSON.parse(dashboard) as {
      panels: { targets?: { expr?: string }[] }[];
    };
    const expressions = parsed.panels.flatMap((panel) =>
      (panel.targets ?? []).map((target) => target.expr ?? ''),
    );
    expect(expressions).toContain(
      'sum(increase(audit_ingest_internal_failures_total[1h]))',
    );
    expect(dashboard).not.toMatch(/message body|payload preview|dlq message/i);
  });
});
