import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PolicyAuditJournal,
  type PolicyAuditRecordInput,
} from './policy-audit.js';

const directories: string[] = [];

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'policy-audit-'));
  directories.push(directory);
  return directory;
}

function record(overrides: Partial<PolicyAuditRecordInput> = {}): PolicyAuditRecordInput {
  return {
    action: 'apply',
    mode: 'init',
    vhost: '/',
    policyName: 'audit.events.ingest.delayed-retry',
    previousDefinition: null,
    resultingDefinition: { 'delayed-retry-type': 'failed' },
    result: 'pending',
    ...overrides,
  };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('PolicyAuditJournal', () => {
  it('creates a 0600 journal, appends fsynced JSON lines and timestamps them', async () => {
    const path = join(tempDirectory(), 'policy.jsonl');
    const journal = new PolicyAuditJournal(path, () => new Date('2026-12-12T00:00:00.000Z'));

    await journal.append(record());
    await journal.append(
      record({
        action: 'verify',
        result: 'verified',
        previousDefinition: { a: 1 },
        resultingDefinition: { a: 1 },
        approvalReference: 'AUDIT-REF',
      }),
    );

    expect(statSync(path).mode & 0o777).toBe(0o600);
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] as string)).toEqual({
      ...record(),
      timestamp: '2026-12-12T00:00:00.000Z',
    });
    expect(JSON.parse(lines[1] as string)).toMatchObject({
      action: 'verify',
      result: 'verified',
      approvalReference: 'AUDIT-REF',
      timestamp: '2026-12-12T00:00:00.000Z',
    });
  });

  it('uses the current time when no clock is injected', async () => {
    const path = join(tempDirectory(), 'policy.jsonl');
    const journal = new PolicyAuditJournal(path);
    await journal.append(record());
    const parsed = JSON.parse(readFileSync(path, 'utf8').trim()) as { timestamp: string };
    expect(Number.isNaN(Date.parse(parsed.timestamp))).toBe(false);
  });

  it('accepts an existing 0600 journal', async () => {    const path = join(tempDirectory(), 'policy.jsonl');
    writeFileSync(path, '', { mode: 0o600 });
    const journal = new PolicyAuditJournal(path);
    await expect(journal.ensure()).resolves.toBeUndefined();
  });

  it('refuses an existing journal with unsafe permissions', async () => {
    const path = join(tempDirectory(), 'policy.jsonl');
    writeFileSync(path, '', { mode: 0o644 });
    const journal = new PolicyAuditJournal(path);
    await expect(journal.ensure()).rejects.toThrow(/mode 0600/);
  });

  it('refuses a symbolic-link journal path', async () => {
    const directory = tempDirectory();
    const target = join(directory, 'target.jsonl');
    writeFileSync(target, '', { mode: 0o600 });
    const link = join(directory, 'policy.jsonl');
    symlinkSync(target, link);
    const journal = new PolicyAuditJournal(link);
    await expect(journal.ensure()).rejects.toThrow(/symbolic link/);
  });

  it('surfaces a non-ENOENT stat error', async () => {
    const directory = tempDirectory();
    const parent = join(directory, 'parent');
    writeFileSync(parent, 'not a directory');
    const journal = new PolicyAuditJournal(join(parent, 'policy.jsonl'));
    await expect(journal.ensure()).rejects.toThrow(/ENOTDIR|not a directory/);
  });

  it('surfaces a create/open failure', async () => {
    const journal = new PolicyAuditJournal(join(tempDirectory(), 'missing', 'policy.jsonl'));
    await expect(journal.append(record())).rejects.toThrow(/ENOENT|no such file/);
  });
});
