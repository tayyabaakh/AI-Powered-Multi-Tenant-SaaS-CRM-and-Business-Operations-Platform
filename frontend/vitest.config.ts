import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** UI tests. `tests/` holds the tests of the auth client, which run on Node alone. */
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    testTimeout: 30_000,
  },
});
