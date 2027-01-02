import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/e2e/**/*.test.ts'],
    environment: 'node',
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: [
        'src/config.ts',
        'src/credentials.ts',
        'src/logger.ts',
        'src/server.ts',
        'src/grpc/errors.ts',
        'src/grpc/gateway.ts',
        'src/security/**/*.ts',
        'src/tools/**/*.ts',
      ],
      exclude: ['src/gen/**'],
      reporter: ['text', 'lcov', 'json-summary'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
