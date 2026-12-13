import { describe, expect, it } from 'vitest';
import { metricsRegistry } from './metrics.registry.js';

describe('metrics registry', () => {
  it('does not expose raw-body fingerprints or rejection keys as names or labels', async () => {
    const exposition = await metricsRegistry.metrics();
    expect(exposition).toContain('audit_ingest_rejections_total');
    expect(exposition).toContain('audit_ingest_internal_failures_total');
    expect(exposition).toMatch(/^audit_ingest_internal_failures_total 0$/m);
    expect(exposition).toContain('audit_policy_attestation_total');
    expect(exposition).toContain('audit_policy_verifier_ready');
    expect(exposition).toMatch(
      /^audit_policy_attestation_total\{result="success"\} 0$/m,
    );
    expect(exposition).toMatch(
      /^audit_policy_attestation_total\{result="failure"\} 0$/m,
    );
    expect(exposition).toMatch(
      /^audit_policy_attestation_total\{result="timeout"\} 0$/m,
    );
    expect(exposition).toMatch(
      /^audit_policy_attestation_total\{result="error"\} 0$/m,
    );
    expect(exposition).toMatch(/^audit_policy_verifier_ready 0$/m);
    expect(exposition).not.toContain('bodySha256');
    expect(exposition).not.toContain('rejectionKey');
    expect(exposition).not.toContain('rawBody');
  });
});
