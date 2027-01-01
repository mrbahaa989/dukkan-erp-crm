// Playwright configuration for browser E2E tests.
// Run on a machine with Playwright + Chromium installed:
//   npx playwright test
export default {
  testDir: './test/e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:3000',
    locale: 'ar-EG',
    headless: true,
    viewport: { width: 1366, height: 860 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
};
