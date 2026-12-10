import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests (e2e/). Playwright starts both servers:
 * - the backend in development mode with no database (local development store),
 *   the synthetic question bank, and the development-only test sign-in;
 * - the Vite dev server with the test sign-in button.
 * Everything is synthetic; see docs/testing/E2E.md.
 */
const backendEnv = {
  ENV: 'development',
  DATABASE_URL: '',
  PYTHON_DOTENV_DISABLED: 'true',
  ENABLE_DEV_TEST_LOGIN: '1',
  QUESTION_BANK_DIR: 'tests/fixtures/question_bank',
  API_SECRET_KEY: 'e2e-synthetic-secret-key-not-for-deployment',
  GEMINI_API_KEY: '',
  OPENROUTER_API_KEY: '',
  CDC_SYNC_ENABLED: 'false',
};

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:8080',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: `${process.env.PYTHON || 'python'} -m uvicorn app:app --host 127.0.0.1 --port 8000`,
      cwd: 'backend',
      url: 'http://127.0.0.1:8000/health/live',
      env: backendEnv,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'npx vite --port 8080 --strictPort',
      url: 'http://localhost:8080',
      env: { VITE_ENABLE_DEV_TEST_LOGIN: 'true' },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
