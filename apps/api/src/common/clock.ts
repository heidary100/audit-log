/**
 * Injectable time primitives. Business logic must not call Date.now or
 * setTimeout directly so retry, probe and reconnect schedules are
 * deterministic under fake timers.
 */

export interface Clock {
  now(): number;
}

export interface Sleeper {
  sleep(milliseconds: number): Promise<void>;
}

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}

export class SystemSleeper implements Sleeper {
  sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    });
  }
}

export interface BackoffPolicy {
  readonly initialMs: number;
  readonly maxMs: number;
  /** Exponential factor; defaults to 2 (1 s, 2 s, 4 s, ...). */
  readonly factor?: number;
}

/**
 * Exponential backoff delay for a zero-based attempt, capped at maxMs.
 * `Math.min` also bounds the Infinity produced by an extreme attempt number.
 */
export function backoffDelay(attempt: number, policy: BackoffPolicy): number {
  const factor = policy.factor ?? 2;
  const exponential = policy.initialMs * factor ** Math.max(attempt, 0);
  return Math.min(exponential, policy.maxMs);
}

export async function sleepWithBackoff(
  sleeper: Sleeper,
  attempt: number,
  policy: BackoffPolicy,
): Promise<void> {
  await sleeper.sleep(backoffDelay(attempt, policy));
}
