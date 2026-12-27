import { defineConfig, devices } from '@playwright/test'
import crypto from 'node:crypto'
import {
  ensurePlaywrightTsconfig,
  resolveAndEnforceTestDbEnv,
  resolvePlaywrightBaseUrl,
} from './e2e/test-env'

const testDb = resolveAndEnforceTestDbEnv()
const { port, baseUrl } = resolvePlaywrightBaseUrl()
ensurePlaywrightTsconfig()

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global.setup.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  // Raised timeout floor: dev-server route compilation on 2-vCPU CI runners exceeded the old defaults.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: [['html'], ['list'], ['json', { outputFile: 'playwright-report/report.json' }]],
  use: {
    baseURL: baseUrl,
    trace: 'on-first-retry',
    navigationTimeout: 90_000,
    actionTimeout: 30_000,
  },
  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: 'warmup',
      testMatch: /warmup\.setup\.ts/,
      dependencies: ['setup'],
    },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup', 'warmup'],
    },
  ],
  webServer: {
    command: `npx next dev -p ${port}`,
    url: `${baseUrl}/login`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      ...process.env,
      DATABASE_URL: testDb.url,
      TEST_DATABASE_URL: testDb.url,
      NEXTAUTH_URL: baseUrl,
      MFA_ENCRYPTION_KEY: process.env.MFA_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex'),
      ENABLE_DEMO_MODULES: 'true',
      ENABLE_PAYROLL: 'true',
      ENABLE_INSTITUTE: 'true',
      ENABLE_COMPANY_MAIL: 'true',
      COMPANY_MAIL_BACKGROUND_SYNC: 'true',
      COMPANY_MAIL_SYNC_INTERVAL_MS: '300000',
      EMAIL_ENABLED: 'false',
      PLAYWRIGHT_E2E: '1',
    },
  },
})
