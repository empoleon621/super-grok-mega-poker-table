import { defineConfig } from '@playwright/test';

const baseURL = process.env.FELT_HOUSE_TEST_URL || 'http://localhost:8787';
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL,
    channel: process.env.FELT_HOUSE_CHROME_CHANNEL || undefined,
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }
  },
  webServer: process.env.FELT_HOUSE_TEST_URL ? undefined : {
    command: 'npm run dev -- --port 8787',
    url: baseURL,
    reuseExistingServer: true
  }
});
