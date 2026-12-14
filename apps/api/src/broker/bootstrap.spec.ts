import { describe, expect, it, vi } from 'vitest';
import type { BrokerBootstrapConfig, ExchangeView, QueueView } from './bootstrap.js';
import {
  CONSUMER_PERMISSIONS,
  POLICY_MANAGER_PERMISSIONS,
  PRODUCER_PERMISSIONS,
  assertBrokerBootstrapAllowed,
  bootstrapBroker,
  verifyBrokerTopology,
} from './bootstrap.js';
import type { ManagementClient } from './management-client.js';

const config: BrokerBootstrapConfig = {
  nodeEnv: 'development',
  vhost: '/',
  exchange: 'audit.events',
  queue: 'audit.events.ingest',
  routingKey: 'audit.event.v1',
  dlx: 'audit.events.dlx',
  dlq: 'audit.events.dlq',
  dlqRoutingKey: 'audit.event.v1.dlq',
  quorumGroupSize: 1,
  deliveryLimit: 20,
  maxLength: 100000,
  maxLengthBytes: 104857600,
  bootstrapAccount: {
    username: 'audit-bootstrap',
    password: 'bootstrap',
    tags: 'administrator',
  },
  policyManagerAccount: {
    username: 'audit-policy-manager',
    password: 'policy-manager',
    tags: 'policymaker',
  },
  producerAccount: {
    username: 'audit-producer-dev',
    password: 'producer',
    tags: '',
  },
  consumerAccount: {
    username: 'audit-consumer-dev',
    password: 'consumer',
    tags: '',
  },
};

function fakeClient(views: Record<string, unknown> = {}): {
  client: ManagementClient;
  puts: { path: string; body: Record<string, unknown> }[];
  posts: { path: string; body: Record<string, unknown> }[];
} {
  const puts: { path: string; body: Record<string, unknown> }[] = [];
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const client: ManagementClient = {
    put: vi.fn(async (path, body) => {
      puts.push({ path, body });
    }),
    post: vi.fn(async (path, body) => {
      posts.push({ path, body });
    }),
    delete: vi.fn(async () => undefined),
    get: async <T>(path: string): Promise<T | undefined> => views[path] as T | undefined,
  };
  return { client, puts, posts };
}

const exchangeView = (type: string): ExchangeView => ({
  type,
  durable: true,
  auto_delete: false,
});

const queueView = (arguments_: Record<string, unknown>): QueueView => ({
  durable: true,
  auto_delete: false,
  arguments: arguments_,
});

function views(): Record<string, unknown> {
  return {
    '/api/exchanges/%2F/audit.events': exchangeView('topic'),
    '/api/exchanges/%2F/audit.events.dlx': exchangeView('fanout'),
    '/api/queues/%2F/audit.events.ingest': queueView({
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
      'x-delivery-limit': 20,
      'x-dead-letter-exchange': 'audit.events.dlx',
      'x-dead-letter-routing-key': 'audit.event.v1.dlq',
      'x-dead-letter-strategy': 'at-least-once',
      'x-overflow': 'reject-publish',
      'x-max-length': 100000,
      'x-max-length-bytes': 104857600,
    }),
    '/api/queues/%2F/audit.events.dlq': queueView({
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
    }),
    '/api/bindings/%2F': [
      {
        source: 'audit.events',
        destination: 'audit.events.ingest',
        destination_type: 'queue',
        routing_key: 'audit.event.v1',
        arguments: {},
      },
      {
        source: 'audit.events.dlx',
        destination: 'audit.events.dlq',
        destination_type: 'queue',
        routing_key: 'audit.event.v1.dlq',
        arguments: {},
      },
    ],
  };
}

