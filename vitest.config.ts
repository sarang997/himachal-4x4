import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/sim/**/*.test.ts', 'tests/server/**/*.test.ts', 'tests/client/**/*.test.ts'], testTimeout: 60_000, reporters: ['verbose'], silent: false },
});
