import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONSUMER_PERMISSIONS,
  POLICY_MANAGER_PERMISSIONS,
  PRODUCER_PERMISSIONS,
} from '../../src/broker/bootstrap.js';
import { PolicyAuditJournal } from '../../src/broker/policy-audit.js';
import type { PolicyOperatorConfig } from '../../src/broker/policy-config.js';
import { PolicyService } from '../../src/broker/policy-service.js';
import { loadDisposableEnvironment, type DisposableEnvironment } from './guard.js';
import {
  createIngestTopology,
  createOperatorPolicy,
  createPolicy,
  createUser,
  createExchange,
  createQueue,
  deleteQueue,
  bindQueue,
  deleteOperatorPolicy,
  deletePolicy,
  deleteUser,
  escapePattern,
  listPolicies,
  management,
  publish,
  queueMessages,
  queueStats,
  setPermissions,
  unique,
  waitFor,
} from './helpers.js';

const env: DisposableEnvironment = loadDisposableEnvironment();
const admin = management(env);
const auditDirectory = mkdtempSync(join(tmpdir(), 'disposable-policy-audit-'));
beforeAll(async () => {
  // The settlement restart test may run before this file and wipe the tmpfs
  // broker state. Re-seed the synthetic policy-manager account idempotently.
  const username = process.env['DISPOSABLE_RABBITMQ_POLICY_MANAGER_USER'];
  const password = process.env['DISPOSABLE_RABBITMQ_POLICY_MANAGER_PASSWORD'];
  if (username !== undefined && password !== undefined) {
    await createUser(admin, username, password, 'policymaker');
    await setPermissions(admin, username, POLICY_MANAGER_PERMISSIONS);
  }
});
afterAll(() => {
  rmSync(auditDirectory, { recursive: true, force: true });
});
const approved = {
  'delayed-retry-type': 'failed',
  'delayed-retry-min': 1000,
  'delayed-retry-max': 30000,
};

function config(queue: string, overrides: Partial<PolicyOperatorConfig> = {}): PolicyOperatorConfig {
  return {
    mode: 'init',
    managementUrl: env.managementUrl,
    credentials: { username: env.adminUser, password: env.adminPassword },
    vhost: '/',
    queue,
    managedPolicyName: unique('it.managed-policy'),
    managedPattern: `^${escapePattern(queue)}$`,
    managedPriority: 10,
    applyTo: 'quorum_queues',
    delayedRetryType: 'failed',
    delayedRetryMinMs: 1000,
    delayedRetryMaxMs: 30000,
    deliveryLimit: 20,
    dlx: 'audit.events.dlx',
    dlqRoutingKey: 'audit.event.v1.dlq',
    maxLength: 100000,
    maxLengthBytes: 104857600,
    ownershipAllowlist: [],
    approvedQueues: [],
    approvalReference: undefined,
    auditFilePath: join(auditDirectory, `${unique('audit')}.jsonl`),
    ...overrides,
  };
}

function service(
  policyConfig: PolicyOperatorConfig,
  client: ReturnType<typeof management> = admin,
): PolicyService {
  return new PolicyService({
    client,
    config: policyConfig,
    journal: new PolicyAuditJournal(policyConfig.auditFilePath),
    sleeper: { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
    verificationAttempts: 60,
    verificationDelayMs: 500,
  });
}

function auditRecords(path: string): { result: string }[] {
  return readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { result: string });
}

