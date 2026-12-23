import { describe, it } from 'node:test';
import { registerCleanupTest } from '../cleanup.js';

/** Run in a child process by cleanup.test.ts. The name keeps it out of the normal test globs. */
describe('suite whose assertions pass', () => {
  it('passes', () => {});

  registerCleanupTest([
    {
      name: 'fixture step',
      run: async () => {
        if (process.env['FIXTURE_CLEANUP'] !== 'succeed') {
          throw new Error('permission denied');
        }
      },
    },
  ]);
});
