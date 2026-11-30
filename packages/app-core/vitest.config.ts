import { defineConfig } from 'vitest/config';

// Most app-core tests open a real SQLite library; on windows-latest that alone can pass the 5 s test and 10 s hook defaults (storage tests run ~15x slower there).
export default defineConfig({
  test: {
    name: 'app-core',
    include: ['src/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
