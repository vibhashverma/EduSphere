import { defineConfig } from 'vitest/config';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

// Load the repo-root .env for local runs (CI sets real env vars).
const envFile = path.resolve(__dirname, '../../.env');
const fileEnv: Record<string, string> = {};
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) fileEnv[m[1]] = m[2];
  }
}
const dbUrl = process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL;
process.env.DATABASE_URL = dbUrl ?? ''; // global setup runs in the main process

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    fileParallelism: false, // tests share one database
    testTimeout: 20_000,
    hookTimeout: 60_000,
    teardownTimeout: 3000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: dbUrl ?? '',
      JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef0123',
      PYTHON_SERVICE_URL: 'http://127.0.0.1:8765',
      PYTHON_SERVICE_TOKEN: 'test-service-token',
      PYTHON_TIMEOUT_MS: '3000',
      STORAGE_DIR: path.resolve(__dirname, '../../.test-storage'),
    },
  },
});
