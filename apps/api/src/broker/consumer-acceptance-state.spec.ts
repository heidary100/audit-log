import {
  chmodSync,
  mkdirSync,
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
  ConsumerAcceptanceState,
  ConsumerAcceptanceStateError,
} from './consumer-acceptance-state.js';

const directories: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'consumer-state-'));
  directories.push(root);
  return root;
}

function statePath(): { root: string; path: string } {
  const root = tempRoot();
  return { root, path: join(root, 'accepted.json') };
}

function writeState(path: string, body: string, mode = 0o600): void {
  writeFileSync(path, body, { mode });
  chmodSync(path, mode);
}

async function expectCode(
  operation: () => Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    expect(error).toBeInstanceOf(ConsumerAcceptanceStateError);
    expect((error as ConsumerAcceptanceStateError).code).toBe(code);
    return;
  }
  throw new Error('expected a ConsumerAcceptanceStateError');
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('consumer acceptance state', () => {
  it('initializes a 0600 state file and reads the sequence', async () => {
    const { path } = statePath();
    const state = new ConsumerAcceptanceState(path);
    await state.initialize(5);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readFileSync(path, 'utf8')).toBe('{"sequence":5}');
    expect(await state.read()).toBe(5);
  });

  it('refuses to reset an existing state file', async () => {
    const { path } = statePath();
    const state = new ConsumerAcceptanceState(path);
    await state.initialize(1);
    await expectCode(() => state.initialize(0), 'STATE_EXISTS');
  });

  it('rejects a symlinked state path', async () => {
    const { root, path } = statePath();
    const target = join(root, 'target.json');
    writeState(target, '{"sequence":1}');
    symlinkSync(target, path);
    await expectCode(
      () => new ConsumerAcceptanceState(path).initialize(),
      'STATE_CORRUPT',
    );
    await expectCode(
      () => new ConsumerAcceptanceState(path).read(),
      'STATE_CORRUPT',
    );
  });

  it('rejects invalid initial sequences', async () => {
    const { path } = statePath();
    for (const invalid of [-1, 1.5, Number.NaN]) {
      await expectCode(
        () => new ConsumerAcceptanceState(path).initialize(invalid),
        'STATE_INVALID_SEQUENCE',
      );
    }
  });

  it('fails closed on a missing state file', async () => {
    const { path } = statePath();
    await expectCode(
      () => new ConsumerAcceptanceState(path).read(),
      'STATE_MISSING',
    );
    await expectCode(
      () => new ConsumerAcceptanceState(path).accept(1),
      'STATE_MISSING',
    );
  });

  it('fails closed on a directory, loosened mode or oversized state', async () => {
    const directory = statePath();
    mkdirSync(directory.path);
    await expectCode(
      () => new ConsumerAcceptanceState(directory.path).read(),
      'STATE_CORRUPT',
    );

    const loosened = statePath();
    writeState(loosened.path, '{"sequence":1}', 0o644);
    await expectCode(
      () => new ConsumerAcceptanceState(loosened.path).read(),
      'STATE_CORRUPT',
    );

    const oversized = statePath();
    writeState(oversized.path, `{"sequence":1,"pad":"${'x'.repeat(2_000)}"}`);
    await expectCode(
      () => new ConsumerAcceptanceState(oversized.path).read(),
      'STATE_CORRUPT',
    );
  });

  it('fails closed on malformed JSON and unexpected shapes', async () => {
    const { path } = statePath();
    const state = new ConsumerAcceptanceState(path);
    for (const body of [
      'not json',
      '[]',
      '{"other":1}',
      '{"sequence":1,"extra":2}',
      '{"sequence":-1}',
      '{"sequence":1.5}',
      '{"sequence":"1"}',
    ]) {
      writeState(path, body);
      await expectCode(() => state.read(), 'STATE_CORRUPT');
    }
  });

  it('accepts only a strictly increasing sequence', async () => {
    const { path } = statePath();
    const state = new ConsumerAcceptanceState(path);
    await state.initialize(1);
    await state.accept(2);
    expect(await state.read()).toBe(2);
    await expectCode(() => state.accept(2), 'STATE_NOT_MONOTONIC');
    await expectCode(() => state.accept(1), 'STATE_NOT_MONOTONIC');
    await expectCode(() => state.accept(-1), 'STATE_INVALID_SEQUENCE');
    await expectCode(() => state.accept(1.5), 'STATE_INVALID_SEQUENCE');
  });

  it('serializes concurrent acceptance so a replayed value cannot win', async () => {
    const { path } = statePath();
    const state = new ConsumerAcceptanceState(path);
    await state.initialize(0);
    const results = await Promise.allSettled([state.accept(1), state.accept(1)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect((rejected?.reason as ConsumerAcceptanceStateError).code).toBe(
      'STATE_NOT_MONOTONIC',
    );
    expect(await state.read()).toBe(1);
  });

  it('reports idle after queued acceptance writes finish', async () => {
    const { path } = statePath();
    const state = new ConsumerAcceptanceState(path);
    await state.initialize(0);
    const pending = state.accept(1);
    await state.idle();
    await pending;
    expect(await state.read()).toBe(1);
  });

  it('supports explicit operator recovery after removing corrupt state', async () => {
    const { path } = statePath();
    writeState(path, 'corrupt');
    const state = new ConsumerAcceptanceState(path);
    await expectCode(() => state.read(), 'STATE_CORRUPT');
    rmSync(path);
    await state.initialize(0);
    expect(await state.read()).toBe(0);
  });
});