describe('assertBrokerBootstrapAllowed', () => {
  it('allows development group size 1, staging 1 or odd >=3, and production odd >=3', () => {
    expect(() => assertBrokerBootstrapAllowed('development', 1)).not.toThrow();
    expect(() => assertBrokerBootstrapAllowed('production', 1, 'staging')).not.toThrow();
    expect(() => assertBrokerBootstrapAllowed('production', 3, 'staging')).not.toThrow();
    expect(() => assertBrokerBootstrapAllowed('production', 3)).not.toThrow();
  });

  it.each([1, 2, 4])('refuses production group size %i', (groupSize) => {
    expect(() => assertBrokerBootstrapAllowed('production', groupSize)).toThrow(
      /Production quorum group size/,
    );
  });

  it.each([0, 2, 4])('refuses invalid staging group size %i', (groupSize) => {
    expect(() => assertBrokerBootstrapAllowed('production', groupSize, 'staging')).toThrow(
      /Staging quorum group size/,
    );
  });
});

describe('bootstrapBroker', () => {
  it('creates accounts, permissions and topology idempotently', async () => {
    const admin = fakeClient(views());
    const bootstrap = fakeClient(views());
    const result = await bootstrapBroker(admin.client, bootstrap.client, config);

    expect(result).toEqual({
      accounts: [
        'audit-bootstrap',
        'audit-policy-manager',
        'audit-producer-dev',
        'audit-consumer-dev',
      ],
      topology: ['audit.events', 'audit.events.ingest', 'audit.events.dlx', 'audit.events.dlq'],
    });
    expect(admin.puts).toEqual(
      expect.arrayContaining([
        {
          path: '/api/users/audit-bootstrap',
          body: { password: 'bootstrap', tags: 'administrator' },
        },
        {
          path: '/api/users/audit-policy-manager',
          body: { password: 'policy-manager', tags: 'policymaker' },
        },
        {
          path: '/api/users/audit-producer-dev',
          body: { password: 'producer', tags: '' },
        },
        {
          path: '/api/users/audit-consumer-dev',
          body: { password: 'consumer', tags: '' },
        },
        {
          path: '/api/permissions/%2F/audit-policy-manager',
          body: POLICY_MANAGER_PERMISSIONS,
        },
        {
          path: '/api/permissions/%2F/audit-producer-dev',
          body: PRODUCER_PERMISSIONS,
        },
        {
          path: '/api/permissions/%2F/audit-consumer-dev',
          body: CONSUMER_PERMISSIONS,
        },
      ]),
    );
    expect(bootstrap.puts.map((entry) => entry.path)).toEqual([
      '/api/exchanges/%2F/audit.events',
      '/api/exchanges/%2F/audit.events.dlx',
      '/api/queues/%2F/audit.events.ingest',
      '/api/queues/%2F/audit.events.dlq',
    ]);
    expect(bootstrap.posts.map((entry) => entry.path)).toEqual([
      '/api/bindings/%2F/e/audit.events/q/audit.events.ingest',
      '/api/bindings/%2F/e/audit.events.dlx/q/audit.events.dlq',
    ]);
    const queue = bootstrap.puts.find((entry) => entry.path.endsWith('/audit.events.ingest'));
    expect(queue?.body['arguments']).toMatchObject({
      'x-queue-type': 'quorum',
      'x-overflow': 'reject-publish',
      'x-dead-letter-strategy': 'at-least-once',
    });
  });

  it('refuses a production development-sized group or development deploymentEnvironment before provisioning', async () => {
    const admin = fakeClient(views());
    const bootstrap = fakeClient(views());
    await expect(
      bootstrapBroker(admin.client, bootstrap.client, {
        ...config,
        nodeEnv: 'production',
        deploymentEnvironment: 'development',
        quorumGroupSize: 3,
      }),
    ).rejects.toThrow(/DEPLOYMENT_ENVIRONMENT=development is refused/);
    await expect(
      bootstrapBroker(admin.client, bootstrap.client, {
        ...config,
        nodeEnv: 'production',
        deploymentEnvironment: 'production',
        quorumGroupSize: 1,
      }),
    ).rejects.toThrow(/Production quorum group size/);
    await expect(
      bootstrapBroker(admin.client, bootstrap.client, {
        ...config,
        nodeEnv: 'production',
        deploymentEnvironment: 'staging',
        quorumGroupSize: 2,
      }),
    ).rejects.toThrow(/Staging quorum group size/);
    await expect(
      bootstrapBroker(admin.client, bootstrap.client, {
        ...config,
        nodeEnv: 'production',
        deploymentEnvironment: 'staging',
        quorumGroupSize: 1,
      }),
    ).resolves.toBeDefined();
    expect(admin.puts.length).toBeGreaterThan(0);
  });
});

