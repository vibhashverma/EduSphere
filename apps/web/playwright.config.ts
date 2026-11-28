import { defineConfig } from '@playwright/test';

/**
 * E2E runs against an ALREADY RUNNING stack (see README "Local run"): web :3000, API :4010, FastAPI :8010, worker, seeded DB.
 * Override with E2E_BASE_URL.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-results.json' }]],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000', trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: { args: ['--disable-dev-shm-usage'] } },
});
