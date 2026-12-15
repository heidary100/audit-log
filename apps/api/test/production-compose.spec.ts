import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repositoryRoot = resolve(process.cwd(), '../..');

const dockerComposeAvailable = (() => {
  const result = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  return result.status === 0;
})();

const PLACEHOLDER_ENV: Record<string, string> = {
  API_IMAGE: 'registry.example.invalid/audit-api:0.1.0',
  VERIFIER_IMAGE: 'registry.example.invalid/audit-verifier:0.1.0',
  CONSUMER_IMAGE: 'registry.example.invalid/audit-consumer:0.1.0',
  CONSOLE_IMAGE: 'registry.example.invalid/audit-console:0.1.0',
  AUDIT_READ_POLICY_HOST_PATH: '/srv/centeralize-admin-logs/config/read-policy.json',
  AUDIT_VERIFIER_PRIVATE_KEY_HOST_PATH: '/srv/centeralize-admin-logs/keys/verifier-private.pem',
  AUDIT_PUBLIC_KEYRING_HOST_PATH: '/srv/centeralize-admin-logs/keys/keyring.json',
  PRODUCER_REGISTRY_HOST_PATH: '/srv/centeralize-admin-logs/config/producer-registry.json',
};

function composeProductionJson(extraEnv: Record<string, string> = {}) {
  return spawnSync(
    'docker',
    ['compose', '--profile', 'migrate', '-f', 'docker-compose.production.yml', 'config', '--format', 'json'],
    {
      cwd: repositoryRoot,
      encoding: 'utf8',
      env: { ...process.env, ...PLACEHOLDER_ENV, ...extraEnv },
      maxBuffer: 10 * 1024 * 1024,
    },
  );
}

describe.skipIf(!dockerComposeAvailable)('root docker-compose.production.yml contract', () => {
  it('validates the four runtime workloads plus one-shot migrate profile and external network', () => {
    const result = composeProductionJson();
    expect(result.status).toBe(0);

    const parsed = JSON.parse(result.stdout) as {
      services: Record<
        string,
        {
          working_dir?: string;
          command?: string[];
          ports?: unknown[];
          cap_drop?: string[];
          read_only?: boolean;
          tmpfs?: string[];
          security_opt?: string[];
          restart?: string;
          profiles?: string[];
          environment?: Record<string, unknown>;
          volumes?: Array<{ source?: string; target?: string; read_only?: boolean }>;
          depends_on?: Record<string, { condition?: string }>;
        }
      >;
      networks: Record<string, { external?: boolean }>;
    };

    expect(Object.keys(parsed.services).sort()).toEqual([
      'centeralize-admin-logs-api',
      'centeralize-admin-logs-console',
      'centeralize-admin-logs-consumer',
      'centeralize-admin-logs-migrate',
      'centeralize-admin-logs-verifier',
    ]);
    expect(parsed.networks['audit_network']?.external).toBe(true);

    for (const service of Object.values(parsed.services)) {
      expect(service.ports ?? []).toEqual([]);
      expect(service.cap_drop).toEqual(['ALL']);
      expect(service.read_only).toBe(true);
      expect(service.security_opt).toContain('no-new-privileges:true');
    }

    const migrate = parsed.services['centeralize-admin-logs-migrate']!;
    expect(migrate.profiles).toEqual(['migrate']);
    expect(migrate.restart).toBe('no');
    expect(migrate.working_dir).toBe('/app/apps/api');
    expect(migrate.command).toEqual(['./node_modules/.bin/prisma', 'migrate', 'deploy']);

    const api = parsed.services['centeralize-admin-logs-api']!;
    expect(api.environment?.['AUDIT_READ_SCOPE']).toBe('scoped');
    expect(api.environment?.['AUDIT_READ_POLICY_FILE']).toBe('/etc/audit/read-policy.json');
    expect(api.environment).not.toHaveProperty('PRODUCER_REGISTRY_FILE');
    expect(api.environment).not.toHaveProperty('POLICY_ATTESTATION_PRIVATE_KEY_FILE');
    expect(api.environment).not.toHaveProperty('DATABASE_MIGRATION_URL');
    const apiVolumeSources = (api.volumes ?? []).map((v) => v.source);
    expect(apiVolumeSources).not.toContain(PLACEHOLDER_ENV['PRODUCER_REGISTRY_HOST_PATH']);

    const verifier = parsed.services['centeralize-admin-logs-verifier']!;
    expect(verifier.environment?.['POLICY_ATTESTATION_SAME_UID']).toBe('false');
    expect(verifier.environment?.['POLICY_ATTESTATION_VERIFIER_UID']).toBe('10003');
    expect(verifier.environment?.['POLICY_ATTESTATION_CONSUMER_UID']).toBe('10002');
    expect(verifier.environment?.['POLICY_ATTESTATION_HEALTH_HOST']).toBe('127.0.0.1');

    const consumer = parsed.services['centeralize-admin-logs-consumer']!;
    expect(consumer.depends_on?.['centeralize-admin-logs-verifier']?.condition).toBe(
      'service_healthy',
    );
    expect(consumer.environment?.['POLICY_ATTESTATION_SAME_UID']).toBe('false');
    expect(consumer.environment).not.toHaveProperty('POLICY_ATTESTATION_PRIVATE_KEY_FILE');
    expect(consumer.environment).not.toHaveProperty('AUDIT_READ_POLICY_FILE');
    const consumerVolumeSources = (consumer.volumes ?? []).map((v) => v.source);
    expect(consumerVolumeSources).not.toContain('audit-policy-verifier');
    expect(consumerVolumeSources).not.toContain(PLACEHOLDER_ENV['AUDIT_READ_POLICY_HOST_PATH']);
    const attestationsMount = (consumer.volumes ?? []).find(
      (v) => v.target === '/var/lib/audit/attestations',
    );
    expect(attestationsMount?.read_only).toBe(true);

    const consoleService = parsed.services['centeralize-admin-logs-console']!;
    expect(consoleService.tmpfs ?? []).toEqual([]);
    expect(consoleService.environment?.['PORT']).toBe('8080');
    expect(consoleService.environment?.['API_UPSTREAM']).toBe(
      'http://centeralize-admin-logs-api:3100',
    );
    expect(consoleService.environment).not.toHaveProperty('DEV_SERVER_HOST');
    expect(consoleService.environment).not.toHaveProperty('DEV_API_PROXY_TARGET');
  });

  it('fails closed when required image or host-mount variables are missing', () => {
    const res = spawnSync(
      'docker',
      ['compose', '-f', 'docker-compose.production.yml', 'config', '--quiet'],
      { cwd: repositoryRoot, encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } },
    );
    expect(res.status).not.toBe(0);
  });
});
