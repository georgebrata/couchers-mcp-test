import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/contract/**/*.test.ts', 'tests/e2e/**/*.test.ts'],
    setupFiles: ['tests/helpers/network-guard.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/gen/**', 'src/index.ts'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      thresholds: { lines: 90, branches: 85 },
    },
  },
});
