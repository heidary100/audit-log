import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Phase 2 task 7.4 source-order guard. The behavioral gate/readiness tests and
 * the disposable broker suite prove the gate works; this guard proves the
 * runtime entrypoint is wired so the gate runs before any AMQP consumer is
 * constructed or started and cannot be bypassed by a second startup path.
 */
describe('consumer entrypoint startup order', () => {
  const source = readFileSync(resolve(process.cwd(), 'scripts/consumer.ts'), 'utf8');

  it('strips operator credentials before configuration or gate work', () => {
    const strip = source.indexOf('stripConsumerOperatorEnvironment(process.env)');
    const validate = source.indexOf('validateConsumerEnv(process.env)');
    expect(strip).toBeGreaterThanOrEqual(0);
    expect(validate).toBeGreaterThanOrEqual(0);
    expect(strip).toBeLessThan(validate);
  });

  it('runs the authoritative policy-attestation gate before the consumer exists', () => {
    const gate = source.indexOf('await runConsumerPolicyAttestationGate(');
    const consumerConstruction = source.indexOf('new IngestionConsumer(');
    const consumerStart = source.indexOf('await consumer.start()');
    const adapter = source.indexOf('createAmqplibConsumerAdapter()');
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(consumerConstruction).toBeGreaterThanOrEqual(0);
    expect(consumerStart).toBeGreaterThanOrEqual(0);
    expect(adapter).toBeGreaterThanOrEqual(0);
    expect(gate).toBeLessThan(consumerConstruction);
    expect(gate).toBeLessThan(adapter);
    expect(gate).toBeLessThan(consumerStart);
  });

  it('marks attestation success and gates readiness on it', () => {
    const gate = source.indexOf('await runConsumerPolicyAttestationGate(');
    const attested = source.indexOf('policyAttested = true;');
    const readiness = source.indexOf('isPolicyAttested: () => policyAttested');
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(attested).toBeGreaterThan(gate);
    expect(readiness).toBeGreaterThan(attested);
  });

  it('does not run the old B1 one-shot gate as a second prerequisite', () => {
    expect(source).not.toMatch(/runPolicyVerificationGate|broker-policy\.ts/);
  });
});
