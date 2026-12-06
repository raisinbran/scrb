import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  // Two Electron windows at once on Windows share one desktop and one pointer. On the CI runner the
  // sidebar hover test lost its hover in 1 of 5 full-suite repeats with two workers and in none of
  // 55 repeats run one window at a time.
  ...(process.platform === 'win32' ? { workers: 1 } : {}),
  reporter: 'list',
  outputDir: 'test-results',
});
