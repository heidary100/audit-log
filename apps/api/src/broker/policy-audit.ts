import { lstat, open } from 'node:fs/promises';

export type PolicyAuditAction = 'apply' | 'verify';

export type PolicyAuditResult =
  | 'pending'
  | 'applied'
  | 'verified'
  | 'unchanged'
  | 'conflict'
  | 'failed';

export interface PolicyAuditRecordInput {
  readonly action: PolicyAuditAction;
  readonly mode: string;
  readonly vhost: string;
  readonly policyName: string;
  readonly previousDefinition: Record<string, unknown> | null;
  readonly resultingDefinition: Record<string, unknown> | null;
  readonly result: PolicyAuditResult;
  readonly reason?: string | undefined;
  readonly approvalReference?: string | undefined;
}

export interface PolicyAuditRecord extends PolicyAuditRecordInput {
  readonly timestamp: string;
}

/**
 * Append-only JSON-lines journal for policy apply/verify runs. The file is
 * created 0600, an existing file must already be 0600, and every record is
 * fsynced. It never receives credentials.
 */
export class PolicyAuditJournal {
  private readonly path: string;
  private readonly now: () => Date;

  constructor(path: string, now: () => Date = () => new Date()) {
    this.path = path;
    this.now = now;
  }

  /** Fail unless the journal exists with mode 0600 or can be created 0600. */
  async ensure(): Promise<void> {
    try {
      const info = await lstat(this.path);
      if (info.isSymbolicLink()) {
        throw new Error('Policy audit journal must not be a symbolic link');
      }
      if ((info.mode & 0o777) !== 0o600) {
        throw new Error('Policy audit journal must have mode 0600');
      }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    const handle = await open(this.path, 'a', 0o600);
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  /** Append one durable record; failure is surfaced so mutation can stop. */
  async append(input: PolicyAuditRecordInput): Promise<void> {
    await this.ensure();
    const record: PolicyAuditRecord = { ...input, timestamp: this.now().toISOString() };
    const handle = await open(this.path, 'a', 0o600);
    try {
      await handle.write(`${JSON.stringify(record)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}
