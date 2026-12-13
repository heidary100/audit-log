import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Source guard for the read-only fingerprint helper. The behavioral
 * fingerprint function is covered by `policy-verifier-probe.spec.ts`; this
 * test keeps the CLI from growing a mutation or secret-loading path.
 */
describe('policy-attestation fingerprint helper isolation', () => {
  const script = readFileSync(
    resolve(process.cwd(), 'scripts/policy-attestation-fingerprint.ts'),
    'utf8',
  );

  it('uses the read-only observation path', () => {
    expect(script).toContain('observePolicyBinding');
    expect(script).toContain('createPolicyService');
    expect(script).toContain('policyFingerprint');
  });

  it('does not load private keys or mutate policy/topology', () => {
    expect(script).not.toMatch(
      /loadPrivateSigningKey|createPolicy\(|deletePolicy\(|createQueue\(|deleteQueue\(|\.put\(|\.post\(|\.delete\(/,
    );
  });
});
