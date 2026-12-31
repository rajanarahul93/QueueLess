import { defineConfig, devices } from '@playwright/test';
import { TEST_URL } from './scripts/test-stack.ts';

/** Runs against its own full Docker Compose stack: nginx, two API instances and PostgreSQL. */
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  // A retry would hide a flaky test, so there are none.
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  use: {
    baseURL: TEST_URL,
    ...devices['Desktop Chrome'],
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
