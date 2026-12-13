/**
 * Disposable RabbitMQ 4.4.1 acceptance harness. It creates exactly one private
 * network and one labelled container with synthetic credentials, no volumes and
 * only loopback dynamic ports; runs the isolated suite; prints evidence; and
 * removes only those exact resources. It never touches the persistent audit-*
 * broker, External resources or any Compose project.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CONSUMER_PERMISSIONS,
  POLICY_MANAGER_PERMISSIONS,
  PRODUCER_PERMISSIONS,
} from '../src/broker/bootstrap.js';

const IMAGE_DIGEST =
  'sha256:d74949457982b2e9d353f8c983f6b490b3b19b83c75209761c338df4c886fc52';
const IMAGE = `rabbitmq:4.4.1-management@${IMAGE_DIGEST}`;
const LABEL = `audit.disposable=bounded-internal-consumer-failures`;
const NAME = `audit-disposable-${process.pid}-${Date.now()}`;
const NETWORK = `audit-disposable-net-${process.pid}-${Date.now()}`;
const ADMIN_USER = 'disposable-admin';
const ADMIN_PASSWORD = randomBytes(24).toString('base64url');
const TOKEN = `audit-disposable-${randomUUID()}`;

interface CommandResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(command: string, args: readonly string[]): CommandResult {
  const result = spawnSync(command, [...args], { encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout?.trim() ?? '',
    stderr: result.stderr?.trim() ?? '',
  };
}

function required(command: string, args: readonly string[], what: string): string {
  const result = run(command, args);
  if (result.status !== 0) {
    throw new Error(`${what} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForManagement(managementUrl: string): Promise<void> {
  const authorization = `Basic ${Buffer.from(`${ADMIN_USER}:${ADMIN_PASSWORD}`).toString('base64')}`;
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      const response = await fetch(`${managementUrl}/api/overview`, {
        headers: { authorization },
      });
      if (response.ok) {
        return;
      }
    } catch {
      // Not ready yet.
    }
    if (Date.now() > deadline) {
      throw new Error('Disposable RabbitMQ management API did not become ready');
    }
    await sleep(1000);
  }
}

interface FeatureFlagState {
  readonly name: string;
  readonly state: string;
}

function assertFeatureFlags(name: string): void {
  const listing = run('docker', [
    'exec',
    name,
    'rabbitmqctl',
    'list_feature_flags',
    '--formatter',
    'json',
  ]);
  if (listing.status !== 0) {
    throw new Error(`rabbitmqctl list_feature_flags failed: ${listing.stderr || listing.stdout}`);
  }
  const start = listing.stdout.indexOf('[');
  const end = listing.stdout.lastIndexOf(']');
  if (start < 0 || end < start) {
    throw new Error(`Could not parse feature flags: ${listing.stdout}`);
  }
  let flags: FeatureFlagState[];
  try {
    flags = JSON.parse(listing.stdout.slice(start, end + 1)) as FeatureFlagState[];
  } catch {
    throw new Error(`Could not parse feature flags JSON: ${listing.stdout}`);
  }
  if (!Array.isArray(flags) || flags.length === 0) {
    throw new Error('Broker reported no feature flags');
  }
  const disabled = flags.filter((flag) => flag.state !== 'enabled');
  if (disabled.length > 0) {
    throw new Error(
      `Feature flags are not all enabled: ${disabled.map((flag) => `${flag.name}=${flag.state}`).join(',')}`,
    );
  }
  const streamQueue = flags.find((flag) => flag.name === 'stream_queue');
  if (streamQueue === undefined || streamQueue.state !== 'enabled') {
    throw new Error('Required stream_queue feature flag is not enabled');
  }
  process.stdout.write(
    `EVIDENCE feature-flags-state enabled=${flags.length}/${flags.length} stream_queue=enabled\n`,
  );
}

async function seedAccounts(managementUrl: string): Promise<{
  readonly policyManagerUser: string;
  readonly policyManagerPassword: string;
}> {
  const authorization = `Basic ${Buffer.from(`${ADMIN_USER}:${ADMIN_PASSWORD}`).toString('base64')}`;
  const put = async (path: string, body: Record<string, unknown>): Promise<void> => {
    const response = await fetch(`${managementUrl}${path}`, {
      method: 'PUT',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`Disposable management setup failed for ${path} with HTTP ${response.status}`);
    }
  };
  const policyManagerUser = 'disposable-policy-manager';
  const policyManagerPassword = randomBytes(16).toString('base64url');
  const accounts = [
    {
      name: policyManagerUser,
      password: policyManagerPassword,
      tags: 'policymaker',
      permissions: POLICY_MANAGER_PERMISSIONS,
    },
    {
      name: 'disposable-producer',
      password: randomBytes(16).toString('base64url'),
      tags: '',
      permissions: PRODUCER_PERMISSIONS,
    },
    {
      name: 'disposable-consumer',
      password: randomBytes(16).toString('base64url'),
      tags: '',
      permissions: CONSUMER_PERMISSIONS,
    },
  ];
  for (const account of accounts) {
    await put(`/api/users/${encodeURIComponent(account.name)}`, {
      password: account.password,
      tags: account.tags,
    });
    await put(`/api/permissions/%2F/${encodeURIComponent(account.name)}`, account.permissions);
  }
  return { policyManagerUser, policyManagerPassword };
}

function mappedPort(container: string, containerPort: string): string {
  const output = required('docker', ['port', container, `${containerPort}/tcp`], 'docker port');
  const mapping = output.split('\n')[0] ?? '';
  const port = mapping.split(':').pop() ?? '';
  if (!/^\d+$/.test(port)) {
    throw new Error(`Could not resolve the disposable host port for ${containerPort}`);
  }
  if (port === '5672' || port === '15672') {
    throw new Error('Disposable broker must not publish the persistent audit-* ports');
  }
  return port;
}

async function freeLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}

async function main(): Promise<number> {
  if (run('docker', ['version', '--format', '{{.Server.Version}}']).status !== 0) {
    throw new Error('Docker is required for the disposable RabbitMQ suite');
  }

  const pinnedRepoDigest = `rabbitmq@${IMAGE_DIGEST}`;
  // Pull the digest-pinned reference and prove the repository digest, not a
  // tag-to-image-ID coincidence, is what we run. A registry/network failure is
  // tolerated only if the local image already carries the pinned RepoDigest;
  // otherwise the harness still fails closed below.
  const pull = run('docker', ['pull', IMAGE]);
  if (pull.status !== 0) {
    process.stderr.write(
      `Digest-pinned pull did not complete (${pull.stderr || pull.stdout}); verifying the local image against the pinned RepoDigest\n`,
    );
  }
  const image = run('docker', [
    'image',
    'inspect',
    '--format',
    '{{.Id}}|{{json .RepoDigests}}|{{.Os}}/{{.Architecture}}',
    IMAGE,
  ]);
  if (image.status !== 0) {
    throw new Error(`Could not inspect the pinned image ${IMAGE}`);
  }
  const [imageId = '', repoDigestJson = '[]', platform = ''] = image.stdout.split('|');
  let repoDigests: string[];
  try {
    repoDigests = JSON.parse(repoDigestJson) as string[];
  } catch {
    throw new Error(`Could not parse image RepoDigests for ${IMAGE}: ${repoDigestJson}`);
  }
  if (!repoDigests.includes(pinnedRepoDigest)) {
    throw new Error(
      `${IMAGE} RepoDigests ${repoDigests.join(',')} do not contain ${pinnedRepoDigest}; refusing to run`,
    );
  }
  process.stdout.write(
    `EVIDENCE image-pin=${IMAGE} image-pull=${pull.status === 0 ? 'ok' : 'local-verified'} image-id=${imageId} repo-digests=${repoDigests.join(',')} platform=${platform}\n`,
  );

  // A private run root under the system temp directory. The bind data directory
  // is created inside it because the container's rabbitmq user owns the bind
  // mount after startup; on a sticky system temp directory the host operator
  // cannot remove a child directory owned by another uid, but it can remove the
  // private (non-sticky) run root it owns.
  const RUN_ROOT = mkdtempSync(join(tmpdir(), 'audit-disposable-'));
  const DATA_DIR = join(RUN_ROOT, 'data');
  const ADVANCED_CONFIG = join(RUN_ROOT, 'advanced.config');

  let createdContainer = false;
  let createdNetwork = false;
  try {
    required(
      'docker',
      [
        'network',
        'create',
        '--label',
        'audit.disposable=bounded-internal-consumer-failures',
        '--label',
        'audit.change=bounded-internal-consumer-failures',
        NETWORK,
      ],
      'docker network create',
    );
    createdNetwork = true;

    const selectedAmqpPort = await freeLoopbackPort();
    let selectedManagementPort = await freeLoopbackPort();
    while (selectedManagementPort === selectedAmqpPort) {
      selectedManagementPort = await freeLoopbackPort();
    }

    mkdirSync(DATA_DIR, { recursive: true });
    // The container's rabbitmq uid differs from the host user, so the random,
    // non-secret disposable bind directory must be world-writable for the
    // broker to start; the advanced config is non-secret and must be readable
    // (0644). Both are unique temporary paths and are removed after the run.
    chmodSync(DATA_DIR, 0o777);
    // The default dead-letter worker publisher-confirm timeout is 180000 ms
    // (about 179.3 s observed). The disposable suite explicitly configures a
    // short settle timeout so automatic recovery is observable without an
    // application or broker restart. The file is temporary and read-only in
    // the container; no Docker volume is created.
    writeFileSync(
      ADVANCED_CONFIG,
      '[{rabbit,[{dead_letter_worker_publisher_confirm_timeout,1000}]}].\n',
      { mode: 0o644 },
    );
    chmodSync(ADVANCED_CONFIG, 0o644);

    required(
      'docker',
      [
        'run',
        '-d',
        '--name',
        NAME,
        '--network',
        NETWORK,
        '--label',
        'audit.disposable=bounded-internal-consumer-failures',
        '--label',
        'audit.change=bounded-internal-consumer-failures',
        '-v',
        `${DATA_DIR}:/var/lib/rabbitmq`,
        '-v',
        `${ADVANCED_CONFIG}:/etc/rabbitmq/advanced.config:ro`,
        '-e',
        `RABBITMQ_DEFAULT_USER=${ADMIN_USER}`,
        '-e',
        `RABBITMQ_DEFAULT_PASS=${ADMIN_PASSWORD}`,
        '-p',
        `127.0.0.1:${selectedAmqpPort}:5672`,
        '-p',
        `127.0.0.1:${selectedManagementPort}:15672`,
        IMAGE,
      ],
      'docker run',
    );
    createdContainer = true;

    // Wait over HTTP, never `docker exec`: an immediate root exec can create a
    // root-owned Erlang cookie before the entrypoint chowns the data directory.
    const managementPort = mappedPort(NAME, '15672');
    const amqpPort = mappedPort(NAME, '5672');
    const managementUrl = `http://127.0.0.1:${managementPort}`;
    await waitForManagement(managementUrl);

    // Verify the effective advanced-config value before running the suite.
    const confirmTimeout = run('docker', [
      'exec',
      NAME,
      'rabbitmqctl',
      'eval',
      'application:get_env(rabbit, dead_letter_worker_publisher_confirm_timeout).',
    ]);
    if (confirmTimeout.status !== 0 || !confirmTimeout.stdout.includes('{ok,1000}')) {
      throw new Error(
        `dead_letter_worker_publisher_confirm_timeout was not 1000 ms: ${confirmTimeout.stdout || confirmTimeout.stderr}`,
      );
    }
    process.stdout.write(
      `EVIDENCE dead-letter-worker-publisher-confirm-timeout=${confirmTimeout.stdout}\n`,
    );

    // Inside the disposable broker only: delayed retry and at-least-once
    // dead-lettering need the current feature flags. A non-zero result is a
    // real failure unless the broker explicitly reports the flags already on;
    // the broker state is then re-read and every flag must be enabled.
    const flags = run('docker', ['exec', NAME, 'rabbitmqctl', 'enable_feature_flag', 'all']);
    if (flags.status !== 0) {
      const output = `${flags.stdout}\n${flags.stderr}`;
      if (!/already enabled/i.test(output)) {
        throw new Error(
          `rabbitmqctl enable_feature_flag all failed: ${flags.stderr || flags.stdout}`,
        );
      }
      process.stdout.write(`EVIDENCE feature-flags=already-enabled output=${output.trim()}\n`);
    } else {
      process.stdout.write(`EVIDENCE feature-flags=enabled-ok\n`);
    }
    assertFeatureFlags(NAME);

    // Synthetic least-privilege accounts inside the disposable broker only.
    const seeded = await seedAccounts(managementUrl);

    const containerId = required('docker', ['inspect', '--format', '{{.Id}}', NAME], 'docker inspect');
    const networkId = required(
      'docker',
      ['network', 'inspect', '--format', '{{.Id}}', NETWORK],
      'docker network inspect',
    );
    const mountsOutput = required(
      'docker',
      ['inspect', '--format', '{{json .Mounts}}', NAME],
      'docker inspect mounts',
    );
    const mounts = JSON.parse(mountsOutput) as Array<{
      readonly Type: string;
      readonly Source: string;
      readonly Destination: string;
    }>;
    const bindMounts = mounts.filter((mount) => mount.Type === 'bind');
    const dockerVolumes = mounts.filter((mount) => mount.Type === 'volume');
    const destinations = new Set(bindMounts.map((mount) => mount.Destination));
    const expectedDestinations = new Set([
      '/var/lib/rabbitmq',
      '/etc/rabbitmq/advanced.config',
    ]);
    if (
      dockerVolumes.length > 0 ||
      bindMounts.length !== 2 ||
      mounts.length !== 2 ||
      destinations.size !== expectedDestinations.size ||
      [...expectedDestinations].some((destination) => !destinations.has(destination))
    ) {
      throw new Error(
        `Disposable container must have exactly the two expected bind mounts; observed ${mountsOutput}`,
      );
    }
    const harnessVolumes = required(
      'docker',
      [
        'volume',
        'ls',
        '--filter',
        'label=audit.disposable=bounded-internal-consumer-failures',
        '--format',
        '{{.Name}}',
      ],
      'docker volume ls',
    );
    const harnessVolumeCount =
      harnessVolumes === ''
        ? 0
        : harnessVolumes
            .split('\n')
            .map((name) => name.trim())
            .filter((name) => name !== '').length;
    if (harnessVolumeCount > 0) {
      throw new Error(`Disposable harness created unexpected volumes: ${harnessVolumes}`);
    }
    process.stdout.write(
      `EVIDENCE network=${NETWORK} network-id=${networkId}\n`,
    );
    process.stdout.write(`EVIDENCE container=${NAME} container-id=${containerId}\n`);
    process.stdout.write(
      `EVIDENCE ports management=${managementPort} amqp=${amqpPort} labels=${LABEL}\n`,
    );
    process.stdout.write(
      `EVIDENCE mounts bind-mounts=${bindMounts.length} volumes=${dockerVolumes.length} harness-volumes=${harnessVolumeCount} destinations=${bindMounts.map((mount) => mount.Destination).join(',')}\n`,
    );
    const dataMode = `0${(statSync(DATA_DIR).mode & 0o777).toString(8).padStart(3, '0')}`;
    const configMode = `0${(statSync(ADVANCED_CONFIG).mode & 0o777).toString(8).padStart(3, '0')}`;
    process.stdout.write(
      `EVIDENCE fixture-modes data-dir=${dataMode} advanced-config=${configMode} note=random-non-secret-disposable\n`,
    );
    process.stdout.write(
      `EVIDENCE data-dir=temp-bind path=${DATA_DIR}\n`,
    );
    process.stdout.write(
      `EVIDENCE advanced-config=temp-bind path=${ADVANCED_CONFIG} mount=/etc/rabbitmq/advanced.config:ro confirm-timeout=1000\n`,
    );
    process.stdout.write(
      `EVIDENCE accounts=disposable-policy-manager,disposable-producer,disposable-consumer\n`,
    );
    process.stdout.write(
      `EVIDENCE policy-manager-permissions=${JSON.stringify(POLICY_MANAGER_PERMISSIONS)}\n`,
    );
    process.stdout.write(
      `EVIDENCE token=${TOKEN} admin=${ADMIN_USER} volumes=${dockerVolumes.length} harness-volumes=${harnessVolumeCount}\n`,
    );

    required('pnpm', ['exec', 'tsc', '-p', 'tsconfig.test.json'], 'TypeScript test build');
    const vitest = spawnSync(
      'pnpm',
      ['exec', 'vitest', 'run', '--config', 'vitest.broker-disposable.config.ts'],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          DISPOSABLE_RABBITMQ_TEST: TOKEN,
          DISPOSABLE_RABBITMQ_MANAGEMENT_URL: managementUrl,
          DISPOSABLE_RABBITMQ_AMQP_URL: `amqp://${ADMIN_USER}:${ADMIN_PASSWORD}@127.0.0.1:${amqpPort}`,
          DISPOSABLE_RABBITMQ_CONTAINER: NAME,
          DISPOSABLE_RABBITMQ_ADMIN_USER: ADMIN_USER,
          DISPOSABLE_RABBITMQ_ADMIN_PASSWORD: ADMIN_PASSWORD,
          DISPOSABLE_RABBITMQ_POLICY_MANAGER_USER: seeded.policyManagerUser,
          DISPOSABLE_RABBITMQ_POLICY_MANAGER_PASSWORD: seeded.policyManagerPassword,
        },
      },
    );
    return vitest.status ?? 1;
  } finally {
    const cleanupFailures: string[] = [];
    if (createdContainer) {
      // The bind-mounted data directory is owned by the container's rabbitmq
      // user; clear it from inside the container before the host removes the
      // directory. No Docker volume is created or deleted.
      const clean = run('docker', [
        'exec',
        NAME,
        'sh',
        '-c',
        'rm -rf /var/lib/rabbitmq/* /var/lib/rabbitmq/.[!.]* /var/lib/rabbitmq/..?*',
      ]);
      if (clean.status !== 0) {
        cleanupFailures.push(`container data cleanup exited ${clean.status}`);
      }
      const removeContainer = run('docker', ['rm', '-f', NAME]);
      if (removeContainer.status !== 0) {
        cleanupFailures.push(`docker rm exited ${removeContainer.status}`);
      }
    }
    if (createdNetwork) {
      const removeNetwork = run('docker', ['network', 'rm', NETWORK]);
      if (removeNetwork.status !== 0) {
        cleanupFailures.push(`docker network rm exited ${removeNetwork.status}`);
      }
    }
    for (const path of [DATA_DIR, ADVANCED_CONFIG, RUN_ROOT]) {
      try {
        rmSync(path, { recursive: true, force: true });
      } catch (error) {
        cleanupFailures.push(
          `could not remove ${path}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const leftoverContainers = run('docker', [
      'ps',
      '-a',
      '--filter',
      'label=audit.disposable=bounded-internal-consumer-failures',
      '--format',
      '{{.Names}}',
    ]);
    const leftoverNetworks = run('docker', [
      'network',
      'ls',
      '--filter',
      'label=audit.disposable=bounded-internal-consumer-failures',
      '--format',
      '{{.Name}}',
    ]);
    const leftoverVolumes = run('docker', [
      'volume',
      'ls',
      '--filter',
      'label=audit.disposable=bounded-internal-consumer-failures',
      '--format',
      '{{.Name}}',
    ]);
    if (leftoverContainers.status !== 0 || leftoverContainers.stdout !== '') {
      cleanupFailures.push(`leftover containers: ${leftoverContainers.stdout || leftoverContainers.stderr}`);
    }
    if (leftoverNetworks.status !== 0 || leftoverNetworks.stdout !== '') {
      cleanupFailures.push(`leftover networks: ${leftoverNetworks.stdout || leftoverNetworks.stderr}`);
    }
    if (leftoverVolumes.status !== 0 || leftoverVolumes.stdout !== '') {
      cleanupFailures.push(`leftover volumes: ${leftoverVolumes.stdout || leftoverVolumes.stderr}`);
    }
    const lineCount = (output: string): number =>
      output === ''
        ? 0
        : output
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== '').length;
    if (existsSync(RUN_ROOT)) {
      cleanupFailures.push('temporary bind paths remain on the host');
    }
    process.stdout.write(
      `EVIDENCE cleanup data-dir-removed=${!existsSync(DATA_DIR)} advanced-config-removed=${!existsSync(ADVANCED_CONFIG)} run-root-removed=${!existsSync(RUN_ROOT)} containers=${lineCount(leftoverContainers.stdout)} networks=${lineCount(leftoverNetworks.stdout)} volumes=${lineCount(leftoverVolumes.stdout)} failures=${cleanupFailures.length}\n`,
    );
    if (cleanupFailures.length > 0) {
      process.stderr.write(
        `Disposable cleanup failures: ${cleanupFailures.join('; ')}\n`,
      );
      throw new Error(`Disposable cleanup failed: ${cleanupFailures.join('; ')}`);
    }
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Disposable RabbitMQ suite failed: ${message}\n`);
    process.exitCode = 1;
  });
