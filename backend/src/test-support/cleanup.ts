import { it } from 'node:test';

export interface CleanupStep {
  name: string;
  run: () => Promise<void>;
}

/** Runs every step even when an earlier one fails, then throws if any failed. */
export async function runCleanup(steps: readonly CleanupStep[]): Promise<void> {
  const failures: Error[] = [];
  for (const { name, run } of steps) {
    try {
      await run();
    } catch (cause) {
      failures.push(new Error(`Cleanup step failed: ${name}`, { cause }));
    }
  }

  if (failures.length > 0) {
    throw new AggregateError(failures, failures.map((failure) => failure.message).join('; '));
  }
}

/**
 * Registers cleanup as the last test of a suite. Call it after every other `it()`.
 *
 * It is a test rather than an `after()` hook because Node 22 reports a failing suite-level
 * `after()` hook but still exits with code 0, even if the hook sets `process.exitCode`.
 */
export function registerCleanupTest(steps: readonly CleanupStep[]): void {
  it('cleans up after the suite', () => runCleanup(steps));
}
