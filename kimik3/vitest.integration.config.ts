import { defineConfig } from 'vitest/config';

// Opt-in integration suite against the Couchers local Docker dev stack.
// Never runs by default and never targets api.couchers.org (PDF §7.2).
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.int.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 120_000,
    pool: 'forks',
    maxWorkers: 1,
  },
});
