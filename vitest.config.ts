import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/*',
      'apps/*',
      {
        // These tests start child processes; on windows-latest they ran 9-16 s against the 5 s default.
        test: {
          name: 'scripts',
          include: ['scripts/*.test.mjs'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