describe('disposable policy application', () => {
  it('creates the managed policy without deleting the queue or its messages', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    await publish(
      env,
      topology.exchange,
      topology.routingKey,
      Buffer.from(JSON.stringify({ eventId: unique('event') })),
    );
    await waitFor(
      async () => ((await queueMessages(admin, topology.queue)) === 1 ? true : undefined),
      10_000,
      100,
    );
    expect(await queueMessages(admin, topology.queue)).toBe(1);

    const policyConfig = config(topology.queue, {
      dlx: topology.dlx,
      dlqRoutingKey: 'dead',
    });
    const result = await service(policyConfig).apply();

    expect(result.plan.action).toBe('create');
    const policies = await listPolicies(admin);
    const created = policies.find((entry) => entry.name === policyConfig.managedPolicyName);
    expect(created?.definition).toEqual(approved);
    expect(await queueMessages(admin, topology.queue)).toBe(1);
    expect(auditRecords(policyConfig.auditFilePath).map((record) => record.result)).toEqual([
      'pending',
      'applied',
    ]);
    process.stdout.write(
      `EVIDENCE policy-create name=${policyConfig.managedPolicyName} queue-messages=1\n`,
    );
    await deletePolicy(admin, policyConfig.managedPolicyName);
  }, 60_000);

  it('merges the single approved existing policy and preserves every key', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const policyName = unique('it.existing-policy');
    const pattern = `^${escapePattern(topology.queue)}$`;
    await createPolicy(
      admin,
      policyName,
      pattern,
      { 'max-length': 100000, 'max-length-bytes': 104857600 },
      7,
      'quorum_queues',
    );
    await waitFor(
      async () => {
        const stats = await queueStats(admin, topology.queue);
        return stats?.policy === policyName ? true : undefined;
      },
      10_000,
      100,
    );

    const policyConfig = config(topology.queue, {
      mode: 'existing',
      approvalReference: 'AUDIT-disposable',
      ownershipAllowlist: [policyName],
      dlx: topology.dlx,
      dlqRoutingKey: 'dead',
    });
    const result = await service(policyConfig).apply();

    expect(result.plan.action).toBe('merge');
    const merged = (await listPolicies(admin)).find((entry) => entry.name === policyName);
    expect(merged).toMatchObject({
      pattern,
      priority: 7,
      'apply-to': 'quorum_queues',
    });
    expect(merged?.definition).toEqual({
      'max-length': 100000,
      'max-length-bytes': 104857600,
      ...approved,
    });
    process.stdout.write(
      `EVIDENCE policy-merge name=${policyName} preserved=max-length,max-length-bytes\n`,
    );
    await deletePolicy(admin, policyName);
  }, 60_000);

  it('stops a multiple-match conflict without mutation', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const pattern = `^${escapePattern(topology.queue)}$`;
    const first = unique('it.conflict-policy');
    const second = unique('it.conflict-policy');
    await createPolicy(admin, first, pattern, approved, 10);
    await createPolicy(admin, second, pattern, approved, 10);
    const before = await listPolicies(admin);

    await expect(
      service(config(topology.queue, { dlx: topology.dlx, dlqRoutingKey: 'dead' })).apply(),
    ).rejects.toThrow(
      /Multiple regular policies/,
    );

    expect(await listPolicies(admin)).toEqual(before);
    await deletePolicy(admin, first);
    await deletePolicy(admin, second);
  }, 60_000);

  it('stops an unsupported pattern without mutation', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const policyName = unique('it.regex-policy');
    await createPolicy(
      admin,
      policyName,
      `^${escapePattern(topology.queue)}(\\.x)?$`,
      approved,
      10,
    );
    const before = await listPolicies(admin);

    await expect(
      service(config(topology.queue, { dlx: topology.dlx, dlqRoutingKey: 'dead' })).apply(),
    ).rejects.toThrow(
      /cannot be proven equivalent/,
    );
    expect(await listPolicies(admin)).toEqual(before);
    await deletePolicy(admin, policyName);
  }, 60_000);

  it('stops an operator precedence conflict without mutation', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const operatorName = unique('it.operator-policy');
    await createOperatorPolicy(
      admin,
      operatorName,
      `^${escapePattern(topology.queue)}$`,
      { 'delayed-retry-min': 2000 },
      10,
    );
    const before = await listPolicies(admin);

    await expect(
      service(config(topology.queue, { dlx: topology.dlx, dlqRoutingKey: 'dead' })).apply(),
    ).rejects.toThrow(
      /Operator policy .* overrides delayed-retry-min/,
    );
    expect(await listPolicies(admin)).toEqual(before);
    await deleteOperatorPolicy(admin, operatorName);
  }, 60_000);

  it('fails read-only verification when the expected policy is missing', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const policyConfig = config(topology.queue, {
      dlx: topology.dlx,
      dlqRoutingKey: 'dead',
    });

    await expect(service(policyConfig).verify()).rejects.toThrow(/observed 0/);
    expect(auditRecords(policyConfig.auditFilePath)[0]?.result).toBe('failed');
    expect((await listPolicies(admin)).some((entry) => entry.name === policyConfig.managedPolicyName)).toBe(false);
  }, 60_000);
});

