import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCleanup } from '../cleanup.js';

const fixturePath = fileURLToPath(
  new URL('../fixtures/cleanup-exit-code.fixture.ts', import.meta.url),
);

/** Runs the fixture through the real test runner, as `npm run test:db` does. */
function runFixture(outcome: 'succeed' | 'fail'): { status: number | null; output: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, FIXTURE_CLEANUP: outcome };
  // Set by the parent runner; if inherited, the child would not run as an independent test run.
  delete env['NODE_TEST_CONTEXT'];
  const child = spawnSync(process.execPath, ['--import', 'tsx', '--test', fixturePath], {
    env,
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.equal(child.error, undefined);
  return { status: child.status, output: `${child.stdout}${child.stderr}` };
}

describe('Test cleanup failure handling', () => {
  it('runs every step and reports each failure with its cause', async () => {
    const ran: string[] = [];
    const denied = new Error('permission denied');
    const steps = [
      { name: 'first', run: async () => void ran.push('first') },
      { name: 'second', run: async () => Promise.reject(denied) },
      { name: 'third', run: async () => Promise.reject(new Error('timeout')) },
      { name: 'close pool', run: async () => void ran.push('close pool') },
    ];

    await assert.rejects(runCleanup(steps), (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.match(error.message, /second.*third/);
      assert.equal(error.errors.length, 2);
      assert.equal((error.errors[0] as Error).cause, denied);
      return true;
    });
    assert.deepEqual(ran, ['first', 'close pool']);
  });

  it('resolves when every step succeeds', async () => {
    await runCleanup([{ name: 'only', run: async () => {} }]);
  });

  it('makes the test process exit with an error when only cleanup fails', () => {
    const { status, output } = runFixture('fail');
    assert.equal(status, 1, output);
    assert.match(output, /Cleanup step failed: fixture step/);
  });

  it('exits successfully when cleanup succeeds', () => {
    const { status, output } = runFixture('succeed');
    assert.equal(status, 0, output);
    assert.match(output, /cleans up after the suite/);
  });
});