describe('verifyBrokerTopology', () => {
  it('accepts the expected topology', async () => {
    const admin = fakeClient(views());
    await expect(verifyBrokerTopology(admin.client, config)).resolves.toBeUndefined();
  });

  it('fails for a missing exchange or queue', async () => {
    await expect(
      verifyBrokerTopology(fakeClient({}).client, config),
    ).rejects.toThrow(/exchange audit.events does not exist/);
  });

  it('fails for an unexpected exchange type', async () => {
    const view = views();
    view['/api/exchanges/%2F/audit.events'] = exchangeView('direct');
    await expect(verifyBrokerTopology(fakeClient(view).client, config)).rejects.toThrow(
      /exchange audit.events has unexpected properties/,
    );
  });

  it.each([
    [{ type: 'topic', durable: false, auto_delete: false }],
    [{ type: 'topic', durable: true, auto_delete: true }],
  ])('fails for unexpected exchange durability/auto-delete', (exchange) => {
    const view = views();
    view['/api/exchanges/%2F/audit.events'] = exchange;
    return expect(verifyBrokerTopology(fakeClient(view).client, config)).rejects.toThrow(
      /has unexpected properties/,
    );
  });

  it('fails for a missing queue', async () => {
    const view = views();
    delete view['/api/queues/%2F/audit.events.ingest'];
    await expect(verifyBrokerTopology(fakeClient(view).client, config)).rejects.toThrow(
      /queue audit.events.ingest does not exist/,
    );
  });

  it.each([
    [{ durable: false, auto_delete: false, arguments: {} }],
    [{ durable: true, auto_delete: true, arguments: {} }],
  ])('fails for unexpected queue durability/auto-delete', (queue) => {
    const view = views();
    view['/api/queues/%2F/audit.events.ingest'] = queue;
    return expect(verifyBrokerTopology(fakeClient(view).client, config)).rejects.toThrow(
      /has unexpected durability/,
    );
  });

  it('fails for a missing binding', async () => {
    const view = views();
    view['/api/bindings/%2F'] = [];
    await expect(verifyBrokerTopology(fakeClient(view).client, config)).rejects.toThrow(
      /binding audit.events -> audit.events.ingest does not exist/,
    );
  });

  it('fails for a wrong binding routing key', async () => {
    const view = views();
    const bindings = view['/api/bindings/%2F'] as { routing_key: string }[];
    bindings[0]!.routing_key = 'wrong';
    await expect(verifyBrokerTopology(fakeClient(view).client, config)).rejects.toThrow(
      /routing key is wrong, expected audit.event.v1/,
    );
  });

  it('fails for unexpected binding arguments and no bindings payload', async () => {
    const view = views();
    const bindings = view['/api/bindings/%2F'] as { arguments: Record<string, unknown> }[];
    bindings[0]!.arguments = { 'x-match': 'all' };
    await expect(verifyBrokerTopology(fakeClient(view).client, config)).rejects.toThrow(
      /binding audit.events -> audit.events.ingest has unexpected arguments/,
    );

    const missing = views();
    delete missing['/api/bindings/%2F'];
    await expect(verifyBrokerTopology(fakeClient(missing).client, config)).rejects.toThrow(
      /management API returned no bindings/,
    );
  });

  it('accepts bindings with omitted arguments', async () => {
    const view = views();
    const bindings = view['/api/bindings/%2F'] as { arguments?: unknown }[];
    delete bindings[0]!.arguments;
    await expect(verifyBrokerTopology(fakeClient(view).client, config)).resolves.toBeUndefined();
  });

  it('fails for an inequivalent queue argument', async () => {
    const view = views();
    view['/api/queues/%2F/audit.events.ingest'] = queueView({
      ...((view['/api/queues/%2F/audit.events.ingest'] as QueueView).arguments),
      'x-overflow': 'drop-head',
    });
    await expect(verifyBrokerTopology(fakeClient(view).client, config)).rejects.toThrow(
      /argument x-overflow is drop-head, expected reject-publish/,
    );
  });
});