describe('disposable management authorization', () => {
  it('keeps management credentials operator-only and the policy manager least privileged', async () => {
    const suffix = unique('auth');
    const password = 'disposable-synthetic-password';
    const producer = `it-producer-${suffix}`;
    const consumer = `it-consumer-${suffix}`;
    const policyManager = `it-policy-manager-${suffix}`;
    await createUser(admin, producer, password, '');
    await setPermissions(admin, producer, PRODUCER_PERMISSIONS);
    await createUser(admin, consumer, password, '');
    await setPermissions(admin, consumer, CONSUMER_PERMISSIONS);
    await createUser(admin, policyManager, password, 'policymaker');
    await setPermissions(admin, policyManager, POLICY_MANAGER_PERMISSIONS);

    try {
      for (const username of [producer, consumer]) {
        const client = management(env, username, password);
        await expect(client.get('/api/overview')).rejects.toThrow(/HTTP 40[13]/);
        await expect(
          client.put('/api/policies/%2F/forbidden-policy', {
            pattern: '.*',
            definition: approved,
            priority: 10,
            'apply-to': 'quorum_queues',
          }),
        ).rejects.toThrow(/HTTP 40[13]/);
      }

      const managerClient = management(env, policyManager, password);
      await expect(managerClient.get('/api/policies/%2F')).resolves.toBeDefined();
      await expect(managerClient.get('/api/users')).rejects.toThrow(/HTTP 40[13]/);
      await expect(
        managerClient.put('/api/users/forbidden-user', { password, tags: '' }),
      ).rejects.toThrow(/HTTP 40[13]/);
      await expect(
        managerClient.put('/api/permissions/%2F/forbidden-user', {
          configure: '.*',
          write: '.*',
          read: '.*',
        }),
      ).rejects.toThrow(/HTTP 40[13]/);

      process.stdout.write(
        `EVIDENCE least-privilege policy-manager=${policyManager} producer/consumer-http=403/401 users/permissions-forbidden=true\n`,
      );
    } finally {
      await deleteUser(admin, producer).catch(() => undefined);
      await deleteUser(admin, consumer).catch(() => undefined);
      await deleteUser(admin, policyManager).catch(() => undefined);
    }
  }, 60_000);

  it('applies and verifies with the exact production policy-manager permissions', async () => {
    const policyManagerUser = process.env['DISPOSABLE_RABBITMQ_POLICY_MANAGER_USER'];
    const policyManagerPassword = process.env['DISPOSABLE_RABBITMQ_POLICY_MANAGER_PASSWORD'];
    if (policyManagerUser === undefined || policyManagerPassword === undefined) {
      throw new Error('Disposable policy-manager credentials are required');
    }
    const managerClient = management(env, policyManagerUser, policyManagerPassword);

    const exchange = 'audit.events';
    const dlx = 'audit.events.dlx';
    const dlq = 'audit.events.dlq';
    const queue = 'audit.events.ingest';
    await createExchange(admin, exchange, 'topic');
    await createExchange(admin, dlx, 'fanout');
    await createQueue(admin, dlq, {
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
    });
    await bindQueue(admin, dlx, dlq, 'audit.event.v1.dlq');
    await createQueue(admin, queue, {
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
      'x-delivery-limit': 20,
      'x-dead-letter-exchange': dlx,
      'x-dead-letter-routing-key': 'audit.event.v1.dlq',
      'x-dead-letter-strategy': 'at-least-once',
      'x-overflow': 'reject-publish',
      'x-max-length': 100000,
      'x-max-length-bytes': 104857600,
    });
    await bindQueue(admin, exchange, queue, 'audit.event.v1');

    const policyConfig = config(queue, {
      managementUrl: env.managementUrl,
      credentials: { username: policyManagerUser, password: policyManagerPassword },
      managedPolicyName: 'audit.events.ingest.delayed-retry',
      managedPattern: '^audit\\.events\\.ingest$',
      mode: 'init',
    });

    try {
      const applied = await service(policyConfig, managerClient).apply();
      expect(applied.plan.action).toBe('create');
      expect(
        (await listPolicies(admin)).some(
          (entry) => entry.name === 'audit.events.ingest.delayed-retry',
        ),
      ).toBe(true);
      await expect(service(policyConfig, managerClient).verify()).resolves.toMatchObject({
        policyName: 'audit.events.ingest.delayed-retry',
      });

      await expect(managerClient.get('/api/users')).rejects.toThrow(/HTTP 40[13]/);
      await expect(
        managerClient.put('/api/users/forbidden-user', { password: 'x', tags: '' }),
      ).rejects.toThrow(/HTTP 40[13]/);
      await expect(
        managerClient.put('/api/permissions/%2F/forbidden-user', {
          configure: '.*',
          write: '.*',
          read: '.*',
        }),
      ).rejects.toThrow(/HTTP 40[13]/);
      await expect(
        managerClient.put('/api/queues/%2F/forbidden-topology', {
          durable: true,
          auto_delete: false,
          arguments: {},
        }),
      ).rejects.toThrow(/HTTP 40[13]/);
      await expect(
        managerClient.put(`/api/queues/%2F/${encodeURIComponent(queue)}`, {
          durable: true,
          auto_delete: false,
          arguments: {},
        }),
      ).rejects.toThrow(/HTTP 40[13]/);
      await expect(
        managerClient.delete(`/api/queues/%2F/${encodeURIComponent(queue)}`),
      ).rejects.toThrow(/HTTP 40[13]/);

      // RabbitMQ's policymaker tag is vhost-wide for policy targets; the
      // configure regex cannot narrow which policy patterns may be written.
      const otherPolicy = unique('it.other-policy');
      await createPolicy(managerClient, otherPolicy, '^other\\.queue$', approved, 10);
      expect((await listPolicies(admin)).some((entry) => entry.name === otherPolicy)).toBe(true);
      await deletePolicy(admin, otherPolicy);
      process.stdout.write(
        'EVIDENCE policymaker-vhost-wide-policy-targets=confirmed configure=^$ topology-user-forbidden=true\n',
      );

      process.stdout.write(
        `EVIDENCE exact-policy-manager-permissions=${JSON.stringify(POLICY_MANAGER_PERMISSIONS)} apply/verify=ok users/permissions/topology=forbidden\n`,
      );
    } finally {
      await deletePolicy(admin, 'audit.events.ingest.delayed-retry').catch(() => undefined);
      await deleteQueue(admin, queue).catch(() => undefined);
      await deleteQueue(admin, dlq).catch(() => undefined);
      await admin.delete(`/api/exchanges/%2F/${encodeURIComponent(dlx)}`).catch(() => undefined);
      await admin.delete(`/api/exchanges/%2F/${encodeURIComponent(exchange)}`).catch(() => undefined);
    }
  }, 90_000);
});
