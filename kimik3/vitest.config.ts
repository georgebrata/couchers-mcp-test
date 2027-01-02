import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/contract/**/*.test.ts', 'tests/e2e/**/*.test.ts'],
    exclude: ['tests/integration/**', 'tests/compat/**'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // E2E tests bind loopback ports; keep files sequential to avoid flakes.
    pool: 'forks',
    maxWorkers: 2,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage',
      include: ['src/**/*.ts'],
      exclude: ['src/gen/**', 'src/index.ts', 'src/approvals/**'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 75,
        statements: 80,
      },
    },
  },
});
