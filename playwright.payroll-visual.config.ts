import { defineConfig } from '@playwright/test'
import {
  ensurePlaywrightTsconfig,
  resolveAndEnforceTestDbEnv,
} from './e2e/test-env'

const testDb = resolveAndEnforceTestDbEnv()
const PORT = 3002
const BASE_URL = `http://localhost:${PORT}`
process.env.PLAYWRIGHT_E2E_PORT = String(PORT)
ensurePlaywrightTsconfig()

export default defineConfig({
  testDir: './e2e',
  testMatch: /play01-payroll-visual\.spec\.ts/,
  globalSetup: './e2e/global.setup.ts',
  fullyParallel: false,
  forbidOnly: false,
  retries: 0,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 25_000 },
  outputDir: '.playwright/play01-artifacts',
  reporter: [
    ['list'],
    ['json', { outputFile: '.playwright/play01-artifacts/report.json' }],
  ],
  use: {
    baseURL: BASE_URL,
    channel: 'chrome',
    headless: false,
    viewport: { width: 1440, height: 900 },
    video: { mode: 'on', size: { width: 1440, height: 900 } },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    navigationTimeout: 90_000,
    actionTimeout: 30_000,
    acceptDownloads: true,
    launchOptions: {
      slowMo: 900,
      args: ['--window-size=1440,900', '--window-position=40,20'],
    },
  },
  projects: [
    {
      name: 'play01-chrome-headed',
      use: {
        channel: 'chrome',
        headless: false,
      },
    },
  ],
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `${BASE_URL}/login`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      ...process.env,
      DATABASE_URL: testDb.url,
      TEST_DATABASE_URL: testDb.url,
      NEXTAUTH_URL: BASE_URL,
      ENABLE_DEMO_MODULES: 'true',
      ENABLE_PAYROLL: 'true',
      ENABLE_INSTITUTE: 'true',
      EMAIL_ENABLED: 'false',
      PLAYWRIGHT_E2E: '1',
    },
  },
})
