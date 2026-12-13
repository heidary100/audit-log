import { expect, test } from '@playwright/test';
import {
  CONSUMER_METRICS_URL,
  CONSUMER_READY_URL,
  VERIFIER_LIVE_URL,
  VERIFIER_METRICS_URL,
  VERIFIER_READY_URL,
} from './support/endpoints.ts';
import { getOrFail } from './support/http.ts';

/**
 * Phase 2 gate acceptance: the mandatory policy-attestation gate must be
 * genuinely satisfied by the Playwright harness, not bypassed.
 *
 * The suite starts a real verifier and a real consumer through `webServer`.
 * These assertions prove the verifier is ready, the consumer is ready only
 * after a verified success attestation, and the metrics expose that success.
 * They use the Playwright request context directly so they do not depend on
 * browser state or exact timing/count formatting.
 */

function counterValue(
  body: string,
  name: string,
  labels: string,
): number | null {
  const pattern = new RegExp(
    `^${name}\\{${labels}\\}\\s+(\\d+(?:\\.\\d+)?)$`,
    'm',
  );
  const match = pattern.exec(body);
  if (match === null) return null;
  const raw = match[1];
  return raw === undefined ? null : Number(raw);
}

test.describe('Phase 2 policy-attestation gate', () => {
  test('the verifier health endpoints report live and ready', async ({
    request,
  }) => {
    const live = await getOrFail(
      request,
      VERIFIER_LIVE_URL,
      'Policy verifier liveness',
    );
    expect(live.status()).toBe(200);

    const ready = await getOrFail(
      request,
      VERIFIER_READY_URL,
      'Policy verifier readiness',
    );
    expect(
      ready.status(),
      'The verifier must hold the lock and run its loop before attesting.',
    ).toBe(200);
    const readyBody = (await ready.json()) as { status?: unknown };
    expect(readyBody.status).toBe('ok');
  });

  test('the consumer is ready only with a verified success attestation', async ({
    request,
  }) => {
    const ready = await getOrFail(
      request,
      CONSUMER_READY_URL,
      'Attested consumer readiness',
    );
    expect(
      ready.status(),
      'The consumer must report ready only after the Phase 2 gate produced a verified success.',
    ).toBe(200);
    const readyBody = (await ready.json()) as { status?: unknown };
    expect(readyBody.status).toBe('ok');
  });

  test('consumer metrics record a successful attestation', async ({
    request,
  }) => {
    const metrics = await getOrFail(
      request,
      CONSUMER_METRICS_URL,
      'Attested consumer metrics',
    );
    expect(metrics.status()).toBe(200);
    const body = await metrics.text();

    const success = counterValue(
      body,
      'audit_policy_attestation_total',
      'result="success"',
    );
    expect(
      success,
      'The consumer must report at least one success attestation; a failure-only state means the gate did not pass.',
    ).not.toBeNull();
    expect(success ?? 0).toBeGreaterThan(0);
  });

  test('verifier metrics report the loop as ready', async ({ request }) => {
    const metrics = await getOrFail(
      request,
      VERIFIER_METRICS_URL,
      'Policy verifier metrics',
    );
    expect(metrics.status()).toBe(200);
    const body = await metrics.text();
    expect(body).toMatch(/^audit_policy_verifier_ready 1$/m);
  });
});
