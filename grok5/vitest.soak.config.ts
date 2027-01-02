import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/soak/**/*.soak.ts'],
    setupFiles: ['tests/helpers/network-guard.ts'],
    execArgv: ['--expose-gc'],
    testTimeout: 3_600_000,
  },
});
