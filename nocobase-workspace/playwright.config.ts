import { defineConfig } from '@playwright/test';

const port = Number(process.env.PERCEPTLEAP_TEST_PORT || 4173);

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run preview -- --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}/workspace/`,
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
