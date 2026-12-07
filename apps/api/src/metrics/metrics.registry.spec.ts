import { describe, expect, it } from 'vitest';
import { metricsRegistry } from './metrics.registry.js';

describe('metrics registry', () => {
  it('does not expose raw-body fingerprints or rejection keys as names or labels', async () => {
    const exposition = await metricsRegistry.metrics();
    expect(exposition).toContain('audit_ingest_rejections_total');
    expect(exposition).not.toContain('bodySha256');
    expect(exposition).not.toContain('rejectionKey');
    expect(exposition).not.toContain('rawBody');
  });
});
