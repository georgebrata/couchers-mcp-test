import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/compat/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/tools/**/*.ts', 'src/security/**/*.ts', 'src/grpc/**/*.ts', 'src/auth/**/*.ts'],
      exclude: ['src/gen/**'],
      thresholds: {
        lines: 90,
        functions: 90,
        statements: 90,
        branches: 80,
      },
    },
    setupFiles: ['tests/setup.ts'],
  },
});
